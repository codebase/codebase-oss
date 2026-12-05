/**
 * Admin home metrics — top-line KPIs shown on /admin dashboard.
 * Cheap to compute (small aggregations on existing tables).
 */
import { query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./auth";

export const overview = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);

    const DAY_MS = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const thirtyDaysAgo = now - 30 * DAY_MS;

    // User counts
    const allUsers = await ctx.db.query("users").collect();
    const totalUsers = allUsers.length;
    const activeUsers30d = allUsers.filter((u) => u.updatedAt > thirtyDaysAgo).length;

    // Credit / plan counts
    const credits = await ctx.db.query("userCredits").collect();
    const paidUsers = credits.filter((c) => c.planId !== "free").length;
    const planCounts: Record<string, number> = { free: 0, starter: 0, builder: 0, pro: 0 };
    for (const c of credits) planCounts[c.planId] = (planCounts[c.planId] ?? 0) + 1;

    // Usage log rollup (last 30d)
    const usage30d = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", thirtyDaysAgo))
      .collect();

    const wholesaleMicrodollars = usage30d.reduce(
      (s, u) => s + (u.costMicrodollars ?? 0),
      0,
    );
    const creditsCharged = usage30d.reduce((s, u) => s + (u.creditsCharged ?? 0), 0);
    // 1 credit = $0.001 retail (today); $1000 per M-credits.
    const retailMicrodollars = creditsCharged * 1000;
    const marginMicrodollars = retailMicrodollars - wholesaleMicrodollars;
    const marginPct =
      retailMicrodollars > 0 ? marginMicrodollars / retailMicrodollars : 0;

    // Model count that has retail configured vs missing
    const allWholesale = await ctx.db.query("modelPricing").collect();
    const allRetail = await ctx.db.query("modelRetailPricing").collect();
    const retailSet = new Set(allRetail.map((r) => r.modelId));
    const missingRetail = allWholesale.filter((w) => !retailSet.has(w.modelId)).length;

    return {
      usersTotal: totalUsers,
      usersActive30d: activeUsers30d,
      usersPaid: paidUsers,
      planCounts,
      last30d: {
        buildsCount: usage30d.length,
        wholesaleMicrodollars,
        retailMicrodollars,
        marginMicrodollars,
        marginPct,
      },
      modelsTotal: allWholesale.length,
      modelsWithRetail: allRetail.length,
      modelsMissingRetail: missingRetail,
      generatedAt: now,
    };
  },
});

// ─── Daily margin sparkline (last 30 days) ──────────────────────────
// Returns 30 points: one per UTC day, with wholesale, retail, margin
// microdollars and build count. Drives the trend card on AdminHome so
// the operator sees margin deterioration a week out instead of on the
// month-end number.
export const dailyMargin = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);

    const DAY_MS = 24 * 60 * 60 * 1000;
    const now = Date.now();
    // Bucket to UTC-day start so every tick aligns with midnight UTC.
    const todayStart = Math.floor(now / DAY_MS) * DAY_MS;
    const windowStart = todayStart - 29 * DAY_MS;

    const usage = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", windowStart))
      .collect();

    type Bucket = {
      dayStart: number;
      builds: number;
      wholesaleMicrodollars: number;
      retailMicrodollars: number;
    };
    const buckets: Bucket[] = Array.from({ length: 30 }, (_, i) => ({
      dayStart: windowStart + i * DAY_MS,
      builds: 0,
      wholesaleMicrodollars: 0,
      retailMicrodollars: 0,
    }));

    for (const row of usage) {
      const idx = Math.floor((row.timestamp - windowStart) / DAY_MS);
      if (idx < 0 || idx >= 30) continue;
      const b = buckets[idx]!;
      b.builds += 1;
      b.wholesaleMicrodollars += row.costMicrodollars ?? 0;
      b.retailMicrodollars += (row.creditsCharged ?? 0) * 1000;
    }

    return buckets.map((b) => {
      const margin = b.retailMicrodollars - b.wholesaleMicrodollars;
      const marginPct = b.retailMicrodollars > 0 ? margin / b.retailMicrodollars : 0;
      return {
        dayStart: b.dayStart,
        builds: b.builds,
        wholesaleMicrodollars: b.wholesaleMicrodollars,
        retailMicrodollars: b.retailMicrodollars,
        marginMicrodollars: margin,
        marginPct,
      };
    });
  },
});

// ─── Alert feed for AdminHome ───────────────────────────────────────
// Aggregates the signals an operator should act on today: open abuse
// flags and tripped circuit breakers. Intentionally compact — the home
// card renders badges, not a full table.
export const alerts = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);

    const openFlags = await ctx.db
      .query("abuseFlags")
      .withIndex("by_status_createdAt", (q) => q.eq("status", "open"))
      .order("desc")
      .take(200);

    const leversRow = await ctx.db
      .query("platformLevers")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    const breakers = (leversRow?.circuitBreakerByModel ?? {}) as Record<
      string,
      { state?: string; reason?: string } | undefined
    >;
    const openBreakers = Object.entries(breakers)
      .filter(([, b]) => b?.state === "open")
      .map(([modelId, b]) => ({ modelId, reason: b?.reason ?? "paused" }));

    // critical > warn > info. Sort keeps the three highest-severity flags
    // at the top so the home card highlights what to fix first.
    const severityRank: Record<string, number> = { critical: 3, warn: 2, info: 1 };
    const sortedFlags = openFlags
      .slice()
      .sort((a, b) => (severityRank[b.severity] ?? 0) - (severityRank[a.severity] ?? 0));

    return {
      openAbuseFlags: openFlags.length,
      topAbuseFlags: sortedFlags.slice(0, 3).map((f) => ({
        _id: f._id,
        userId: f.userId,
        source: f.source,
        severity: f.severity,
        summary: f.summary,
        createdAt: f.createdAt,
      })),
      openBreakers,
    };
  },
});
