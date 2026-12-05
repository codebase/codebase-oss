/**
 * Convex Referrals — Affiliate program logic.
 *
 * Queries for dashboard reads, mutations for user actions,
 * internal mutations for cron-driven tier checks and fraud sweeps.
 */
import { query, internalQuery, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { ensureCreditsAccount } from "./credits";
import {
  DEFAULT_CONFIG,
  DEFAULT_VESTING_DAYS,
  effectiveTerms,
  normalizeCode,
  isValidCodeShape,
  isDenylisted,
  isVanityCode,
  generateSystemCode,
  idempotencyKey,
  computeCurrentTier,
  tiersToGrant,
  computeRewardAmount,
} from "./referralHelpers";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The reward numbers that apply to one referrer: the global config with
 * their negotiated overrides layered on. Every spend decision reads this
 * rather than the raw config, so a term set on the influencer row cannot be
 * honored by one code path and ignored by the next.
 *
 * Net 30 (`DEFAULT_VESTING_DAYS`) is the default vesting clock: rewards are
 * deferred so fraud review can cancel before the payout cron credits them.
 * A negotiated `vestingDays` moves that clock for one influencer only.
 */
async function termsFor(ctx: any, referrerId: any) {
  const config = await getConfig(ctx);
  const referrer = await ctx.db.get(referrerId);
  return {
    ...effectiveTerms(config, referrer?.influencerTerms),
    planMultipliers: config.planMultipliers ?? {},
    tiers: config.tiers,
  };
}

// ─── Config singleton ──────────────────────────────────────────────

// Read the config singleton. In query context (read-only) returns defaults
// if the row doesn't exist. In mutation context, auto-seeds it.
async function getConfig(ctx: any) {
  const row = await ctx.db
    .query("referralConfig")
    .withIndex("by_singleton", (q: any) => q.eq("singleton", "main"))
    .unique();
  if (row) return row;
  // Try to auto-seed — silently fall back to defaults if in query context
  try {
    const id = await ctx.db.insert("referralConfig", {
      singleton: "main" as const,
      ...DEFAULT_CONFIG,
    });
    return await ctx.db.get(id);
  } catch {
    return { singleton: "main" as const, ...DEFAULT_CONFIG };
  }
}

// ─── Public config query ───────────────────────────────────────────

export const getPublicConfig = query({
  args: {},
  handler: async (ctx) => {
    // Read-only — cannot auto-seed like getConfig does in mutations.
    const row = await ctx.db
      .query("referralConfig")
      .withIndex("by_singleton", (q: any) => q.eq("singleton", "main"))
      .unique();
    const config = row ?? DEFAULT_CONFIG;
    return {
      tiers: config.tiers,
      conversionReward: config.conversionReward,
      hostingReward: config.hostingReward,
      attributionWindowDays: config.attributionWindowDays,
      vestingDays: 30,
    };
  },
});

// ─── Public queries ────────────────────────────────────────────────

export const getMyStats = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const config = await getConfig(ctx);
    const codes = await ctx.db
      .query("referralCodes")
      .withIndex("by_userId_active", (q: any) => q.eq("userId", userId).eq("isActive", true))
      .collect();
    const activeCode = codes[0] ?? null;

    if (!activeCode) return { code: null, clicks: 0, signups: 0, conversions: 0, hostings: 0, tier: null, nextTier: null, rewards: [] };

    const events = await ctx.db
      .query("referralEvents")
      .withIndex("by_referrer_type", (q: any) => q.eq("referrerId", userId))
      .collect();

    const clicks = events.filter((e: any) => e.eventType === "click").length;
    const signups = events.filter((e: any) => e.eventType === "signup").length;
    const conversionEvents = events.filter((e: any) => e.eventType === "conversion");
    const distinctConversions = new Set(conversionEvents.map((e: any) => e.refereeId?.toString()).filter(Boolean)).size;
    const hostings = events.filter((e: any) => e.eventType === "hosting").length;

    const tier = computeCurrentTier(distinctConversions, config.tiers);
    const nextTier = config.tiers.find((t: any) => t.threshold > (tier?.threshold ?? 0)) ?? null;

    return {
      code: activeCode.code,
      clicks,
      signups,
      conversions: distinctConversions,
      hostings,
      tier,
      nextTier,
    };
  },
});

