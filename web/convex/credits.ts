/**
 * Convex Credits — Core billing logic.
 *
 * Replaces: services/creditService.js (all 10 PG query/getClient calls).
 * Convex ACID mutations replace PG FOR UPDATE row locks.
 *
 * 1 credit = $0.001 of API cost.
 */
import { query, internalQuery, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { resolveScheduledPricing } from "./pricingRates";
import { doResolveEnforcement, doRecordBuildAttempt } from "./admin/levers";
import { usageMetadataFields } from "./usageLog";

/**
 * Dunning enforcement (launch T0.4). billingStatus was recorded by the Stripe
 * webhooks and read by nothing on the build path, so past-due, paused
 * (charged-back), and refunded accounts kept their full plan quota.
 *
 * Policy: `paused` blocks immediately on every plan — it means a dispute or a
 * refunded purchase, and a Free account can dispute a top-up. `past_due` gets
 * a grace window matching Stripe's automatic retry cycle, then blocks;
 * Free-plan accounts have nothing to be past due on.
 */
const PAST_DUE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Multiplier over wholesale when a model has no modelRetailPricing row.
 * Guarantees we never bill metered usage below provider cost (launch T0.5).
 */
const RETAIL_FLOOR_MARKUP = 1.5;

/**
 * Wholesale rate for a model with no modelPricing row when no model is priced
 * at all (an unseeded deployment). Opus-class list price, so an unpriced model
 * is never cheaper than the most expensive one we sell.
 */
export const DEFAULT_UNPRICED_WHOLESALE = { inputCostPerMtok: 15, outputCostPerMtok: 75 };

/**
 * The pricing row to bill a model at. A model with no row used to cost 0
 * credits; it now bills at the most expensive priced (non-free) model's rate,
 * or the documented default, and says so via `fallback` so the caller alerts.
 */
async function pricingFor(ctx: any, modelId: string): Promise<{
  row: any;
  rateModelId: string;
  fallback: boolean;
}> {
  const row = await ctx.db
    .query("modelPricing")
    .withIndex("by_modelId", (q: any) => q.eq("modelId", modelId))
    .unique();
  if (row) return { row, rateModelId: modelId, fallback: false };

  let priciest: any = null;
  for (const r of await ctx.db.query("modelPricing").take(500)) {
    if (r.isFree) continue;
    if (!priciest || r.inputCostPerMtok + r.outputCostPerMtok > priciest.inputCostPerMtok + priciest.outputCostPerMtok) {
      priciest = r;
    }
  }
  console.error(`[credits] no modelPricing row for "${modelId}"; billing at ${priciest?.modelId ?? "the default"} rate`);
  if (priciest) return { row: { ...priciest, isFree: false }, rateModelId: priciest.modelId, fallback: true };
  return {
    row: { modelId, ...DEFAULT_UNPRICED_WHOLESALE, isFree: false },
    rateModelId: modelId,
    fallback: true,
  };
}

/** Retail per-Mtok rates for a model: its row, or the floor over wholesale. */
async function retailRatesFor(
  ctx: any,
  modelId: string,
  effectivePricing: { inputCostPerMtok: number; outputCostPerMtok: number },
) {
  const retail = await ctx.db
    .query("modelRetailPricing")
    .withIndex("by_modelId", (q: any) => q.eq("modelId", modelId))
    .unique();
  return {
    retailInputRate: retail?.retailInputPerMtok ?? effectivePricing.inputCostPerMtok * RETAIL_FLOOR_MARKUP,
    retailOutputRate: retail?.retailOutputPerMtok ?? effectivePricing.outputCostPerMtok * RETAIL_FLOOR_MARKUP,
  };
}

// The smallest build worth starting, for the admission gate (product audit
// B11). Any positive balance used to admit any model: one credit could start
// a $1.50 Opus build and the rest was logged as overdraft. The gate now asks
// for the retail price of this budget on the chosen model — small enough that
// a real follow-up on a cheap model passes, large enough that an expensive
// model cannot be run on pocket change.
export const MIN_BUILD_BUDGET = { inputTokens: 50_000, outputTokens: 5_000 };

// One agent payment must start a build on any visible model: the admission
// estimate is capped at the credits a single x402 payment grants (the gate's
// default in backend/middleware/x402Gate.js). Without the cap a premium model
// asked for more than one payment buys, so an agent that had just paid was
// told to pay again before anything ran. The gate only decides whether a
// build starts; what it may spend is bounded by the per-build cost cap and
// the key budget.
export const MAX_ADMISSION_CREDITS = 200;

export function estimateBuildCredits(rates: { retailInputRate: number; retailOutputRate: number }): number {
  const dollars = (MIN_BUILD_BUDGET.inputTokens / 1_000_000) * rates.retailInputRate
    + (MIN_BUILD_BUDGET.outputTokens / 1_000_000) * rates.retailOutputRate;
  return Math.min(MAX_ADMISSION_CREDITS, Math.max(1, Math.ceil(Math.round(dollars * 1_000_000) / 1000)));
}

function billingBlock(user: {
  planId: string;
  billingStatus?: "active" | "past_due" | "paused";
  billingStatusUpdatedAt?: number;
}, now = Date.now()): { code: string; reason: string } | null {
  if (user.billingStatus === "paused") {
    return {
      code: "billing_paused",
      reason: "Your account is paused because of a payment dispute or refund. Update your billing to keep building.",
    };
  }
  if (user.planId === "free") return null;
  if (user.billingStatus === "past_due") {
    const since = user.billingStatusUpdatedAt ?? 0;
    if (now - since > PAST_DUE_GRACE_MS) {
      return {
        code: "billing_past_due",
        reason: "Your last payment failed and the grace period has ended. Update your payment method to keep building.",
      };
    }
  }
  return null;
}

/** Total spendable metered credits: plan-period pool plus never-expiring purchased pool. */
function totalCredits(user: { creditsRemaining: number; purchasedCredits?: number }): number {
  return Math.max(0, user.creditsRemaining) + Math.max(0, user.purchasedCredits ?? 0);
}

// ─── Plan defaults (fallback if seed hasn't run) — matches PG plans table
// One currency (audit §4): a plan is a monthly credit grant and a price.
type PlanDefaults = { credits: number };
const PLAN_DEFAULTS: { [key: string]: PlanDefaults } = {
  free:    { credits: 1000 },
  starter: { credits: 2000 },
  builder: { credits: 8000 },
  pro:     { credits: 25000 },
  teams:   { credits: 125000 },
};

const FALLBACK_ANNUAL_BONUS_PCT = 20;
const REFUNDABLE_BUILD_OUTCOMES = new Set([
  "qa_failed",
  "rolled_back",
  "failed",
  "aborted",
  "incomplete",
]);

function fallbackPlanName(planId: string): string {
  return planId === "free" ? "Free" : planId;
}

export function balancePlanSnapshot(planId: string, plan?: {
  name?: string;
  priceCents?: number;
  monthlyCredits?: number;
} | null) {
  const defaults = PLAN_DEFAULTS[planId] ?? PLAN_DEFAULTS["free"]!;
  return {
    name: plan?.name ?? fallbackPlanName(planId),
    priceCents: plan?.priceCents ?? null,
    monthlyCredits: plan?.monthlyCredits ?? defaults.credits,
  };
}

// Pull the annual bonus % from pricingConfig; fall back to 20 when the
// singleton row hasn't been seeded yet.
async function getAnnualBonusPct(ctx: any): Promise<number> {
  const row = await ctx.db
    .query("pricingConfig")
    .withIndex("by_singleton", (q: any) => q.eq("singleton", "default"))
    .unique();
  return row?.annualBonusPct ?? FALLBACK_ANNUAL_BONUS_PCT;
}

/**
 * Accounts the x402 gate provisions for a paying wallet (`x402:<address>`,
 * the same key the backend's isX402Account reads). They sit on a Free plan
 * row but hold only what they paid for: no monthly allowance, ever.
 */
export function isWalletAccount(userId: string): boolean {
  return userId.startsWith("x402:");
}

/**
 * Whether the account refills itself when its period lapses. A monthly paid
 * plan is refilled only by Stripe's renewal invoice: a build-time refill
 * after periodEnd plus the renewal refill paid out two grants per payment.
 * Free has no invoice, and an annual plan's monthly grant has no monthly
 * invoice, so those keep the 30-day self-renewal. Wallet accounts never do.
 */
function selfRenews(user: { userId: string; planId: string; billingCycle?: "monthly" | "annual" }): boolean {
  if (isWalletAccount(user.userId)) return false;
  return user.planId === "free" || user.billingCycle === "annual";
}

/**
 * The period to store. Stripe's current period wins for monthly plans; an
 * annual plan's Stripe period is a year but its grant is monthly, so it keeps
 * the 30-day grant period.
 */
function grantPeriod(
  billingCycle: "monthly" | "annual" | undefined,
  now: number,
  stripe: { periodStart?: number; periodEnd?: number },
): { periodStart: number; periodEnd: number } {
  if (billingCycle !== "annual" && stripe.periodEnd && stripe.periodEnd > now) {
    return { periodStart: Math.min(stripe.periodStart ?? now, now), periodEnd: stripe.periodEnd };
  }
  return { periodStart: now, periodEnd: now + 30 * 24 * 60 * 60 * 1000 };
}

/** The monthly credit grant for a plan on a billing cycle. */
async function planGrant(
  ctx: any,
  planId: string,
  billingCycle: "monthly" | "annual" | undefined,
): Promise<number> {
  const plan = await ctx.db
    .query("plans")
    .withIndex("by_planId", (q: any) => q.eq("planId", planId))
    .unique();
  const base = plan
    ? { credits: plan.monthlyCredits }
    : PLAN_DEFAULTS[planId] ?? PLAN_DEFAULTS["free"]!;
  return applyCycleBonus(base, billingCycle, await getAnnualBonusPct(ctx)).credits;
}

// Apply the annual +bonus% uplift to the credit grant. Monthly cycle is a
// no-op passthrough.
function applyCycleBonus(
  quotas: PlanDefaults,
  billingCycle: "monthly" | "annual" | undefined,
  bonusPct: number,
): PlanDefaults {
  if (billingCycle !== "annual") return quotas;
  const mul = 1 + bonusPct / 100;
  return {
    credits: Math.round(quotas.credits * mul),
  };
}

// ─── Ensure a user credit account exists ────────────────────────────
// internalMutation — the frontend has no Convex JWT identity in this
// codebase (see OWNERSHIP_AUDIT.md), so a public mutation that accepts
// `userId` in args lets any caller create or touch another user's credit
// row. Backend services call this via `internal.credits.ensureUser`
// after authenticating the caller.
/** The account row for an externalId, created on the Free plan if missing. */
/**
 * `startingCredits` overrides the free plan's welcome grant for accounts
 * that exist only because a payment arrived (x402 wallets): they get what
 * they paid for, nothing on the house.
 */
export async function ensureCreditsAccount(ctx: any, userId: string, { startingCredits }: { startingCredits?: number } = {}) {
  const existing = await ctx.db
    .query("userCredits")
    .withIndex("by_userId", (q: any) => q.eq("userId", userId))
    .unique();

  if (existing) return existing;

  const now = Date.now();
  const periodEnd = now + 30 * 24 * 60 * 60 * 1000; // 30 days
  const defaults = PLAN_DEFAULTS['free']!;

  const id = await ctx.db.insert("userCredits", {
    userId,
    planId: "free",
    creditsRemaining: startingCredits ?? defaults.credits,
    periodStart: now,
    periodEnd,
    updatedAt: now,
  });

  return await ctx.db.get(id);
}

export const ensureUser = internalMutation({
  args: { userId: v.string(), startingCredits: v.optional(v.number()) },
  handler: async (ctx, args) => ensureCreditsAccount(ctx, args.userId, {
    startingCredits: args.startingCredits === undefined ? undefined : Math.max(0, Math.floor(args.startingCredits)),
  }),
});

// ─── Check if a build is allowed ────────────────────────────────────

// In-flight build reservations (launch T1.8). checkBuildAllowed is a query,
// so N parallel build starts all read the same balance and all pass; the
// credit debit at build end then clamps to zero and everything past the
// first N builds is free. reserveBuild takes a slot in the same transaction
// that evaluates the allowance, so the N+1th start is refused before it
// spends anything.
//
// A slot older than the TTL is orphaned (crashed process) and ignored. The
// concurrent cap bounds metered overdraft too: credits are charged after the
// fact, so a user with a small balance could otherwise run many builds at
// once and pay for one.
const BUILD_RESERVATION_TTL_MS = 45 * 60 * 1000;
const MAX_CONCURRENT_BUILDS_PER_USER = 3;

type BuildReservation = { sessionId: string; at: number; credits?: number };

function liveReservations(user: { activeBuilds?: BuildReservation[] }, now: number): BuildReservation[] {
  return (user.activeBuilds ?? []).filter((r) => now - r.at < BUILD_RESERVATION_TTL_MS);
}

type AllowanceArgs = {
  userId: string;
  modelId: string;
  usageKind?: "build" | "inference";
  prospectiveProject?: boolean;
};

type AllowanceVerdict = {
  allowed: boolean;
  reason?: string;
  code?: string;
  retryAfterMs?: number;
  creditsRemaining: number;
  needsReset?: boolean;
};

// One currency (product audit §4): a build is admitted when the account's
// credits cover the retail estimate for the chosen model. There is no
// separate turn allowance and no first-build exemption — the Free plan's
// credit grant is what lets a new account build.
async function evaluateBuildAllowance(
  ctx: any,
  user: any,
  args: AllowanceArgs,
  inFlight: BuildReservation[],
): Promise<AllowanceVerdict & { need?: number }> {
  // Lever gate — active-project cap, circuit breaker, model allowlist,
  // per-model daily cap. Takes precedence over credit checks so a ban or a
  // paused model explains itself rather than hiding behind a credit message.
  const leverVerdict = await doResolveEnforcement(ctx, {
    userId: args.userId,
    planId: user.planId,
    modelId: args.modelId,
    usageKind: args.usageKind,
    prospectiveProject: args.prospectiveProject,
  });
  if (!leverVerdict.allowed) {
    return {
      allowed: false,
      reason: leverVerdict.reason,
      code: leverVerdict.code,
      retryAfterMs: leverVerdict.retryAfterMs,
      creditsRemaining: totalCredits(user),
    };
  }

  const dunning = billingBlock(user);
  if (dunning) {
    return { allowed: false, reason: dunning.reason, code: dunning.code, creditsRemaining: totalCredits(user) };
  }

  if (user.periodEnd < Date.now() && selfRenews(user)) {
    return { allowed: true, creditsRemaining: totalCredits(user), needsReset: true };
  }

  const { row: pricing, rateModelId } = await pricingFor(ctx, args.modelId);
  const isFree = pricing.isFree ?? false;
  // Credits already promised to builds still running are held now, not when
  // they settle, so parallel starts cannot all pass on the same balance.
  const held = inFlight.reduce((sum, r) => sum + (r.credits ?? 0), 0);
  const have = Math.max(0, totalCredits(user) - held);

  if (!isFree && have <= 0) {
    return {
      allowed: false,
      code: "insufficient-credits",
      reason: "No credits remaining. Add credits, upgrade, or wait for your plan to reset.",
      creditsRemaining: 0,
    };
  }
  let need: number | undefined;
  if (!isFree && args.usageKind !== "inference") {
    need = estimateBuildCredits(await retailRatesFor(ctx, rateModelId, resolveScheduledPricing(pricing, Date.now())));
    if (have < need) {
      return {
        allowed: false,
        code: "insufficient-credits",
        reason: `A build with this model needs about ${need.toLocaleString("en-US")} credits and you have ${have.toLocaleString("en-US")}. Add credits, or pick a cheaper model.`,
        creditsRemaining: have,
      };
    }
  }

  return { allowed: true, creditsRemaining: have, ...(need !== undefined ? { need } : {}) };
}

const allowanceArgs = {
  userId: v.string(),
  modelId: v.string(),
  usageKind: v.optional(v.union(v.literal("build"), v.literal("inference"))),
  prospectiveProject: v.optional(v.boolean()),
};

export const checkBuildAllowed = internalQuery({
  args: allowanceArgs,
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    const { need: _need, ...verdict } = user
      ? await evaluateBuildAllowance(ctx, user, args, liveReservations(user, Date.now()))
      : { allowed: true, creditsRemaining: PLAN_DEFAULTS["free"]!.credits };
    if (verdict.allowed && args.usageKind === "inference") {
      const { row, rateModelId } = await pricingFor(ctx, args.modelId);
      const rates = row.isFree
        ? { retailInputRate: 0, retailOutputRate: 0 }
        : await retailRatesFor(ctx, rateModelId, resolveScheduledPricing(row, Date.now()));
      return { ...verdict, retailPricing: rates };
    }
    return verdict;
  },
});

