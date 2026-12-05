/**
 * Credit Service — core billing logic for Codebase.
 *
 * All data operations go through Convex.
 * PostgreSQL has been fully removed.
 *
 * One currency (product audit §4): 1 credit = $0.001 at the model's retail
 * rate. A plan is a monthly credit grant; purchased credits never expire.
 * A build is admitted when credits cover the model's retail estimate and is
 * charged by the tokens it used. Free-API models cost 0 credits.
 */

import { convexQuery, convexMutation } from '../lib/convexClient.js';

// Lazy-load Convex API to avoid import errors before codegen.
// Returns both `api` (public fns: queries, public mutations) and
// `internal` (backend-only mutations — credits writes, Stripe linking,
// etc. — moved here so a browser client that knows NEXT_PUBLIC_CONVEX_URL
// cannot call them directly).
let _api = null;
let _internal = null;
async function getApi() {
  if (!_api) {
    try {
      const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
      _api = mod.api;
      _internal = mod.internal;
    } catch { /* not generated yet */ }
  }
  return _api;
}
async function getInternal() {
  if (!_internal) await getApi();
  return _internal;
}

// ─── Plan defaults (fallback if Convex not seeded yet)
const PLAN_DEFAULTS = {
  free:    { credits: 1000 },
  starter: { credits: 2000 },
  builder: { credits: 8000 },
  pro:     { credits: 25000 },
  teams:   { credits: 125000 },
};

function fallbackPlanName(planId) {
  return planId === 'free' ? 'Free' : planId;
}

function normalizeBalance(userId, result) {
  const planId = result?.planId ?? 'free';
  const defaults = PLAN_DEFAULTS[planId] ?? PLAN_DEFAULTS.free;
  const rawPlan = result?.plan && typeof result.plan === 'object' ? result.plan : {};
  const monthlyCredits = firstNumber(result?.monthlyCredits, rawPlan.monthlyCredits, defaults.credits);
  const planName = result?.planName ?? rawPlan.name ?? fallbackPlanName(planId);
  return {
    ...result,
    userId: result?.userId ?? userId,
    planId,
    planName,
    monthlyCredits,
    creditsRemaining: result?.creditsRemaining ?? defaults.credits,
    plan: {
      ...rawPlan,
      name: rawPlan.name ?? planName,
      priceCents: rawPlan.priceCents ?? null,
      monthlyCredits,
    },
  };
}