export const getMyEvents = internalQuery({
  args: {
    userId: v.id("users"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, limit }) => {
    const cap = Math.min(limit ?? 50, 200);
    return await ctx.db
      .query("referralEvents")
      .withIndex("by_referrer_type", (q: any) => q.eq("referrerId", userId))
      .order("desc")
      .take(cap);
  },
});

export const getMyRewards = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    return await ctx.db
      .query("referralRewards")
      .withIndex("by_referrer", (q: any) => q.eq("referrerId", userId))
      .order("desc")
      .take(100);
  },
});

export const getMyGraph = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const events = await ctx.db
      .query("referralEvents")
      .withIndex("by_referrer_type", (q: any) => q.eq("referrerId", userId))
      .collect();

    const NODE_CAP = 500;
    const refereeMap = new Map<string, { id: string; stages: Set<string> }>();

    for (const e of events) {
      if (!e.refereeId) continue;
      const key = e.refereeId.toString();
      if (!refereeMap.has(key)) {
        if (refereeMap.size >= NODE_CAP) break;
        refereeMap.set(key, { id: key, stages: new Set() });
      }
      refereeMap.get(key)!.stages.add(e.eventType);
    }

    const nodes = Array.from(refereeMap.values()).map((n) => ({
      id: n.id,
      stages: Array.from(n.stages),
    }));
    const edges = nodes.map((n) => ({
      source: userId.toString(),
      target: n.id,
    }));

    return {
      nodes: [{ id: userId.toString(), stages: ["referrer"] }, ...nodes],
      edges,
      truncated: events.some((e: any) => e.refereeId && !refereeMap.has(e.refereeId.toString())),
    };
  },
});

export const validateCode = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const normalized = normalizeCode(code);
    if (!isValidCodeShape(normalized)) return { valid: false, reason: "invalid-shape" };

    const row = await ctx.db
      .query("referralCodes")
      .withIndex("by_code", (q: any) => q.eq("code", normalized))
      .first();

    if (!row) return { valid: false, reason: "unknown" };
    return { valid: true };
  },
});

// ─── User-facing mutations ─────────────────────────────────────────

// internalMutation — the `isAdminIssued` flag gates vanity codes, and a
// public mutation would let any caller set it to true to self-grant a
// vanity code. The backend issues codes via `referralService.js`; the
// admin flag is only set after requireAdmin() succeeds server-side.
export const generateCode = internalMutation({
  args: {
    userId: v.id("users"),
    customCode: v.optional(v.string()),
    isAdminIssued: v.optional(v.boolean()),
  },
  handler: async (ctx, { userId, customCode, isAdminIssued }) => {
    const code = customCode ? normalizeCode(customCode) : generateSystemCode(userId);

    if (!isValidCodeShape(code)) throw new Error("Code must be 4–24 chars, lowercase alnum + dashes");
    if (isDenylisted(code)) throw new Error("That code is reserved");

    // Vanity codes (no numeric suffix, e.g. "kaspa" instead of "kaspa-12345")
    // are admin-issued only. Regular users must use the name-digits format.
    if (customCode && isVanityCode(code) && !isAdminIssued) {
      throw new Error("Vanity codes (without numbers) are reserved for administrators. Use a code like 'yourname-123' or click Auto-generate.");
    }

    const existing = await ctx.db
      .query("referralCodes")
      .withIndex("by_code", (q: any) => q.eq("code", code))
      .first();
    if (existing && existing.userId !== userId) throw new Error("Code already taken");

    // Deactivate previous codes for this user
    const prev = await ctx.db
      .query("referralCodes")
      .withIndex("by_userId_active", (q: any) => q.eq("userId", userId).eq("isActive", true))
      .collect();
    for (const p of prev) {
      await ctx.db.patch(p._id, { isActive: false });
    }

    const id = await ctx.db.insert("referralCodes", {
      userId,
      code,
      isActive: true,
      source: customCode ? "custom" : "system",
      createdAt: Date.now(),
    });

    return { code, id };
  },
});