// Evaluate the allowance AND take an in-flight slot in one transaction.
// Convex serializes mutations on the same document, so two parallel calls
// cannot both pass on the same balance. Admission is also the moment a build
// attempt is recorded for the abuse/ops surfaces (lastBuildAt).
export const reserveBuild = internalMutation({
  args: { ...allowanceArgs, sessionId: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();
    if (!user) {
      return { allowed: true, creditsRemaining: PLAN_DEFAULTS["free"]!.credits };
    }
    const now = Date.now();
    const live = liveReservations(user, now);
    // A retry of the same session already holds its slot.
    const others = live.filter((r) => r.sessionId !== args.sessionId);
    if (others.length >= MAX_CONCURRENT_BUILDS_PER_USER) {
      return {
        allowed: false,
        code: "concurrent-builds",
        reason: `You already have ${others.length} builds running. Wait for one to finish before starting another.`,
        creditsRemaining: totalCredits(user),
      };
    }
    const { need, ...verdict } = await evaluateBuildAllowance(ctx, user, args, others);
    if (!verdict.allowed || verdict.needsReset) return verdict;

    await ctx.db.patch(user._id, {
      activeBuilds: [...others, { sessionId: args.sessionId, at: now, ...(need ? { credits: need } : {}) }],
      updatedAt: now,
    });
    if (args.usageKind !== "inference") {
      await doRecordBuildAttempt(ctx, { userId: args.userId, planId: user.planId });
    }
    return verdict;
  },
});

