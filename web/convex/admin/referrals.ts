/**
 * Admin referrals API — the operator plane for the affiliate program.
 *
 * Three things ran unattended before this existed:
 *  - `referrals.fraudSweep` (hourly cron) writes into `fraudFlags` with the
 *    schema comment "drained by human review". There was no drain.
 *  - `referralConfig` is the singleton that decides how many credits every
 *    conversion mints. It was only changeable by a deploy.
 *  - `referralRewards` carries Net-30 vesting (`deferredUntil` / `paidOut`)
 *    with no view of what is about to be paid out.
 *
 * Config changes mint credits, so they are founder-gated. Flag review is
 * admin-gated — rejecting a flag is reversible, and gating it too tightly is
 * how queues stop getting worked.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireFounder } from "./auth";
import { writeAudit } from "./audit";
import { DEFAULT_CONFIG, MAX_REWARD_CREDITS } from "../referralHelpers";

const DAY_MS = 24 * 60 * 60 * 1000;

const PERIOD_MS: Record<string, number> = {
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
  quarter: 90 * DAY_MS,
  year: 365 * DAY_MS,
};

const FLAG_REASONS = [
  "self-referral",
  "anon-cluster-velocity",
  "reward-velocity",
  "email-domain-match",
  "rapid-upgrade-downgrade",
] as const;

/**
 * One indexed pass per distinct id, then a Map join — never per-row lookups.
 *
 * Referral rows key on `v.id("users")`, but `/admin/users` deep-links on
 * `externalId`. Resolving both here is what lets an operator click through
 * from a payout to the account; linking the document id would render a link
 * that silently finds nobody.
 */
async function usersFor(ctx: any, userIds: Array<string>) {
  const out = new Map<string, { email: string | null; externalId: string | null }>();
  for (const id of new Set(userIds)) {
    const user = await ctx.db.get(id as any);
    out.set(id, { email: user?.email ?? null, externalId: user?.externalId ?? null });
  }
  return out;
}

// ─── Funnel overview ──────────────────────────────────────────────────
export const overview = query({
  args: {
    callerExternalId: v.optional(v.string()),
    period: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const window = PERIOD_MS[args.period ?? "month"] ?? PERIOD_MS.month!;
    const since = Date.now() - window;

    const events = await ctx.db
      .query("referralEvents")
      .withIndex("by_timestamp", (q) => q.gt("timestamp", since))
      .take(5000);

    const stages = { click: 0, signup: 0, conversion: 0, hosting: 0 };
    const byReferrer = new Map<string, { clicks: number; signups: number; conversions: number }>();
    for (const e of events) {
      stages[e.eventType] += 1;
      const key = String(e.referrerId);
      const agg = byReferrer.get(key) ?? { clicks: 0, signups: 0, conversions: 0 };
      if (e.eventType === "click") agg.clicks += 1;
      if (e.eventType === "signup") agg.signups += 1;
      if (e.eventType === "conversion") agg.conversions += 1;
      byReferrer.set(key, agg);
    }

    // Rewards granted in the same window, so credits-minted lines up with the
    // funnel that minted them.
    const rewards = await ctx.db.query("referralRewards").order("desc").take(2000);
    const inWindow = rewards.filter((r) => r.grantedAt >= since);
    let creditsGranted = 0;
    let creditsReversed = 0;
    for (const r of inWindow) {
      if (r.rewardType === "conversion_reversal") creditsReversed += Math.abs(r.creditsGranted);
      else creditsGranted += r.creditsGranted;
    }

    const top = [...byReferrer.entries()]
      .sort((a, b) => b[1].conversions - a[1].conversions || b[1].clicks - a[1].clicks)
      .slice(0, 15);
    const users = await usersFor(ctx, top.map(([id]) => id));

    return {
      period: args.period ?? "month",
      since,
      truncated: events.length >= 5000,
      // Credits-minted is derived from a separate bounded read, so it can be a
      // floor even when the event counts are complete. Report it separately
      // rather than letting one flag stand for both.
      rewardsTruncated: rewards.length >= 2000,
      stages,
      rates: {
        clickToSignup: stages.click > 0 ? stages.signup / stages.click : null,
        signupToConversion: stages.signup > 0 ? stages.conversion / stages.signup : null,
        conversionToHosting: stages.conversion > 0 ? stages.hosting / stages.conversion : null,
      },
      creditsGranted,
      creditsReversed,
      topReferrers: top.map(([id, agg]) => ({
        referrerId: id,
        email: users.get(id)?.email ?? null,
        externalId: users.get(id)?.externalId ?? null,
        ...agg,
      })),
    };
  },
});