export const trackClick = internalMutation({
  args: {
    code: v.string(),
    anonId: v.string(),
  },
  handler: async (ctx, { code, anonId }) => {
    const normalized = normalizeCode(code);
    if (!isValidCodeShape(normalized)) return { tracked: false };

    const codeRow = await ctx.db
      .query("referralCodes")
      .withIndex("by_code", (q: any) => q.eq("code", normalized))
      .first();
    if (!codeRow) return { tracked: false };

    // Dedup: one click per (code, anonId) per 24h
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const recentClicks = await ctx.db
      .query("referralEvents")
      .withIndex("by_anonId", (q: any) => q.eq("anonId", anonId))
      .filter((q: any) => q.and(
        q.eq(q.field("code"), normalized),
        q.eq(q.field("eventType"), "click"),
        q.gte(q.field("timestamp"), dayAgo),
      ))
      .first();

    if (recentClicks) return { tracked: false, reason: "dedup" };

    await ctx.db.insert("referralEvents", {
      code: normalized,
      referrerId: codeRow.userId,
      refereeId: undefined,
      anonId,
      eventType: "click",
      timestamp: Date.now(),
    });

    return { tracked: true };
  },
});

// ─── Internal mutations (called from other modules / crons) ────────

export const attributeSignup = internalMutation({
  args: {
    newUserId: v.id("users"),
    referralCode: v.string(),
  },
  handler: async (ctx, { newUserId, referralCode }) => {
    const normalized = normalizeCode(referralCode);
    const codeRow = await ctx.db
      .query("referralCodes")
      .withIndex("by_code", (q: any) => q.eq("code", normalized))
      .first();
    if (!codeRow) return;

    // Self-referral check
    if (codeRow.userId === newUserId) return;

    // Attribution window: skip if the most recent click for this code
    // is older than the referrer's window (default 30 days).
    const terms = await termsFor(ctx, codeRow.userId);
    const windowMs = terms.attributionWindowDays * DAY_MS;
    const lastClick = await ctx.db
      .query("referralEvents")
      .withIndex("by_code_type", (q: any) => q.eq("code", normalized).eq("eventType", "click"))
      .order("desc")
      .first();
    if (lastClick && Date.now() - lastClick.timestamp > windowMs) return;

    // Idempotency: only one signup attribution per user
    const existingEvent = await ctx.db
      .query("referralEvents")
      .withIndex("by_referee", (q: any) => q.eq("refereeId", newUserId))
      .filter((q: any) => q.eq(q.field("eventType"), "signup"))
      .first();
    if (existingEvent) return;

    await ctx.db.insert("referralEvents", {
      code: normalized,
      referrerId: codeRow.userId,
      refereeId: newUserId,
      eventType: "signup",
      timestamp: Date.now(),
    });

    await ctx.db.patch(newUserId, {
      invitedByUserId: codeRow.userId,
      invitedViaCode: normalized,
      invitedAt: Date.now(),
    });
  },
});