function firstNumber(...values) {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

// ─── Model pricing cache (refreshed from Convex) ────────────────────────────

let modelPricingCache = null;
let cacheExpiry = 0;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min

async function getModelPricing(modelId) {
  if (!modelPricingCache || Date.now() > cacheExpiry) {
    const api = await getApi();
    if (api) {
      try {
        const models = await convexQuery(api.modelPricing.list, {});
        if (models && models.length > 0) {
          modelPricingCache = new Map();
          for (const m of models) {
            modelPricingCache.set(m.modelId, {
              model_id: m.modelId,
              provider: m.provider,
              input_cost_per_mtok: m.inputCostPerMtok,
              output_cost_per_mtok: m.outputCostPerMtok,
              is_cheap: m.isCheap,
              is_free: m.isFree,
            });
          }
          cacheExpiry = Date.now() + CACHE_TTL_MS;
        }
      } catch (err) {
        console.error('[CreditService] Failed to load model_pricing from Convex:', err.message);
      }
    }
  }

  return modelPricingCache?.get(modelId) || {
    input_cost_per_mtok: 0,
    output_cost_per_mtok: 0,
    is_cheap: false,
    is_free: false,
  };
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Ensure a user_credits row exists. Creates with free-plan defaults if missing.
 */
export async function ensureUser(userId) {
  const api = await getApi();
  if (api) {
    const internal = await getInternal();
    const result = await convexMutation(internal.credits.ensureUser, { userId });
    if (result) {
      return {
        user_id: result.userId,
        plan_id: result.planId,
        credits_remaining: result.creditsRemaining,
        period_start: new Date(result.periodStart),
        period_end: new Date(result.periodEnd),
      };
    }
  }

  // Convex unavailable — return free-tier defaults
  const defaults = PLAN_DEFAULTS.free;
  const now = new Date();
  return {
    user_id: userId,
    plan_id: 'free',
    credits_remaining: defaults.credits,
    period_start: now,
    period_end: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
  };
}



/**
 * Check whether a user is allowed to start a build with the given model.
 * Auto-resets period if expired.
 */
export async function checkBuildAllowed(userId, modelId, {
  usageKind = 'build',
  prospectiveProject = false,
  reserveSessionId = null,
} = {}) {
  const api = await getApi();
  if (api) {
    // OAuth/API-key users may reach billing before any browser-side account
    // bootstrap has run. Persist the free-plan row before checking it; the
    // query's missing-user fallback is read-only and leaves nothing to debit.
    await ensureUser(userId);
    const internal = await getInternal();
    const allowanceArgs = {
      userId,
      modelId,
      ...(usageKind === 'inference' ? { usageKind } : {}),
      ...(prospectiveProject ? { prospectiveProject: true } : {}),
    };
    // With a session id this is an ADMISSION, not a preflight: the allowance
    // is evaluated and an in-flight slot taken in one Convex transaction, so
    // parallel starts cannot all pass on the same balance (T1.8). Release
    // with releaseBuildReservation at settlement.
    const evaluate = () => (reserveSessionId
      ? convexMutation(internal.credits.reserveBuild, { ...allowanceArgs, sessionId: reserveSessionId })
      : convexQuery(internal.credits.checkBuildAllowed, allowanceArgs));
    const result = await evaluate();
    if (result) {
      // Auto-reset if needed — then re-run the real gate against the
      // refilled row instead of returning a fabricated 999/999 allowance.
      // resetPeriod refuses to refill dunning-blocked accounts (launch
      // T0.4), and the old unconditional allow bypassed that refusal.
      if (result.needsReset) {
        const internal = await getInternal();
        const reset = await convexMutation(internal.credits.resetPeriod, { userId });
        if (reset && reset.reset === false) {
          return {
            allowed: false,
            code: reset.code,
            reason: 'Your subscription needs attention before your plan can renew. Update your billing to keep building.',
            creditsRemaining: 0,
          };
        }
        const rechecked = await evaluate();
        return rechecked || { allowed: true, creditsRemaining: 0 };
      }
      return result;
    }
  }

  // Convex not configured (no codegen) — a dev box; billing is off.
  let user = await ensureUser(userId);

  // Auto-reset if period expired
  if (new Date(user.period_end) < new Date()) {
    user = await resetPeriod(userId) || user;
  }

  const pricing = await getModelPricing(modelId);
  if (!pricing.is_free && user.credits_remaining <= 0) {
    return {
      allowed: false,
      code: 'insufficient-credits',
      reason: 'No credits remaining. Add credits, upgrade, or wait for your plan to reset.',
      creditsRemaining: 0,
    };
  }

  return { allowed: true, creditsRemaining: user.credits_remaining };
}

/**
 * Calculate and debit credits after a build completes.
 */
export async function debitCredits(userId, {
  model,
  inputTokens,
  cachedInputTokens = 0,
  outputTokens,
  inputTokensIncludeCached = true,
  chargeCredits = true,
  apiKeyPrefix,
  debitKey,
  fixedCredits,
  providerCostMicrodollars,
  usageLog,
}) {
  const api = await getApi();
  if (api) {
    await ensureUser(userId);
    const internal = await getInternal();
    // debitKey makes the mutation idempotent: convexMutation retries on
    // timeouts, and a retry of a debit that already committed must not
    // charge again.
    const result = await convexMutation(internal.credits.debitCredits, {
      userId,
      model,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      inputTokensIncludeCached,
      chargeCredits,
      ...(apiKeyPrefix ? { apiKeyPrefix } : {}),
      ...(debitKey ? { debitKey } : {}),
      ...(fixedCredits !== undefined ? { fixedCredits } : {}),
      ...(providerCostMicrodollars !== undefined ? { providerCostMicrodollars } : {}),
      ...(usageLog ? { usageLog } : {}),
    });
    return result || { costMicrodollars: 0, creditsCharged: 0 };
  }

  console.warn('[CreditService] debitCredits: Convex unavailable, skipping debit');
  return { costMicrodollars: 0, creditsCharged: 0 };
}

/** Commit every model segment and the build's single history row together. */
export async function settleBuildUsage(userId, { debitKey, chargeCredits, apiKeyPrefix, segments, usageLog }) {
  if (!await getApi()) throw new Error('Credit settlement unavailable');
  await ensureUser(userId);
  const internal = await getInternal();
  const { isCheap, qaUserId, review, governor, routing, ...metadata } = usageLog;
  return convexMutation(internal.credits.settleBuildUsage, {
    userId, debitKey, chargeCredits, segments,
    ...(apiKeyPrefix ? { apiKeyPrefix } : {}),
    usageLog: {
      ...Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined)),
      isCheapModel: Boolean(isCheap),
      ...(qaUserId ? { qaUserId } : {}),
      ...(review ? { review } : {}),
      ...(governor ? { governor } : {}),
      ...(routing ? { routing } : {}),
    },
  });
}

