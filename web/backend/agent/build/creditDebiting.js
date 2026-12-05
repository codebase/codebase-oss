import {
  settleBuildUsage,
  getBalance,
  logUsage,
  releaseBuildReservation,
} from '../../services/creditService.js';
import { resolveModel } from '../../providers/registry.js';
import { calculateBuildCost } from '../../lib/pricing.js';
import { captureError } from '../../lib/sentry.js';
import { sendOpsAlert } from '../../services/discordAlerts.js';
import { billableInputTokens, buildTokenSegments, reportedProviderCost } from './buildTokenLedger.js';
import { settleKeyBudget } from '../../lib/apiKeyBudget.js';
import { buildRunFor } from '../buildRun.js';
import { randomUUID } from 'node:crypto';

const noopLog = {
  info: () => {},
  warn: () => {},
};

/**
 * Debit credits and log usage after a build reaches a terminal state.
 *
 * Non-fatal by design: billing outages must not break the build path.
 * The `outcome` argument carries the result of evaluateBuildOutcome. Credits
 * are the only currency (audit §4): token usage is costed and logged for every
 * build, but only QA-passed builds debit the user's credit balance. This keeps
 * billing aligned with the pricing-page promise that broken output is on us.
 *
 * The tokens, tool count, file count and reservation being settled belong to
 * the session's current build run (agent/buildRun.js).
 */