export const attributeConversion = internalMutation({
  args: {
    refereeId: v.id("users"),
    planId: v.string(),
  },
  handler: async (ctx, { refereeId, planId }) => {
    const referee = await ctx.db.get(refereeId);
    if (!referee?.invitedByUserId) return;

    const referrerId = referee.invitedByUserId;
    const terms = await termsFor(ctx, referrerId);

    // Idempotency: one conversion per (referrer, referee) pair
    const ikey = idempotencyKey("conversion", refereeId);
    const existing = await ctx.db
      .query("referralRewards")
      .withIndex("by_idempotencyKey", (q: any) => q.eq("idempotencyKey", ikey))
      .first();
    if (existing) return;

    // Attribution window: skip if the original click is older than the
    // configured window (default 30 days).
    const signupEvent = await ctx.db
      .query("referralEvents")
      .withIndex("by_referee", (q: any) => q.eq("refereeId", refereeId))
      .filter((q: any) => q.eq(q.field("eventType"), "signup"))
      .first();
    if (signupEvent) {
      const windowMs = terms.attributionWindowDays * DAY_MS;
      if (Date.now() - signupEvent.timestamp > windowMs) return;
    }

    const credits = computeRewardAmount(terms.conversionReward, planId, terms.planMultipliers);
    const now = Date.now();

    // Record the event
    const eventId = await ctx.db.insert("referralEvents", {
      code: referee.invitedViaCode ?? "",
      referrerId,
      refereeId,
      eventType: "conversion",
      timestamp: now,
      metadata: { planId },
    });

    // Net 30: defer the reward. The processTierPayouts cron credits
    // matured rewards. This gives a fraud-review window before payout.
    await ctx.db.insert("referralRewards", {
      referrerId,
      sourceEventId: eventId,
      rewardType: "conversion",
      creditsGranted: credits,
      planIdAtTime: planId,
      idempotencyKey: ikey,
      deferredUntil: now + terms.vestingDays * DAY_MS,
      paidOut: false,
      grantedAt: now,
    });

    // Inline tier check (tier bonuses are also deferred)
    await ctx.scheduler.runAfter(0, internal.referrals.checkAndGrantTiers, { referrerId });
  },
});

export const attributeHostingActivation = internalMutation({
  args: {
    refereeId: v.id("users"),
    projectId: v.string(),
  },
  handler: async (ctx, { refereeId, projectId }) => {
    const referee = await ctx.db.get(refereeId);
    if (!referee?.invitedByUserId) return;

    const referrerId = referee.invitedByUserId;
    const terms = await termsFor(ctx, referrerId);

    // Idempotency: one hosting reward per referee
    const ikey = idempotencyKey("hosting", refereeId);
    const existing = await ctx.db
      .query("referralRewards")
      .withIndex("by_idempotencyKey", (q: any) => q.eq("idempotencyKey", ikey))
      .first();
    if (existing) return;

    const now = Date.now();
    const eventId = await ctx.db.insert("referralEvents", {
      code: referee.invitedViaCode ?? "",
      referrerId,
      refereeId,
      eventType: "hosting",
      timestamp: now,
      metadata: { projectId },
    });

    // Net 30: deferred payout
    await ctx.db.insert("referralRewards", {
      referrerId,
      sourceEventId: eventId,
      rewardType: "hosting",
      creditsGranted: terms.hostingReward,
      idempotencyKey: ikey,
      deferredUntil: now + terms.vestingDays * DAY_MS,
      paidOut: false,
      grantedAt: now,
    });
  },
});

export const checkAndGrantTiers = internalMutation({
  args: { referrerId: v.id("users") },
  handler: async (ctx, { referrerId }) => {
    const terms = await termsFor(ctx, referrerId);

    // Count distinct referees who converted
    const conversionEvents = await ctx.db
      .query("referralEvents")
      .withIndex("by_referrer_type", (q: any) => q.eq("referrerId", referrerId).eq("eventType", "conversion"))
      .collect();
    const distinctConversions = new Set(
      conversionEvents.map((e: any) => e.refereeId?.toString()).filter(Boolean),
    ).size;

    // Already-granted tier thresholds
    const grantedRewards = await ctx.db
      .query("referralRewards")
      .withIndex("by_referrer", (q: any) => q.eq("referrerId", referrerId))
      .filter((q: any) => q.eq(q.field("rewardType"), "tier_bonus"))
      .collect();
    const grantedThresholds = new Set(grantedRewards.map((r: any) => r.tier));

    const newTiers = tiersToGrant(distinctConversions, terms.tiers, grantedThresholds);

    const now = Date.now();
    for (const t of newTiers) {
      const ikey = `tier_bonus:${referrerId}:${t.threshold}`;
      const existing = await ctx.db
        .query("referralRewards")
        .withIndex("by_idempotencyKey", (q: any) => q.eq("idempotencyKey", ikey))
        .first();
      if (existing) continue;

      // Net 30: deferred payout
      await ctx.db.insert("referralRewards", {
        referrerId,
        rewardType: "tier_bonus",
        tier: t.threshold,
        creditsGranted: t.bonusCredits,
        idempotencyKey: ikey,
        deferredUntil: now + terms.vestingDays * DAY_MS,
        paidOut: false,
        grantedAt: now,
      });
    }
  },
});