export const releaseBuild = internalMutation({
  args: { userId: v.string(), sessionId: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();
    if (!user?.activeBuilds?.length) return { released: false };
    const remaining = user.activeBuilds.filter((r) => r.sessionId !== args.sessionId);
    if (remaining.length === user.activeBuilds.length) return { released: false };
    await ctx.db.patch(user._id, { activeBuilds: remaining, updatedAt: Date.now() });
    return { released: true };
  },
});

// ─── Debit credits after build completes ────────────────────────────
// internalMutation — called only by backend after auth. A public variant
// would let any caller debit any user's credits to zero.
export const debitCredits = internalMutation({
  args: {
    userId: v.string(),
    model: v.string(),
    inputTokens: v.number(),
    cachedInputTokens: v.optional(v.number()),
    outputTokens: v.number(),
    inputTokensIncludeCached: v.optional(v.boolean()),
    chargeCredits: v.optional(v.boolean()),
    // The scoped API key that started this build, if any. Its creditsSpent
    // grows by exactly what this debit takes, in the same transaction, so
    // the owner-set key budget can never drift from the real charge.
    apiKeyPrefix: v.optional(v.string()),
    // Idempotency key for this charge (one per build segment / inference
    // call). A repeat — the Convex client retrying a mutation whose commit it
    // never saw — returns the original result without charging again.
    debitKey: v.optional(v.string()),
    // Flat-priced work with no token count (a generated image): charge
    // exactly this many credits instead of pricing tokens.
    fixedCredits: v.optional(v.number()),
    // Trusted backend expense, never a client-supplied retail price.
    providerCostMicrodollars: v.optional(v.number()),
    usageLog: v.optional(v.object({
      model: v.optional(v.string()),
      sessionId: v.string(),
      provider: v.string(),
      inputTokens: v.number(),
      cachedInputTokens: v.number(),
      cacheWriteInputTokens: v.optional(v.number()),
      outputTokens: v.number(),
      buildType: v.string(),
      isCheapModel: v.boolean(),
      buildOutcome: v.string(),
      startedAt: v.number(),
      finishedAt: v.number(),
    })),
  },
  handler: async (ctx, args) => {
    if (args.providerCostMicrodollars !== undefined
      && (!Number.isSafeInteger(args.providerCostMicrodollars) || args.providerCostMicrodollars < 0)) {
      throw new Error("Invalid provider cost");
    }
    if (args.usageLog && !args.debitKey) throw new Error("Usage settlement requires a debit key");
    const recordUsage = async (result: Awaited<ReturnType<typeof debitOnce>>) => {
      if (!args.usageLog) return result;
      const usageLogId = await ctx.db.insert("usageLog", {
        ...args.usageLog,
        userId: args.userId,
        model: args.usageLog.model ?? args.model,
        costMicrodollars: result.costMicrodollars,
        creditsCharged: result.creditsCharged,
        timestamp: Date.now(),
      });
      return { ...result, usageLogId };
    };
    if (args.debitKey) {
      const prior = await ctx.db
        .query("creditDebits")
        .withIndex("by_debitKey", (q) => q.eq("debitKey", args.debitKey!))
        .unique();
      if (prior) {
        if (prior.userId !== args.userId) throw new Error("Debit key ownership mismatch");
        if (args.usageLog && !prior.result.usageLogId) {
          const result = await recordUsage(prior.result);
          await ctx.db.patch(prior._id, { result });
          return result;
        }
        return prior.result;
      }
    }
    const result = await recordUsage(await debitOnce(ctx, args));
    if (args.debitKey) {
      await ctx.db.insert("creditDebits", {
        debitKey: args.debitKey,
        userId: args.userId,
        result,
        createdAt: Date.now(),
      });
    }
    return result;
  },
});