export async function debitBuildCredits(
  session,
  buildModel,
  isFollowUp,
  sendAll,
  creditSystemActive,
  outcome = { outcome: 'success', consumeTurn: true },
  options = {},
) {
  const run = buildRunFor(session);
  const isAnon = !session.userId || session.userId === 'anonymous' || session.userId.startsWith('anon_');
  const billingEnabled = creditSystemActive && !isAnon;

  const {
    services = {},
    resolveModelFn = resolveModel,
    log = noopLog,
  } = options;
  const settleBuildUsageFn = services.settleBuildUsage || settleBuildUsage;
  const logUsageFn = services.logUsage || logUsage;
  const getBalanceFn = services.getBalance || getBalance;
  const releaseReservationFn = services.releaseBuildReservation || releaseBuildReservation;
  const alertFn = services.sendOpsAlert || sendOpsAlert;
  const captureErrorFn = services.captureError || captureError;
  // Every failed charge is revenue leaking silently (launch T1.6): log it,
  // send it to Sentry, and page once per ten minutes while it keeps
  // happening. The build itself still completes — billing is non-fatal.
  const reportDebitFailure = (stage, err, extra = {}) => {
    if (!billingEnabled) return;
    captureErrorFn(err, { surface: 'credit_debit', stage, user_id: session.userId, session_id: session.sessionId, ...extra });
    void alertFn({
      code: 'credit-debit-failed',
      severity: 'critical',
      title: `Build charge failed (${stage})`,
      message: 'The charge for a completed build could not be confirmed. The user keeps the output; check the settlement receipt before retrying.',
      playbook: 'Check Convex health and credits.settleBuildUsage; reconcile by the build debit key. Never assume an unacknowledged transaction did not commit.',
      fields: [{ name: 'Error', value: String(err?.message || err).slice(0, 200), inline: false }],
    }).catch(() => {});
  };

  // One debit per build. The timeout-salvage error path called this twice —
  // the second run saw nulled accumulators, overwrote the receipt's token and
  // cost fields with zeros before persistence, and logged a duplicate usage
  // row (audit A5).
  if (run?.billing.debited) {
    log.warn('Duplicate build debit suppressed', {
      sessionId: session.sessionId,
      buildOutcome: outcome.outcome,
    });
    return;
  }
  if (run) {
    run.billing.debited = true;
    // The status API reads this so a build is never reported completed while
    // billed as undelivered (agent/nativeStream/abortCause.js).
    run.billing.outcome = outcome.outcome;
  }

  const tokens = run?.tokens || { input: 0, output: 0, cachedInput: 0 };
  const finishedAt = Date.now();
  const startedAt = run?.startedAt || finishedAt;
  const timeline = run?.timeline?.snapshot?.() || [];
  const toolCallCount = run?.toolCallCount ?? 0;
  const receipt = run?.routingReceipt ?? null;

  try {
    // The ledger row names the model that finished the build — escalated
    // recoveries and provider fallbacks rewrite the routing receipt's
    // actualModel but never session.model (audit A5). Token usage is priced
    // per model segment below, so a build that ran mostly on the cheap model
    // and finished on Pro pays each at its own card (H2).
    const billedModel = receipt?.actualModel || buildModel;
    const resolved = resolveModelFn(billedModel);
    const providerName = resolved?.provider || 'unknown';
    const segments = buildTokenSegments(tokens, billedModel);
    if (billingEnabled && !outcome.consumeTurn) {
      log.info('credits.waived', { userId: session.userId, model: billedModel, buildOutcome: outcome.outcome });
    }

    // Complete OpenRouter expense includes cache savings and the funding fee.
    const localCost = (segment, segmentResolved) => {
      const cost = reportedProviderCost(segment, segmentResolved) ?? calculateBuildCost({
        pricing: segmentResolved?.model,
        inputTokens: billableInputTokens(segment, segmentResolved?.protocol),
        cachedInputTokens: segment.cachedInput || 0,
        outputTokens: segment.output,
        protocol: segmentResolved?.protocol || 'openai',
      }).cost;
      return Math.round(cost * 1_000_000);
    };

    let costMicrodollars = 0;
    let creditsCharged = 0;
    let keyCreditsSpent;
    const buildKey = `build:${session.sessionId}:${run?.startedAt || randomUUID()}`;
    const debitSegments = segments.map((segment) => {
      const segmentResolved = segment.model === billedModel ? resolved : resolveModelFn(segment.model);
      const providerCost = reportedProviderCost(segment, segmentResolved);
      costMicrodollars += localCost(segment, segmentResolved);
      return {
        model: segment.model,
        inputTokens: billableInputTokens(segment, segmentResolved?.protocol),
        cachedInputTokens: segment.cachedInput || 0,
        outputTokens: segment.output,
        inputTokensIncludeCached: segmentResolved?.protocol !== 'anthropic',
        ...(providerCost !== null ? { providerCostMicrodollars: Math.round(providerCost * 1_000_000) } : {}),
      };
    });

    const durationMs = Math.max(0, finishedAt - startedAt);
    const qaResult = outcome.outcome === 'success'
      ? 'PASS'
      : ['qa_failed', 'rolled_back', 'success_with_notes'].includes(outcome.outcome)
        ? 'FAIL'
        : 'NOT_RUN';
    let finalRoutingReceipt = null;
    if (receipt) {
      Object.assign(receipt, {
        actualModel: receipt.actualModel || buildModel,
        buildOutcome: outcome.outcome,
        qaResult,
        repairAttempts: run.repair.attempts
          ?? receipt.repairAttempts
          ?? 0,
        durationMs,
        inputTokens: tokens.input,
        outputTokens: tokens.output,
        cachedInputTokens: tokens.cachedInput || 0,
        costMicrodollars,
        ...(segments.length > 1 ? { tokensByModel: tokens.byModel } : {}),
      });
      finalRoutingReceipt = { ...receipt };
    }

    const usageLog = {
      sessionId: session.sessionId,
      model: billedModel,
      provider: providerName,
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      cachedInputTokens: tokens.cachedInput || 0,
      ...(tokens.cacheWriteInput > 0 ? { cacheWriteInputTokens: tokens.cacheWriteInput } : {}),
      buildType: isFollowUp ? 'follow_up' : 'initial',
      isCheap: resolved?.model?.costTier === 'cheap' || resolved?.model?.costTier === 'free',
      buildOutcome: outcome.outcome,
      scaffoldId: session.scaffoldId,
      qaUserId: session.qaUserId || null,
      isQaSession: !!session.isQaSession,
      startedAt,
      finishedAt,
      durationMs,
      phaseTimings: timeline,
      review: run?.review || null,
      governor: run?.governorSummary || null,
      fileCount: run?.fileCount
        ?? run?.progress?.filesCreated?.length
        ?? 0,
      toolCallCount,
      turnCount: run?.progress?.turn || 0,
      routing: finalRoutingReceipt,
    };

    if (billingEnabled) {
      try {
        const settled = await settleBuildUsageFn(session.userId, {
          debitKey: buildKey,
          chargeCredits: outcome.chargeMetered ?? outcome.consumeTurn,
          ...(session.apiKeyBudget?.prefix ? { apiKeyPrefix: session.apiKeyBudget.prefix } : {}),
          segments: debitSegments,
          usageLog,
        });
        costMicrodollars = settled.costMicrodollars;
        creditsCharged = settled.creditsCharged;
        for (const debitResult of settled.segments) {
          if (Number.isFinite(debitResult.apiKeyCreditsSpent)) keyCreditsSpent = debitResult.apiKeyCreditsSpent;
          if (debitResult.pricingFallback) {
            log.warn('credits.pricing_fallback', { userId: session.userId, model: debitResult.model });
            void alertFn({
              code: 'model-pricing-missing', severity: 'warning',
              title: `No pricing row for ${debitResult.model}`,
              message: 'A build was billed at the most expensive model\'s rate because this model has no modelPricing row.',
              playbook: 'Add the model to modelPricing (and modelRetailPricing) with its real rates.',
              fields: [{ name: 'Model', value: String(debitResult.model).slice(0, 200), inline: true }],
            }).catch(() => {});
          }
          if (debitResult.overdraftCredits > 0) log.warn('credits.overdraft', {
            userId: session.userId, model: debitResult.model,
            overdraftCredits: debitResult.overdraftCredits, chargedCredits: debitResult.creditsCharged,
          });
        }
      } catch (debitErr) {
        // A lost response is not proof of a zero charge. The atomic receipt
        // and history exist together if the transaction committed.
        creditsCharged = null;
        log.warn('credits.debit_unconfirmed', { userId: session.userId, debitKey: buildKey, error: debitErr?.message });
        reportDebitFailure('credits', debitErr);
      }
    } else {
      const { sessionId, ...entry } = usageLog;
      await logUsageFn(session.userId, sessionId, { ...entry, costMicrodollars, creditsCharged: 0 });
    }
    if (receipt) receipt.costMicrodollars = costMicrodollars;
    settleKeyBudget(session.apiKeyBudget, keyCreditsSpent);
    if (Number.isFinite(creditsCharged)) sendAll('credits-progress', { creditsSpent: creditsCharged, final: true });

    if (billingEnabled) {
      const balance = await getBalanceFn(session.userId);
      sendAll('credits-updated', {
        creditsRemaining: balance.creditsRemaining,
        ...(Number.isFinite(creditsCharged) ? { creditsCharged } : { settlementPending: true }),
      });
    }

    log.info('Credit settlement finished', {
      sessionId: session.sessionId,
      billedModel,
      routedModel: buildModel,
      ...(segments.length > 1 ? { segments } : {}),
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      cachedInputTokens: tokens.cachedInput || 0,
      ...(tokens.cacheWriteInput > 0 ? { cacheWriteInputTokens: tokens.cacheWriteInput } : {}),
      cachePercent: tokens.input > 0 ? Math.round(((tokens.cachedInput || 0) / tokens.input) * 100) : 0,
      creditsCharged,
      costMicrodollars,
      buildOutcome: outcome.outcome,
      anonymous: isAnon,
      durationMs,
      reviewDurationMs: run?.review?.durationMs || 0,
      toolCallCount,
    });
  } catch (err) {
    log.warn('Credit debit failed (non-fatal)', { error: err.message });
    reportDebitFailure('settlement', err);
  } finally {
    if (run) {
      run.tokens = null;
      run.toolCallCount = null;
      run.fileCount = null;
    }
    // Free the in-flight slot taken at admission (T1.8). Best-effort: an
    // unreleased slot expires on its own.
    if (run?.billing.reserved) {
      run.billing.reserved = false;
      await releaseReservationFn(session.userId, session.sessionId).catch((err) => {
        log.warn('Build reservation release failed', { sessionId: session.sessionId, error: err?.message });
      });
    }
  }
}