export const processTierPayouts = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();

    // 1. Process matured deferred rewards (Net 30 payout)
    // Range on (paidOut=false, deferredUntil<=now): the old by_deferredUntil
    // scan with a filter walked every reward ever paid out on each tick.
    const matured = await ctx.db
      .query("referralRewards")
      .withIndex("by_paidOut_deferredUntil", (q: any) => q.eq("paidOut", false).lte("deferredUntil", now))
      .take(100); // batch size per cron tick

    for (const reward of matured) {
      // Check for fraud flag on the referrer — skip payout if flagged
      const flagged = await ctx.db
        .query("fraudFlags")
        .withIndex("by_userId", (q: any) => q.eq("userId", reward.referrerId))
        .filter((q: any) => q.eq(q.field("status"), "pending"))
        .first();
      if (flagged) continue; // hold payout until fraud review resolves

      // Daily cap check: sum credits paid out to this referrer in the last
      // 24h — by when the credit landed. grantedAt is creation time, a full
      // vesting period earlier, so it never matched a payout made today.
      const dayStart = now - 24 * 60 * 60 * 1000;
      const todayRewards = await ctx.db
        .query("referralRewards")
        .withIndex("by_referrer", (q: any) => q.eq("referrerId", reward.referrerId))
        .filter((q: any) => q.and(
          q.eq(q.field("paidOut"), true),
          q.gte(q.field("creditAppliedAt"), dayStart),
        ))
        .collect();
      const terms = await termsFor(ctx, reward.referrerId);
      const todayTotal = todayRewards.reduce((s: number, r: any) => s + r.creditsGranted, 0);
      if (todayTotal + reward.creditsGranted > terms.dailyRewardCapPerReferrer) {
        // Push the deferral out by 24h — try again tomorrow
        await ctx.db.patch(reward._id, { deferredUntil: now + DAY_MS });
        continue;
      }

      // Only a credit that landed counts as paid; otherwise retry next tick.
      if (!(await applyCredits(ctx, reward.referrerId, reward.creditsGranted))) continue;
      await ctx.db.patch(reward._id, { paidOut: true, creditAppliedAt: Date.now() });
    }

    // 2. Safety-net tier recomputation for recent conversions
    const twoHoursAgo = now - 2 * 60 * 60 * 1000;
    const recentConversions = await ctx.db
      .query("referralEvents")
      .withIndex("by_timestamp", (q: any) => q.gte("timestamp", twoHoursAgo))
      .filter((q: any) => q.eq(q.field("eventType"), "conversion"))
      .collect();

    const referrerIds = [...new Set(recentConversions.map((e: any) => e.referrerId))];
    for (const rid of referrerIds) {
      await ctx.scheduler.runAfter(0, internal.referrals.checkAndGrantTiers, { referrerId: rid });
    }
  },
});