/** One build remains one history row even when multiple models served it. */
export const settleBuildUsage = internalMutation({
  args: {
    userId: v.string(),
    debitKey: v.string(),
    chargeCredits: v.boolean(),
    apiKeyPrefix: v.optional(v.string()),
    segments: v.array(v.object({
      model: v.string(),
      inputTokens: v.number(),
      cachedInputTokens: v.number(),
      outputTokens: v.number(),
      inputTokensIncludeCached: v.boolean(),
      providerCostMicrodollars: v.optional(v.number()),
    })),
    usageLog: v.object(usageMetadataFields),
  },
  handler: async (ctx, args) => {
    if (!args.debitKey || args.segments.length < 1 || args.segments.length > 32) {
      throw new Error("Invalid build settlement");
    }
    const prior = await ctx.db.query("creditDebits")
      .withIndex("by_debitKey", (q) => q.eq("debitKey", args.debitKey)).unique();
    if (prior) {
      if (prior.userId !== args.userId) throw new Error("Debit key ownership mismatch");
      return prior.result;
    }
    const segments = [];
    for (const [index, segment] of args.segments.entries()) {
      if (segment.providerCostMicrodollars !== undefined
        && (!Number.isSafeInteger(segment.providerCostMicrodollars) || segment.providerCostMicrodollars < 0)) {
        throw new Error("Invalid provider cost");
      }
      // Preserve existing segment keys during a rolling backend update.
      const debitKey = `${args.debitKey}:${index}:${segment.model}`;
      const existing = await ctx.db.query("creditDebits")
        .withIndex("by_debitKey", (q) => q.eq("debitKey", debitKey)).unique();
      if (existing && existing.userId !== args.userId) throw new Error("Debit key ownership mismatch");
      const result = existing?.result ?? await debitOnce(ctx, {
        ...segment, userId: args.userId, chargeCredits: args.chargeCredits,
        apiKeyPrefix: args.apiKeyPrefix,
      });
      if (!existing) await ctx.db.insert("creditDebits", {
        debitKey, userId: args.userId, result, createdAt: Date.now(),
      });
      segments.push({ ...result, model: segment.model });
    }
    const costMicrodollars = segments.reduce((sum, value) => sum + value.costMicrodollars, 0);
    const creditsCharged = segments.reduce((sum, value) => sum + value.creditsCharged, 0);
    const routing = args.usageLog.routing;
    const usageLogId = await ctx.db.insert("usageLog", {
      ...args.usageLog, userId: args.userId, costMicrodollars, creditsCharged, timestamp: Date.now(),
      ...(routing && typeof routing === "object" ? { routing: { ...routing, costMicrodollars } } : {}),
    });
    const result = { costMicrodollars, creditsCharged, segments, usageLogId };
    await ctx.db.insert("creditDebits", {
      debitKey: args.debitKey, userId: args.userId, result, createdAt: Date.now(),
    });
    return result;
  },
});

// Long enough to cover any client retry window with a wide margin.
const DEBIT_RECEIPT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export const pruneCreditDebits = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db
      .query("creditDebits")
      .withIndex("by_createdAt", (q) => q.lt("createdAt", Date.now() - DEBIT_RECEIPT_RETENTION_MS))
      .take(1000);
    for (const row of old) await ctx.db.delete(row._id);
    return { deleted: old.length };
  },
});

