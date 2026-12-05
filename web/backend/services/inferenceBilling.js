/**
 * Billing for direct inference calls (/inference/*, /api/v1/inference/chat).
 *
 * Every caller — a browser session's first-party token, the CLI's OAuth
 * token, or an issued API key — goes through the same account credit gate
 * and pays the call's actual token cost afterwards. An API key additionally
 * answers to its owner-set spending limit: the call is refused with 402
 * key-budget-exhausted when the limit is used up, and its debit is attributed
 * to the key (apiKeyPrefix) so it counts toward the key's creditsSpent.
 *
 * Worst case up front: every call reserves an estimate — its input tokens
 * plus max_tokens of output at the authoritative model retail card — and is refused when
 * the account's balance, less what the caller's other running calls hold,
 * cannot cover it. The hold lives in process memory (the same single-backend
 * assumption as lib/apiKeyBudget.js) and ends when the call settles. A call
 * that reached the model but ended without reported usage (client hung up,
 * upstream died) is billed that estimate.
 */
import { randomUUID } from 'node:crypto';
import { checkBuildAllowed, debitCredits, isCreditSystemAvailable, logUsage } from './creditService.js';
import { settleInferenceUsage } from './inferenceUsage.js';
import { keyBudgetForLiveCheck, noteKeyBuildEstimate, releaseKeyBudget, reserveKeyBudget, settleKeyBudget } from '../lib/apiKeyBudget.js';

const defaultDeps = { checkBuildAllowed, isCreditSystemAvailable, settleInferenceUsage, debitCredits, logUsage };

// Provisional hold before the credit query resolves. Paid calls are repriced
// from Convex before admission; registry wholesale is never the final hold.
const RETAIL_FLOOR_MARKUP = 1.5;
const UNPRICED_WHOLESALE = { input: 15, output: 75 };
const CHARS_PER_TOKEN = 4;
const DEFAULT_MAX_TOKENS = 4096;