/** Quote retail credits without admission, reservation, or balance mutation. */
export async function quoteBuildCredits(segments) {
  const internal = await getInternal();
  if (!internal) throw new Error('Credit pricing unavailable');
  const result = await convexQuery(internal.credits.quoteBuildCredits, { segments });
  if (!Number.isSafeInteger(result?.credits) || result.credits < 0) {
    throw new Error('Credit quote unavailable');
  }
  return result.credits;
}

/**
 * Release the in-flight slot taken by checkBuildAllowed({ reserveSessionId }).
 * Best-effort: an unreleased slot expires on its own.
 */
export async function releaseBuildReservation(userId, sessionId) {
  const api = await getApi();
  if (!api || !userId || !sessionId) return;
  const internal = await getInternal();
  await convexMutation(internal.credits.releaseBuild, { userId, sessionId });
}

/**
 * Log a build's usage to the append-only ledger.
 *
 * @param {string} userId
 * @param {string} sessionId
 * @param {{
 *   model: string,
 *   provider: string,
 *   inputTokens: number,
 *   outputTokens: number,
 *   costMicrodollars: number,
 *   creditsCharged: number,
 *   buildType: string,
 *   isCheap: boolean,
 *   buildOutcome?: string,
 *   scaffoldId?: string,
 *   cachedInputTokens?: number,
 *   cacheWriteInputTokens?: number,
 *   startedAt?: number,
 *   finishedAt?: number,
 *   durationMs?: number,
 *   phaseTimings?: Array<object>,
 *   review?: object,
 *   governor?: object,
 *   fileCount?: number,
 *   toolCallCount?: number,
 *   turnCount?: number,
 *   routing?: object,
 * }} entry
 */