async function debitOnce(ctx: any, args: {
  userId: string;
  model: string;
  inputTokens: number;
  cachedInputTokens?: number;
  outputTokens: number;
  inputTokensIncludeCached?: boolean;
  chargeCredits?: boolean;
  apiKeyPrefix?: string;
  fixedCredits?: number;
  providerCostMicrodollars?: number;
}) {
  const user = await ctx.db
    .query("userCredits")
    .withIndex("by_userId", (q: any) => q.eq("userId", args.userId))
    .unique();

  if (!user) return { costMicrodollars: 0, creditsCharged: 0 };

  if (args.fixedCredits !== undefined) {
    const cost = Math.max(0, Math.ceil(args.fixedCredits));
    return await chargeCredits(ctx, user, args, { cost, costMicrodollars: 0, retailMicrodollars: cost * 1000 });
  }

  return await chargeCredits(ctx, user, args, await priceTokenUsage(ctx, args));
}

async function priceTokenUsage(ctx: any, args: {
  model: string;
  inputTokens: number;
  cachedInputTokens?: number;
  outputTokens: number;
  inputTokensIncludeCached?: boolean;
  providerCostMicrodollars?: number;
}) {

  const { row: pricing, rateModelId, fallback: pricingFallback } = await pricingFor(ctx, args.model);

  const effectivePricing = resolveScheduledPricing(pricing, Date.now());
  const inputTokens = Math.max(0, args.inputTokens);
  const cachedInputTokens = Math.max(0, args.cachedInputTokens ?? 0);
  const freshInputTokens = args.inputTokensIncludeCached === false
    ? inputTokens
    : Math.max(0, inputTokens - cachedInputTokens);
  const cachedInputRate = effectivePricing.cachedInputCostPerMtok
    ?? effectivePricing.inputCostPerMtok;
  // Wholesale (provider) cost — stays on the ledger as costMicrodollars so
  // margin telemetry is truthful.
  const inputCost = (freshInputTokens / 1_000_000) * effectivePricing.inputCostPerMtok
    + (cachedInputTokens / 1_000_000) * cachedInputRate;
  const outputCost = (args.outputTokens / 1_000_000) * effectivePricing.outputCostPerMtok;
  const totalCostDollars = inputCost + outputCost;
  const costMicrodollars = args.providerCostMicrodollars ?? Math.round(totalCostDollars * 1_000_000);

  // Retail — what the user is charged (launch T0.5). modelRetailPricing is
  // documented as "what we charge users" and had no readers on the debit
  // path, so metered usage billed at wholesale. When no retail row exists,
  // apply a floor markup rather than ever billing below cost. The cached
  // rate keeps the same discount ratio retail has to wholesale on input.
  const { retailInputRate, retailOutputRate } = await retailRatesFor(ctx, rateModelId, effectivePricing);
  const retailCachedRate = effectivePricing.inputCostPerMtok > 0
    ? retailInputRate * (cachedInputRate / effectivePricing.inputCostPerMtok)
    : 0;
  const retailDollars = (freshInputTokens / 1_000_000) * retailInputRate
    + (cachedInputTokens / 1_000_000) * retailCachedRate
    + (args.outputTokens / 1_000_000) * retailOutputRate;
  const retailMicrodollars = Math.round(retailDollars * 1_000_000);
  // Credits = ceil(USD * 1000). Ceil the integer micro-dollar figure, not
  // the float, so 0.75 * 1000 = 750.0000000001 does not become 751.
  const cost = Math.ceil(retailMicrodollars / 1000);

  return {
    cost,
    costMicrodollars,
    retailMicrodollars,
    ...(pricingFallback ? { pricingFallback: true } : {}),
  };
}

/** Read-only display estimate; shares settlement's exact cards and rounding. */
export const quoteBuildCredits = internalQuery({
  args: { segments: v.array(v.object({
    model: v.string(),
    inputTokens: v.number(),
    cachedInputTokens: v.optional(v.number()),
    outputTokens: v.number(),
    inputTokensIncludeCached: v.optional(v.boolean()),
  })) },
  handler: async (ctx, { segments }) => {
    if (segments.length > 32) throw new Error("Too many pricing segments");
    let credits = 0;
    for (const segment of segments) {
      if (![segment.inputTokens, segment.cachedInputTokens ?? 0, segment.outputTokens]
        .every(value => Number.isSafeInteger(value) && value >= 0)) {
        throw new Error("Invalid token counts");
      }
      credits += (await priceTokenUsage(ctx, segment)).cost;
    }
    return { credits };
  },
});

async function chargeCredits(ctx: any, user: any, args: {
  userId: string;
  chargeCredits?: boolean;
  apiKeyPrefix?: string;
}, priced: { cost: number; costMicrodollars: number; retailMicrodollars: number; pricingFallback?: boolean }) {
  const { cost, costMicrodollars, retailMicrodollars, pricingFallback } = priced;
  // Clamp the debit to what the user actually has. Previously the patch
  // did `Math.max(credits - cost, 0)` but still returned cost as if the
  // full amount was billed — the usage log then disagreed with the
  // balance. Split the cost into what we actually took (actualCharged)
  // vs what we couldn't cover (overdraftCredits). Concurrent writers
  // are non-issues here: Convex serializes same-doc mutations, so
  // whichever commits first sees the real available balance.
  const planAvailable = Math.max(user.creditsRemaining, 0);
  const purchasedAvailable = Math.max(user.purchasedCredits ?? 0, 0);
  const available = planAvailable + purchasedAvailable;
  const shouldCharge = args.chargeCredits !== false;
  const actualCharged = shouldCharge ? Math.min(cost, available) : 0;
  const overdraftCredits = shouldCharge ? cost - actualCharged : 0;

  // The key's new lifetime spend, when this debit was attributed to it.
  // The backend's in-flight key ledger adopts it as the settled total.
  let apiKeyCreditsSpent: number | undefined;
  if (actualCharged > 0) {
    // Plan-period credits first (they expire); purchased credits last
    // (they never do) — launch T0.3.
    const fromPlan = Math.min(actualCharged, planAvailable);
    const fromPurchased = actualCharged - fromPlan;
    await ctx.db.patch(user._id, {
      creditsRemaining: planAvailable - fromPlan,
      ...(fromPurchased > 0 ? { purchasedCredits: purchasedAvailable - fromPurchased } : {}),
      updatedAt: Date.now(),
    });
    if (args.apiKeyPrefix) {
      const key = await ctx.db
        .query("apiKeys")
        .withIndex("by_prefix", (q: any) => q.eq("prefix", args.apiKeyPrefix!))
        .first();
      // Only the owner's own key accrues the owner's spend.
      if (key && key.userId === args.userId) {
        apiKeyCreditsSpent = (key.creditsSpent ?? 0) + actualCharged;
        await ctx.db.patch(key._id, { creditsSpent: apiKeyCreditsSpent });
      }
    }
  }

  return {
    costMicrodollars,
    retailMicrodollars,
    creditsCharged: actualCharged,
    overdraftCredits,
    ...(apiKeyCreditsSpent !== undefined ? { apiKeyCreditsSpent } : {}),
    ...(pricingFallback ? { pricingFallback: true } : {}),
  };
}