function rate(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Worst-case size and price of one call: the request's input (by length) and
 * the full max_tokens of output.
 */
export function estimateInferenceCall({ model, request, maxTokens }) {
  let serialized = '';
  try { serialized = JSON.stringify(request ?? '') || ''; } catch { serialized = ''; }
  const inputTokens = Math.max(1, Math.ceil(serialized.length / CHARS_PER_TOKEN));
  const requested = Number(maxTokens);
  const outputTokens = Number.isFinite(requested) && requested > 0 ? Math.ceil(requested) : DEFAULT_MAX_TOKENS;
  const inputRate = rate(model?.inputCostPerMTok, UNPRICED_WHOLESALE.input);
  const outputRate = rate(model?.outputCostPerMTok, UNPRICED_WHOLESALE.output);
  const usd = ((inputTokens * inputRate) + (outputTokens * outputRate)) / 1_000_000 * RETAIL_FLOOR_MARKUP;
  return { inputTokens, outputTokens, credits: Math.max(1, Math.ceil(usd * 1000)) };
}

function priceEstimate(estimate, check) {
  if (!estimate || (estimate.inputTokens === 0 && estimate.outputTokens === 0)) return estimate;
  const { retailInputRate, retailOutputRate } = check.retailPricing || {};
  if (![retailInputRate, retailOutputRate].every((value) => Number.isFinite(value) && value >= 0)) {
    throw new Error('Authoritative inference retail pricing unavailable');
  }
  const dollars = (estimate.inputTokens * retailInputRate + estimate.outputTokens * retailOutputRate) / 1_000_000;
  return { ...estimate, credits: Math.ceil(Math.round(dollars * 1_000_000) / 1000) };
}

function checkKeyEstimate(reservation, credits) {
  noteKeyBuildEstimate(reservation, credits);
  const budget = keyBudgetForLiveCheck(reservation);
  if (budget && credits > budget.creditsRemaining) {
    throw Object.assign(new Error('Insufficient API key budget for this call. Lower max_tokens or raise the key limit.'), {
      statusCode: 402, inferenceStatus: 402, code: 'key-budget-exhausted',
    });
  }
}

/** userId -> Set<hold> of calls running right now. */
const userHolds = new Map();

function heldByUser(userId, except) {
  let total = 0;
  for (const hold of userHolds.get(userId) || []) {
    if (hold !== except) total += hold.credits;
  }
  return total;
}

function dropHold(hold) {
  if (!hold) return;
  const holds = userHolds.get(hold.userId);
  if (!holds) return;
  holds.delete(hold);
  if (holds.size === 0) userHolds.delete(hold.userId);
}

function insufficientEstimate(estimate, available) {
  return {
    status: 402,
    body: {
      error: 'insufficient_credits',
      error_description: `This call could cost up to ${estimate.credits} credits and ${Math.max(0, available)} are available. Lower max_tokens, or add credits.`,
      code: 'insufficient-credits',
      credits_remaining: Math.max(0, available),
    },
  };
}

/**
 * Key limit, then account gate. Returns `{ refusal: { status, body } }` or
 * `{ reservation }` (key hold + account estimate hold). The caller must pass
 * the reservation to settleInferenceCall or releaseInferenceHold on every path.
 */
export async function preflightInference({ userId, model, apiKey, estimate = null }, deps = defaultDeps) {
  // Reserved synchronously, before any await, so simultaneous calls on one
  // key cannot both pass on the same remaining credits.
  const { denial, reservation: keyReservation } = reserveKeyBudget(apiKey);
  if (denial) {
    return {
      refusal: {
        status: 402,
        body: {
          error: denial.code,
          error_description: denial.reason,
          code: denial.code,
          keyBudget: denial.keyBudget,
        },
      },
    };
  }

  // The account hold is registered before the credit check awaits, so two
  // simultaneous calls each see the other's worst case.
  const hold = estimate ? { userId, credits: estimate.credits } : null;
  if (hold) {
    if (!userHolds.has(userId)) userHolds.set(userId, new Set());
    userHolds.get(userId).add(hold);
  }
  const reservation = { key: keyReservation, hold, estimate };

  try {
    // Fail closed: a credit-system error must never grant free inference.
    // Only an explicitly unconfigured credit system lets calls through.
    if (await deps.isCreditSystemAvailable()) {
      const check = await deps.checkBuildAllowed(userId, model, { usageKind: 'inference' });
      if (!check?.allowed) {
        releaseInferenceHold(reservation);
        return {
          refusal: {
            status: 402,
            body: {
              error: 'insufficient_credits',
              error_description: check?.reason,
              ...(check?.code ? { code: check.code } : {}),
              ...(check?.creditsRemaining !== undefined ? { credits_remaining: check.creditsRemaining } : {}),
            },
          },
        };
      }
      estimate = priceEstimate(estimate, check);
      reservation.estimate = estimate;
      if (hold) hold.credits = estimate.credits;
      if (!Number.isFinite(check.creditsRemaining)) throw new Error('Credit balance unavailable');
      if (hold && Number.isFinite(check.creditsRemaining)) {
        const available = check.creditsRemaining - heldByUser(userId, hold);
        if (available < hold.credits) {
          releaseInferenceHold(reservation);
          return { refusal: insufficientEstimate(estimate, available) };
        }
      }
    }
    if (hold) checkKeyEstimate(keyReservation, hold.credits);
  } catch (error) {
    releaseInferenceHold(reservation);
    if (error?.statusCode === 402) {
      return { refusal: { status: 402, body: { error: error.code, code: error.code, error_description: error.message } } };
    }
    return {
      refusal: {
        status: 503,
        body: {
          error: 'credit_check_unavailable',
          error_description: 'Credit system is temporarily unreachable. Retry shortly.',
        },
      },
    };
  }

  return { reservation };
}

/** Drop a call's key hold without charging (the call never reached a model). */
export function releaseInferenceHold(reservation) {
  if (!reservation) return;
  releaseKeyBudget(null, reservation.key);
  dropHold(reservation.hold);
}

/** Recheck entitlement and reserve the new rate before an automatic model switch. */
export async function repriceInferenceHold({ reservation, userId, model, estimate }, deps = defaultDeps) {
  const hold = reservation.hold;
  const previousCredits = hold?.credits;
  const previousKeyEstimate = reservation.key?.estimateCredits;
  if (hold) hold.credits += estimate.credits;
  try {
    if (await deps.isCreditSystemAvailable()) {
      const check = await deps.checkBuildAllowed(userId, model, { usageKind: 'inference' });
      if (!check?.allowed) throw Object.assign(new Error(check?.reason || 'Fallback model access denied'), { statusCode: 402, inferenceStatus: 402, code: 'budget-exceeded' });
      estimate = priceEstimate(estimate, check);
      if (hold) hold.credits = previousCredits + estimate.credits;
      if (!Number.isFinite(check.creditsRemaining)) throw new Error('Credit balance unavailable');
      if (hold && Number.isFinite(check.creditsRemaining)) {
        const available = check.creditsRemaining - heldByUser(userId, hold);
        if (available < hold.credits) throw Object.assign(new Error('Insufficient credits for fallback model'), { statusCode: 402, inferenceStatus: 402, code: 'budget-exceeded' });
      }
    }
    if (hold) checkKeyEstimate(reservation.key, hold.credits);
    reservation.estimate = estimate;
  } catch (error) {
    if (hold) hold.credits = previousCredits;
    if (reservation.key) reservation.key.estimateCredits = previousKeyEstimate;
    if (error?.statusCode === 402) throw error;
    throw Object.assign(new Error('Credit system is temporarily unreachable. Retry shortly.'), { statusCode: 503, inferenceStatus: 503 });
  }
}

/**
 * Usage to bill for a call that reached the model: what the upstream
 * reported, or the reserved estimate when it reported nothing.
 */
export function billableUsage(reservation, { inputTokens = 0, cachedInputTokens = 0, cacheWriteInputTokens = 0, outputTokens = 0 } = {}) {
  if ((inputTokens > 0 || cachedInputTokens > 0 || cacheWriteInputTokens > 0 || outputTokens > 0) || !reservation?.estimate) {
    return { inputTokens, cachedInputTokens, outputTokens, ...(cacheWriteInputTokens > 0 ? { cacheWriteInputTokens } : {}) };
  }
  return {
    inputTokens: reservation.estimate.inputTokens,
    cachedInputTokens: 0,
    outputTokens: reservation.estimate.outputTokens,
  };
}

/**
 * Debit a finished call's actual cost, attributed to the key when one made
 * it, and end the key hold. Returns the debit result.
 */
export async function settleInferenceCall({ reservation, segments, ...usage }, deps = defaultDeps) {
  const keyReservation = reservation?.key ?? null;
  try {
    if (segments) {
      const debitKey = `inference:${randomUUID()}`;
      let creditsCharged = 0;
      let costMicrodollars = 0;
      let apiKeyCreditsSpent;
      try {
        for (const [index, segment] of segments.entries()) {
          const debit = await deps.settleInferenceUsage({
            ...usage, ...segment, debitKey: `${debitKey}:${index}`,
            ...(keyReservation?.prefix ? { apiKeyPrefix: keyReservation.prefix } : {}),
          });
          creditsCharged += debit?.creditsCharged ?? 0;
          costMicrodollars += debit?.costMicrodollars ?? 0;
          if (Number.isFinite(debit?.apiKeyCreditsSpent)) apiKeyCreditsSpent = debit.apiKeyCreditsSpent;
        }
      } finally {
        settleKeyBudget(keyReservation, apiKeyCreditsSpent);
      }
      return { creditsCharged, costMicrodollars };
    }
    const debit = await deps.settleInferenceUsage({
      ...usage,
      ...(keyReservation?.prefix ? { apiKeyPrefix: keyReservation.prefix } : {}),
    });
    settleKeyBudget(keyReservation, debit?.apiKeyCreditsSpent);
    return debit;
  } finally {
    releaseInferenceHold(reservation);
  }
}

// ─── Flat-priced image generation ─────────────────────────────────────
//
// A generated image has no token count. It is charged a flat price through
// the same preflight (bans, balance, in-flight holds) and the same idempotent
// debit. 20 credits = $0.02 per image.
export const IMAGE_GENERATION_CREDITS = 20;
export const IMAGE_BILLING_MODEL = 'grid-image';

export function imageGenerationEstimate() {
  return { inputTokens: 0, outputTokens: 0, credits: IMAGE_GENERATION_CREDITS };
}

/** Charge one generated image and end the call's hold. */
export async function settleImageGeneration({ reservation, userId, sessionId, model }, deps = defaultDeps) {
  try {
    const debit = await deps.debitCredits(userId, {
      model: IMAGE_BILLING_MODEL,
      inputTokens: 0,
      outputTokens: 0,
      fixedCredits: IMAGE_GENERATION_CREDITS,
      chargeCredits: true,
      debitKey: `image:${randomUUID()}`,
      usageLog: {
        sessionId,
        model: model || IMAGE_BILLING_MODEL,
        provider: 'grid',
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        buildType: 'image-generation',
        isCheapModel: false,
        buildOutcome: 'success',
        startedAt: Date.now(),
        finishedAt: Date.now(),
      },
    });
    return debit;
  } finally {
    releaseInferenceHold(reservation);
  }
}