export async function logUsage(userId, sessionId, {
  model, provider, inputTokens, outputTokens,
  cachedInputTokens,
  cacheWriteInputTokens,
  costMicrodollars, creditsCharged, buildType, isCheap,
  buildOutcome, scaffoldId,
  qaUserId, isQaSession,
  startedAt, finishedAt, durationMs, phaseTimings, review, governor,
  fileCount, toolCallCount, turnCount,
  routing,
}) {
  const api = await getApi();
  if (api) {
    await convexMutation((await getInternal()).usageLog.append, {
      userId, sessionId, model, provider,
      inputTokens, outputTokens,
      ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
      ...(cacheWriteInputTokens !== undefined ? { cacheWriteInputTokens } : {}),
      costMicrodollars, creditsCharged,
      buildType, isCheapModel: isCheap,
      ...(buildOutcome !== undefined ? { buildOutcome } : {}),
      ...(scaffoldId !== undefined ? { scaffoldId } : {}),
      ...(qaUserId ? { qaUserId } : {}),
      ...(isQaSession ? { isQaSession } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(finishedAt !== undefined ? { finishedAt } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(phaseTimings !== undefined ? { phaseTimings } : {}),
      ...(review !== undefined && review !== null ? { review } : {}),
      ...(governor !== undefined && governor !== null ? { governor } : {}),
      ...(fileCount !== undefined ? { fileCount } : {}),
      ...(toolCallCount !== undefined ? { toolCallCount } : {}),
      ...(turnCount !== undefined ? { turnCount } : {}),
      ...(routing !== undefined && routing !== null ? { routing } : {}),
    });
    return;
  }

  console.warn('[CreditService] logUsage: Convex unavailable, skipping usage log');
}

/**
 * Get current balance for a user.
 */
export async function getBalance(userId) {
  const api = await getApi();
  if (api) {
    // Balance is often the first endpoint a CLI user calls after OAuth. Make
    // its period and quotas durable instead of returning a new "now" fallback
    // on every read.
    await ensureUser(userId);
    const internal = await getInternal();
    const result = await convexQuery(internal.credits.getBalance, { userId });
    if (result) return normalizeBalance(userId, result);
  }

  // Convex unavailable — return free-tier defaults
  const defaults = PLAN_DEFAULTS.free;
  const now = new Date();
  return normalizeBalance(userId, {
    userId,
    planId: 'free',
    planName: 'Free',
    creditsRemaining: defaults.credits,
    periodStart: now,
    periodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
  });
}

/**
 * Get usage history for a user.
 */
export async function getUsageHistory(userId, { limit = 50, offset = 0 } = {}) {
  const api = await getApi();
  if (api) {
    // usageLog.queryByUser is an internalQuery — reachable only via `internal`.
    const logs = await convexQuery((await getInternal()).usageLog.queryByUser, {
      userId,
      limit,
      offset,
    });
    return (logs || []).map(l => ({
      user_id: l.userId,
      session_id: l.sessionId,
      model: l.model,
      provider: l.provider,
      input_tokens: l.inputTokens,
      cached_input_tokens: l.cachedInputTokens ?? 0,
      output_tokens: l.outputTokens,
      cost_microdollars: l.costMicrodollars,
      credits_charged: l.creditsCharged,
      build_type: l.buildType,
      is_cheap_model: l.isCheapModel,
      build_outcome: l.buildOutcome ?? null,
      created_at: new Date(l.timestamp).toISOString(),
    }));
  }

  return [];
}

/**
 * Refill the plan credit grant and advance the period.
 */
export async function resetPeriod(userId) {
  const api = await getApi();
  if (api) {
    const internal = await getInternal();
    return await convexMutation(internal.credits.resetPeriod, { userId });
  }

  console.warn('[CreditService] resetPeriod: Convex unavailable');
  return null;
}

/**
 * Upgrade (or downgrade) a user's plan.
 */
export async function upgradePlan(userId, planId) {
  const api = await getApi();
  if (api) {
    const internal = await getInternal();
    return await convexMutation(internal.credits.upgradePlan, { userId, planId });
  }

  throw new Error('Plan upgrade unavailable: Convex is not configured.');
}

/**
 * Check if the credit system DB is available.
 */
/**
 * Is billing configured and seeded? `false` means builds are free here (no
 * Convex deployment, codegen not run, or plans never seeded — a dev box).
 *
 * A configured Convex that cannot be reached is NOT that: it THROWS. This
 * used to be swallowed into `false`, and every caller read `false` as
 * "billing is off", so a Convex outage turned all signed-in builds and CLI
 * inference into free ones (T1.8). Callers decide how to fail; the build
 * and inference gates fail closed.
 */
export async function isCreditSystemAvailable() {
  const api = await getApi();
  if (!api) return false;
  const plans = await convexQuery(api.plans.list, {});
  return Array.isArray(plans) && plans.length > 0;
}