// Founder backfill report: rewards marked paid before payouts resolved the
// referrer's externalId, so their credit never landed. Read-only — the
// founder decides whether to re-grant.
export const listUnappliedPaidRewards = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const cap = Math.min(Math.max(limit ?? 1000, 1), 5000);
    const paid = await ctx.db
      .query("referralRewards")
      .withIndex("by_paidOut_deferredUntil", (q: any) => q.eq("paidOut", true))
      .take(cap);
    const rows = [];
    let totalCredits = 0;
    for (const r of paid) {
      if (r.creditAppliedAt !== undefined || r.rewardType === "conversion_reversal") continue;
      if (!(r.creditsGranted > 0)) continue;
      const user = await ctx.db.get(r.referrerId);
      rows.push({
        rewardId: r._id,
        referrerId: r.referrerId,
        externalId: user?.externalId ?? null,
        email: user?.email ?? null,
        rewardType: r.rewardType,
        creditsGranted: r.creditsGranted,
        grantedAt: r.grantedAt,
      });
      totalCredits += r.creditsGranted;
    }
    return { rows, totalCredits, truncated: paid.length >= cap };
  },
});

export const fraudSweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const oneHourAgo = Date.now() - 60 * 60 * 1000;
    const recentClicks = await ctx.db
      .query("referralEvents")
      .withIndex("by_timestamp", (q: any) => q.gte("timestamp", oneHourAgo))
      .filter((q: any) => q.eq(q.field("eventType"), "click"))
      .take(1000);

    // Group by anonId → detect velocity
    const anonCounts = new Map<string, number>();
    for (const e of recentClicks) {
      if (!e.anonId) continue;
      anonCounts.set(e.anonId, (anonCounts.get(e.anonId) ?? 0) + 1);
    }

    for (const [anonId, count] of anonCounts) {
      if (count <= 5) continue;
      // Find referrerId from one of the clicks
      const sample = recentClicks.find((e: any) => e.anonId === anonId);
      if (!sample) continue;
      await flagUser(ctx, sample.referrerId, "anon-cluster-velocity", { anonId, count });
    }

    // Check for conversion velocity: >10 conversions for one referrer in 1h
    const recentConversions = await ctx.db
      .query("referralEvents")
      .withIndex("by_timestamp", (q: any) => q.gte("timestamp", oneHourAgo))
      .filter((q: any) => q.eq(q.field("eventType"), "conversion"))
      .take(1000);

    const referrerConvCounts = new Map<string, number>();
    for (const e of recentConversions) {
      const key = e.referrerId.toString();
      referrerConvCounts.set(key, (referrerConvCounts.get(key) ?? 0) + 1);
    }

    for (const [rid, count] of referrerConvCounts) {
      if (count <= 10) continue;
      // Find the actual Id
      const sample = recentConversions.find((e: any) => e.referrerId.toString() === rid);
      if (!sample) continue;
      await flagUser(ctx, sample.referrerId, "reward-velocity", { count });
    }
  },
});

// ─── Private helpers ───────────────────────────────────────────────

// userCredits is keyed by the user's externalId, not the Convex users _id
// the reward carries. Returns whether the credit was actually applied.
async function applyCredits(ctx: any, userId: any, credits: number): Promise<boolean> {
  const user = await ctx.db.get(userId);
  if (!user?.externalId) return false;
  const row = await ensureCreditsAccount(ctx, user.externalId);
  if (!row) return false;
  // Earned credits never expire with the plan period (launch T0.3).
  await ctx.db.patch(row._id, {
    purchasedCredits: (row.purchasedCredits ?? 0) + credits,
    updatedAt: Date.now(),
  });
  return true;
}

async function flagUser(ctx: any, userId: any, reason: string, details: any) {
  const existing = await ctx.db
    .query("fraudFlags")
    .withIndex("by_userId", (q: any) => q.eq("userId", userId))
    .filter((q: any) => q.and(
      q.eq(q.field("reason"), reason),
      q.eq(q.field("status"), "pending"),
    ))
    .first();
  if (existing) return;

  await ctx.db.insert("fraudFlags", {
    userId,
    reason: reason as any,
    status: "pending",
    details,
    flaggedAt: Date.now(),
  });
}