// ─── Config ───────────────────────────────────────────────────────────
export const config = query({
  args: { callerExternalId: v.optional(v.string()) },
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const row = await ctx.db
      .query("referralConfig")
      .withIndex("by_singleton", (q) => q.eq("singleton", "main"))
      .unique();
    return {
      seeded: !!row,
      conversionReward: row?.conversionReward ?? DEFAULT_CONFIG.conversionReward,
      hostingReward: row?.hostingReward ?? DEFAULT_CONFIG.hostingReward,
      attributionWindowDays: row?.attributionWindowDays ?? DEFAULT_CONFIG.attributionWindowDays,
      dailyRewardCapPerReferrer:
        row?.dailyRewardCapPerReferrer ?? DEFAULT_CONFIG.dailyRewardCapPerReferrer,
      tiers: row?.tiers ?? DEFAULT_CONFIG.tiers,
      planMultipliers: (row?.planMultipliers ?? DEFAULT_CONFIG.planMultipliers) as Record<
        string,
        number
      >,
    };
  },
});

export const updateConfig = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    conversionReward: v.number(),
    hostingReward: v.number(),
    attributionWindowDays: v.number(),
    dailyRewardCapPerReferrer: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    // Founder-gated: these four numbers decide how many credits the platform
    // mints per referral. That is a spend authority, not a display setting.
    await requireFounder(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";

    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");
    for (const [field, value] of [
      ["conversionReward", args.conversionReward],
      ["hostingReward", args.hostingReward],
      ["attributionWindowDays", args.attributionWindowDays],
      ["dailyRewardCapPerReferrer", args.dailyRewardCapPerReferrer],
    ] as const) {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`admin: ${field} must be a non-negative number`);
      }
      if (!Number.isInteger(value)) {
        throw new Error(`admin: ${field} must be a whole number`);
      }
    }
    if (args.attributionWindowDays < 1 || args.attributionWindowDays > 365) {
      throw new Error("admin: attributionWindowDays must be between 1 and 365");
    }
    // The same typo ceiling the per-influencer deal form enforces. A stray
    // zero here is worse, not better, than one on a single deal — it mints
    // at the wrong rate for every referrer at once.
    for (const [field, value] of [
      ["conversionReward", args.conversionReward],
      ["hostingReward", args.hostingReward],
      ["dailyRewardCapPerReferrer", args.dailyRewardCapPerReferrer],
    ] as const) {
      if (value > MAX_REWARD_CREDITS) {
        throw new Error(`admin: ${field} must be ${MAX_REWARD_CREDITS} or fewer credits`);
      }
    }

    const existing = await ctx.db
      .query("referralConfig")
      .withIndex("by_singleton", (q) => q.eq("singleton", "main"))
      .unique();

    const before = existing
      ? {
          conversionReward: existing.conversionReward,
          hostingReward: existing.hostingReward,
          attributionWindowDays: existing.attributionWindowDays,
          dailyRewardCapPerReferrer: existing.dailyRewardCapPerReferrer,
        }
      : null;
    const after = {
      conversionReward: args.conversionReward,
      hostingReward: args.hostingReward,
      attributionWindowDays: args.attributionWindowDays,
      dailyRewardCapPerReferrer: args.dailyRewardCapPerReferrer,
    };

    if (existing) {
      await ctx.db.patch(existing._id, after);
    } else {
      await ctx.db.insert("referralConfig", {
        singleton: "main" as const,
        ...DEFAULT_CONFIG,
        ...after,
      });
    }

    await writeAudit(ctx, {
      actor,
      action: "referrals.config.update",
      targetType: "config",
      targetId: "referralConfig",
      before,
      after,
      reason,
    });
    return { ok: true };
  },
});