// ─── Correct historical failed-build charges ──────────────────────
// Idempotent launch migration. Failed attempts were historically charged
// metered credits even though the product promise preserved their turn. Keep
// the real provider cost and original debit on the ledger, restore the user's
// balance, and zero the net charge used by account/admin totals.
export const refundFailedBuildCredits = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("usageLog").collect();
    const candidates = rows.filter((row) =>
      REFUNDABLE_BUILD_OUTCOMES.has(row.buildOutcome ?? "")
      && row.creditsCharged > 0
      && row.creditsRefundedAt === undefined
    );
    const now = Date.now();
    const byUser = new Map<string, number>();
    let refundedRows = 0;
    let creditsRefunded = 0;
    let skippedRows = 0;

    for (const row of candidates) {
      const credits = Math.max(0, row.creditsCharged);
      const account = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q) => q.eq("userId", row.userId))
        .unique();
      if (!account) {
        skippedRows += 1;
        continue;
      }

      // Refunds go to the non-expiring pool: which pool the charge drained is
      // not recorded, and a plan-pool refund would vanish at the next reset.
      await ctx.db.patch(account._id, {
        purchasedCredits: (account.purchasedCredits ?? 0) + credits,
        updatedAt: now,
      });
      await ctx.db.patch(row._id, {
        creditsCharged: 0,
        creditsRefunded: credits,
        creditsRefundedAt: now,
      });
      byUser.set(row.userId, (byUser.get(row.userId) ?? 0) + credits);
      refundedRows += 1;
      creditsRefunded += credits;
    }

    return {
      refundedRows,
      creditsRefunded,
      skippedRows,
      users: Array.from(byUser, ([userId, credits]) => ({ userId, credits })),
    };
  },
});

// ─── Correct a misclassified no-change build ──────────────────────
// Operator-only, one-row correction for a build that was recorded as success
// before the no-file completion guard existed. The usage row remains as the
// audit record: provider cost and token usage are preserved, while the net
// credit charge and outcome are corrected exactly once.
export const correctNoChangeBuildCharge = internalMutation({
  args: {
    usageLogId: v.id("usageLog"),
    expectedUserId: v.string(),
    expectedSessionId: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.usageLogId);
    if (!row) return { corrected: false, reason: "not-found" as const };
    if (row.userId !== args.expectedUserId || row.sessionId !== args.expectedSessionId) {
      return { corrected: false, reason: "identity-mismatch" as const };
    }
    if (row.creditsRefundedAt !== undefined) {
      return { corrected: false, reason: "already-corrected" as const };
    }
    if (row.buildOutcome !== "success" || !(row.creditsCharged > 0)) {
      return { corrected: false, reason: "not-a-charged-success" as const };
    }

    const account = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", row.userId))
      .unique();
    if (!account) return { corrected: false, reason: "no-user" as const };

    const credits = Math.max(0, row.creditsCharged);
    const now = Date.now();
    await ctx.db.patch(account._id, {
      purchasedCredits: (account.purchasedCredits ?? 0) + credits,
      updatedAt: now,
    });
    await ctx.db.patch(row._id, {
      buildOutcome: "incomplete",
      creditsCharged: 0,
      creditsRefunded: credits,
      creditsRefundedAt: now,
    });

    return {
      corrected: true,
      creditsRefunded: credits,
      usageLogId: row._id,
    };
  },
});

// ─── Get balance ────────────────────────────────────────────────────
export const getBalance = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    if (!user) {
      const plan = balancePlanSnapshot("free");
      return {
        userId: args.userId,
        planId: "free",
        planName: plan.name,
        monthlyCredits: plan.monthlyCredits,
        creditsRemaining: PLAN_DEFAULTS["free"]!.credits,
        planCredits: PLAN_DEFAULTS["free"]!.credits,
        purchasedCredits: 0,
        lastPurchaseAt: null,
        periodStart: Date.now(),
        periodEnd: Date.now() + 30 * 24 * 60 * 60 * 1000,
        plan,
      };
    }

    const plan = await ctx.db
      .query("plans")
      .withIndex("by_planId", (q) => q.eq("planId", user.planId))
      .unique();

    const planSnapshot = balancePlanSnapshot(user.planId, plan);

    // When this account last paid for credits (Stripe top-up or x402), ignoring
    // refunded grants. Publishing is a paid feature; a free-plan account that
    // bought credits is a paying customer even after spending them.
    const topups = await ctx.db
      .query("creditTopups")
      .withIndex("by_userId", (q) => q.eq("userId", user.userId))
      .collect();
    const lastPurchaseAt = topups
      .filter((topup) => !topup.refundedAt)
      .reduce<number | null>((latest, topup) => (latest === null || topup.grantedAt > latest ? topup.grantedAt : latest), null);

    return {
      userId: user.userId,
      planId: user.planId,
      planName: planSnapshot.name,
      monthlyCredits: planSnapshot.monthlyCredits,
      // Total spendable (plan + purchased) — the contract every reader already
      // relied on. The pools are exposed separately for the UI (launch T0.3).
      creditsRemaining: totalCredits(user),
      planCredits: Math.max(0, user.creditsRemaining),
      purchasedCredits: Math.max(0, user.purchasedCredits ?? 0),
      lastPurchaseAt,
      periodStart: user.periodStart,
      periodEnd: user.periodEnd,
      billingCycle: user.billingCycle ?? null,
      plan: planSnapshot,
    };
  },
});