// ─── Fraud review queue ───────────────────────────────────────────────
export const fraudQueue = query({
  args: {
    callerExternalId: v.optional(v.string()),
    status: v.optional(
      v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 200, 500);
    const status = args.status ?? "pending";

    const flags = await ctx.db
      .query("fraudFlags")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("desc")
      .take(limit);

    const users = await usersFor(ctx, flags.map((f) => String(f.userId)));

    // Credits at stake per flagged referrer — the number that decides whether
    // a flag is worth a human minute.
    const rows = [];
    for (const f of flags) {
      const rewards = await ctx.db
        .query("referralRewards")
        .withIndex("by_referrer", (q) => q.eq("referrerId", f.userId))
        .take(200);
      const creditsAtStake = rewards.reduce(
        (sum, r) => sum + (r.rewardType === "conversion_reversal" ? 0 : r.creditsGranted),
        0,
      );
      rows.push({
        _id: String(f._id),
        userId: String(f.userId),
        email: users.get(String(f.userId))?.email ?? null,
        externalId: users.get(String(f.userId))?.externalId ?? null,
        reason: f.reason,
        status: f.status,
        details: f.details ?? null,
        flaggedAt: f.flaggedAt,
        reviewedAt: f.reviewedAt ?? null,
        creditsAtStake,
        rewardCount: rewards.length,
      });
    }

    const counts: Record<string, number> = {};
    for (const r of FLAG_REASONS) counts[r] = 0;
    for (const row of rows) counts[row.reason] = (counts[row.reason] ?? 0) + 1;

    return { rows, counts, truncated: flags.length >= limit };
  },
});

export const reviewFlag = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    flagId: v.id("fraudFlags"),
    decision: v.union(v.literal("approved"), v.literal("rejected")),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";

    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const flag = await ctx.db.get(args.flagId);
    if (!flag) throw new Error("admin: fraud flag not found");

    // Idempotent — a flag already reviewed the same way writes no second row.
    if (flag.status === args.decision) {
      return { ok: true, alreadyReviewed: true };
    }

    await ctx.db.patch(flag._id, {
      status: args.decision,
      reviewedAt: Date.now(),
    });

    await writeAudit(ctx, {
      actor,
      action: `referrals.fraud.${args.decision}`,
      targetType: "fraudFlag",
      targetId: String(flag._id),
      before: { status: flag.status, reviewedAt: flag.reviewedAt ?? null },
      after: { status: args.decision, flagReason: flag.reason },
      reason,
    });
    return { ok: true, alreadyReviewed: false };
  },
});

// ─── Reward ledger / payouts ──────────────────────────────────────────
export const rewards = query({
  args: {
    callerExternalId: v.optional(v.string()),
    filter: v.optional(
      v.union(
        v.literal("all"),
        v.literal("vesting"),
        v.literal("due"),
        v.literal("paid"),
        v.literal("reversed"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 200, 500);
    const filter = args.filter ?? "all";
    const now = Date.now();

    const all = await ctx.db.query("referralRewards").order("desc").take(500);

    // A clawback is not an unpaid payout. Classifying it as "due" would put a
    // negative row under the number an operator reads as "about to be paid".
    const classify = (r: (typeof all)[number]) => {
      if (r.rewardType === "conversion_reversal") return "reversed" as const;
      if (r.paidOut) return "paid" as const;
      if (r.deferredUntil && r.deferredUntil > now) return "vesting" as const;
      return "due" as const;
    };

    const totals = { vesting: 0, due: 0, paid: 0, reversed: 0 };
    for (const r of all) {
      const state = classify(r);
      totals[state] += state === "reversed" ? Math.abs(r.creditsGranted) : r.creditsGranted;
    }

    const selected = (filter === "all" ? all : all.filter((r) => classify(r) === filter)).slice(
      0,
      limit,
    );
    const users = await usersFor(ctx, selected.map((r) => String(r.referrerId)));

    return {
      totals,
      truncated: all.length >= 500,
      rows: selected.map((r) => ({
        _id: String(r._id),
        referrerId: String(r.referrerId),
        email: users.get(String(r.referrerId))?.email ?? null,
        externalId: users.get(String(r.referrerId))?.externalId ?? null,
        rewardType: r.rewardType,
        tier: r.tier ?? null,
        creditsGranted: r.creditsGranted,
        planIdAtTime: r.planIdAtTime ?? null,
        grantedAt: r.grantedAt,
        deferredUntil: r.deferredUntil ?? null,
        paidOut: !!r.paidOut,
        state: classify(r),
      })),
    };
  },
});