// ─── Reset period ───────────────────────────────────────────────────
// internalMutation — called by backend after plan change / period expiry.
// Public exposure would let any visitor reset any user's quotas, handing
// out unlimited free turns.
export const resetPeriod = internalMutation({
  args: {
    userId: v.string(),
    // Stripe's new current period (ms), from the renewal invoice.
    periodStart: v.optional(v.number()),
    periodEnd: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    if (!user) return null;

    // A lapsed period on a non-paying account must not self-issue a fresh
    // month of quota (launch T0.4). The webhook that restores `active` on a
    // successful payment is what unlocks the refill.
    const dunning = billingBlock(user);
    if (dunning) return { reset: false, code: dunning.code };

    // A wallet account's period rolls over without a grant: its balance is
    // exactly what it paid for, and purchasedCredits is never touched here.
    const wallet = isWalletAccount(user.userId);
    const grant = wallet ? 0 : await planGrant(ctx, user.planId, user.billingCycle);
    const now = Date.now();
    await ctx.db.patch(user._id, {
      creditsRemaining: wallet ? user.creditsRemaining : grant,
      periodGrantCredits: grant,
      ...grantPeriod(user.billingCycle, now, args),
      updatedAt: now,
    });

    return await ctx.db.get(user._id);
  },
});

// ─── Add credits (one-time top-up packs) ────────────────────────────
// internalMutation — called only by the Stripe webhook after payment
// verification. Additive (unlike upgradePlan's SET), so it carries its own
// idempotency: the dedup row keyed on the Stripe session id and the balance
// bump commit in one serializable mutation, so a duplicate delivery (even a
// rare concurrent one) grants exactly once.
export const addCredits = internalMutation({
  args: {
    userId: v.string(),
    credits: v.number(),
    sessionId: v.string(),
    packId: v.string(),
  },
  handler: async (ctx, args) => {
    if (!(args.credits > 0)) return { granted: false, reason: "non-positive" };

    const already = await ctx.db
      .query("creditTopups")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .unique();
    if (already) return { granted: false, reason: "duplicate" };

    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();
    if (!user) return { granted: false, reason: "no-user" };

    const purchased = (user.purchasedCredits ?? 0) + args.credits;
    await ctx.db.patch(user._id, { purchasedCredits: purchased, updatedAt: Date.now() });
    const newBalance = totalCredits({ ...user, purchasedCredits: purchased });
    await ctx.db.insert("creditTopups", {
      userId: args.userId,
      sessionId: args.sessionId,
      packId: args.packId,
      credits: args.credits,
      grantedAt: Date.now(),
    });
    return { granted: true, newBalance };
  },
});

// ─── Revoke a top-up (refund) ───────────────────────────────────────
// internalMutation — called only by the charge.refunded webhook handler.
// Reverses a one-time credit grant when its charge is refunded, clamped so
// the balance never goes negative. Idempotent via refundedAt (defence in
// depth on top of the event-id dedupe in the webhook dispatch).
export const revokeTopupBySession = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const topup = await ctx.db
      .query("creditTopups")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .unique();
    if (!topup) return { revoked: false, reason: "no-topup" };
    if (topup.refundedAt) return { revoked: false, reason: "already-refunded" };

    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", topup.userId))
      .unique();
    if (user) await takeBackCredits(ctx, user, topup.credits);
    await ctx.db.patch(topup._id, { refundedAt: Date.now() });
    return { revoked: true, reversed: topup.credits };
  },
});

/**
 * Remove credits that were granted into the purchased pool (a reversed
 * top-up): purchased first, then whatever is left from the plan pool, clamped
 * at zero. Returns the new spendable total.
 */
export async function takeBackCredits(
  ctx: any,
  user: { _id: any; creditsRemaining: number; purchasedCredits?: number },
  credits: number,
): Promise<number> {
  const purchased = Math.max(0, user.purchasedCredits ?? 0);
  const plan = Math.max(0, user.creditsRemaining);
  const fromPurchased = Math.min(credits, purchased);
  const fromPlan = Math.min(Math.max(0, credits - fromPurchased), plan);
  await ctx.db.patch(user._id, {
    purchasedCredits: purchased - fromPurchased,
    creditsRemaining: plan - fromPlan,
    updatedAt: Date.now(),
  });
  return purchased - fromPurchased + plan - fromPlan;
}

// ─── Upgrade plan ───────────────────────────────────────────────────
// internalMutation — called only by Stripe webhook handlers in the
// backend after payment verification. Public exposure would let any
// visitor upgrade themselves (or anyone else) to Pro for free — a
// catastrophic billing fraud vector.
export const upgradePlan = internalMutation({
  args: {
    userId: v.string(),
    planId: v.string(),
    // Optional. When "annual", the credit grant is uplifted by annualBonusPct from
    // pricingConfig (default +20%). Webhook handlers forward this from
    // Stripe session/subscription metadata so the +20% credit promise is
    // honored end-to-end.
    billingCycle: v.optional(v.union(
      v.literal("monthly"),
      v.literal("annual"),
    )),
    // true for a NEW subscription (or the downgrade to Free on cancel): the
    // full grant and a fresh period. Otherwise this is a mid-period plan
    // change, which keeps the period and adds only the grant difference.
    refill: v.optional(v.boolean()),
    // Stripe's current period (ms), when the caller has it.
    periodStart: v.optional(v.number()),
    periodEnd: v.optional(v.number()),
    checkout: v.optional(v.object({
      sessionId: v.string(),
      subscriptionId: v.string(),
      customerId: v.string(),
      eventCreated: v.optional(v.number()),
    })),
  },
  handler: async (ctx, args) => {
    const checkout = args.checkout;
    const account = checkout ? await ctx.db.query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.userId)).unique() : null;
    if (checkout) {
      if (!account) throw new Error("Checkout user not found");
      const prior = await ctx.db.query("stripeSubscriptionGrants")
        .withIndex("by_subscriptionId", (q) => q.eq("subscriptionId", checkout.subscriptionId)).unique();
      if (prior) {
        if (prior.userId !== args.userId) throw new Error("Subscription ownership mismatch");
        return { checkoutProvisioned: false };
      }
      if (checkout.eventCreated !== undefined && checkout.eventCreated < (account.subscriptionEventAt ?? 0)) {
        return { checkoutProvisioned: false, checkoutStale: true };
      }
    }
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_planId", (q) => q.eq("planId", args.planId))
      .unique();

    if (!plan) throw new Error(`Unknown plan: ${args.planId}`);

    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    const billingCycle = args.billingCycle ?? user?.billingCycle;
    const grant = await planGrant(ctx, args.planId, billingCycle);
    const now = Date.now();
    const refill = checkout ? account?.stripeSubscriptionId !== checkout.subscriptionId : args.refill;
    const provisioned = !checkout || refill || user?.planId !== args.planId || user?.billingCycle !== billingCycle;
    const finish = async (creditId: NonNullable<typeof user>["_id"]) => {
      if (checkout && account) {
        await ctx.db.patch(account._id, {
          stripeCustomerId: checkout.customerId,
          stripeSubscriptionId: checkout.subscriptionId,
          ...(checkout.eventCreated !== undefined ? { subscriptionEventAt: checkout.eventCreated } : {}),
          updatedAt: now,
        });
        await ctx.db.patch(creditId, { billingStatus: "active", billingStatusUpdatedAt: now, updatedAt: now });
        await ctx.db.insert("stripeSubscriptionGrants", {
          subscriptionId: checkout.subscriptionId, checkoutSessionId: checkout.sessionId,
          userId: args.userId, planId: args.planId, billingCycle: billingCycle ?? "monthly",
          provisioned: Boolean(provisioned), grantedAt: now,
        });
      }
      const result = await ctx.db.get(creditId);
      return checkout ? { ...result, checkoutProvisioned: Boolean(provisioned) } : result;
    };

    if (user) {
      if (refill) {
        await ctx.db.patch(user._id, {
          planId: args.planId,
          creditsRemaining: grant,
          periodGrantCredits: grant,
          ...grantPeriod(billingCycle, now, args),
          updatedAt: now,
          ...(args.billingCycle ? { billingCycle: args.billingCycle } : {}),
        });
      } else if (provisioned) {
        // Mid-period change (subscription.updated): only the grant above what
        // this period already received is added, never a refill, and a
        // downgrade keeps what is left without clawing it back.
        const baseline = user.periodGrantCredits
          ?? await planGrant(ctx, user.planId, user.billingCycle);
        const added = Math.max(0, grant - baseline);
        await ctx.db.patch(user._id, {
          planId: args.planId,
          creditsRemaining: Math.max(0, user.creditsRemaining) + added,
          periodGrantCredits: Math.max(baseline, grant),
          ...(args.periodEnd !== undefined && billingCycle !== "annual"
            ? grantPeriod(billingCycle, now, args)
            : {}),
          updatedAt: now,
          ...(args.billingCycle ? { billingCycle: args.billingCycle } : {}),
        });
      }

      // Q-19: attribute conversion to referrer if this user was referred
      const userDoc = await ctx.db
        .query("users")
        .withIndex("by_externalId", (q) => q.eq("externalId", args.userId))
        .first();
      if (provisioned && userDoc?.invitedByUserId) {
        await ctx.scheduler.runAfter(0, internal.referrals.attributeConversion, {
          refereeId: userDoc._id,
          planId: args.planId,
        });
      }

      return finish(user._id);
    }

    // Create new account with this plan
    const id = await ctx.db.insert("userCredits", {
      userId: args.userId,
      planId: args.planId,
      creditsRemaining: grant,
      periodGrantCredits: grant,
      ...grantPeriod(billingCycle, now, args),
      updatedAt: now,
      ...(args.billingCycle ? { billingCycle: args.billingCycle } : {}),
    });

    return finish(id);
  },
});

// ─── Set billing status (dunning) ──────────────────────────────────
export const setBillingStatus = internalMutation({
  args: {
    userId: v.string(),
    billingStatus: v.union(
      v.literal("active"),
      v.literal("past_due"),
      v.literal("paused"),
    ),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();
    if (!user) return null;
    await ctx.db.patch(user._id, {
      billingStatus: args.billingStatus,
      billingStatusUpdatedAt: Date.now(),
      updatedAt: Date.now(),
    });
    return user._id;
  },
});

// ─── Check if credit system is available ────────────────────────────
export const isAvailable = query({
  args: {},
  handler: async (ctx) => {
    const plans = await ctx.db.query("plans").take(1);
    return plans.length > 0;
  },
});

// ─── One-currency data migration (audit §4) ─────────────────────────
// Idempotent. Strips the retired turn-pool, first-build-grace and cooldown
// fields from existing rows so the deprecated schema columns can later be
// dropped outright. Credits are untouched: the monthly grant and purchased
// pool were already the balance every build was admitted and charged on.
//   npx convex run credits:migrateToCreditsOnly '{}'
export const migrateToCreditsOnly = internalMutation({
  args: {},
  handler: async (ctx) => {
    let accounts = 0;
    for (const row of await ctx.db.query("userCredits").collect()) {
      const stale = row.anyBuildsRemaining !== undefined
        || row.cheapBuildsRemaining !== undefined
        || row.firstBuildCompletedAt !== undefined
        || (row.activeBuilds ?? []).some((r) => r.cheap !== undefined);
      if (!stale) continue;
      await ctx.db.patch(row._id, {
        anyBuildsRemaining: undefined,
        cheapBuildsRemaining: undefined,
        firstBuildCompletedAt: undefined,
        ...(row.activeBuilds
          ? { activeBuilds: row.activeBuilds.map(({ cheap: _cheap, ...r }) => r) }
          : {}),
      });
      accounts += 1;
    }

    let plans = 0;
    for (const row of await ctx.db.query("plans").collect()) {
      const stale = row.anyModelBuilds !== undefined || row.cheapBuilds !== undefined
        || row.turnsIncluded !== undefined || row.bonusCredits !== undefined
        || row.projectCooldownSeconds !== undefined || row.projectsTooltip !== undefined;
      if (!stale) continue;
      await ctx.db.patch(row._id, {
        anyModelBuilds: undefined,
        cheapBuilds: undefined,
        turnsIncluded: undefined,
        bonusCredits: undefined,
        projectCooldownSeconds: undefined,
        projectsTooltip: undefined,
      });
      plans += 1;
    }

    let levers = 0;
    for (const row of await ctx.db.query("platformLevers").collect()) {
      if (row.cooldownSecondsByPlan === undefined) continue;
      await ctx.db.patch(row._id, { cooldownSecondsByPlan: undefined });
      levers += 1;
    }

    let rateStates = 0;
    for (const row of await ctx.db.query("userRateState").collect()) {
      if (row.currentCooldownEndsAt === undefined) continue;
      await ctx.db.patch(row._id, { currentCooldownEndsAt: undefined });
      rateStates += 1;
    }

    return { accounts, plans, levers, rateStates };
  },
});
