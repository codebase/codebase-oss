/**
 * Lifecycle queries: weekly cohort retention, launch funnel, churn,
 * and LTV/ARPU/CAC/payback. All admin-gated. Bounded aggregations over
 * `users`, `userCredits`, `usageLog`, and `plans`.
 */
import { internalMutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./auth";
import {
  DAY_MS,
  WEEK_MS,
  PERIOD_VALIDATOR,
  type Period,
  periodMs,
  startOfBucket,
} from "./periods";

// ─── Cohort retention ──────────────────────────────────────────────────
// Weekly cohorts × N follow-up weeks. Each cell shows the percentage of
// users from the cohort that had ≥1 usageLog row in that week.
//
// The matrix is upper-triangular: cohort row C only has cells for week
// indices [0..currentWeek-C]. Anything past that is undefined.
export const cohorts = query({
  args: {
    callerExternalId: v.string(),
    weeks: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const cohortCount = Math.min(Math.max(args.weeks ?? 12, 4), 24);
    const now = Date.now();
    const thisWeekStart = startOfBucket(now, "week");
    const earliest = thisWeekStart - (cohortCount - 1) * WEEK_MS;

    const users = await ctx.db.query("users").collect();
    const userCohort = new Map<string, number>();
    const cohortSizes: number[] = Array(cohortCount).fill(0);
    for (const u of users) {
      if (u.createdAt < earliest) continue;
      const idx = Math.floor((startOfBucket(u.createdAt, "week") - earliest) / WEEK_MS);
      if (idx < 0 || idx >= cohortCount) continue;
      userCohort.set(u.externalId, idx);
      cohortSizes[idx]! += 1;
    }

    const usage = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", earliest))
      .collect();

    const active: Set<string>[][] = Array.from({ length: cohortCount }, () =>
      Array.from({ length: cohortCount }, () => new Set<string>()),
    );
    for (const row of usage) {
      const cohortIdx = userCohort.get(row.userId);
      if (cohortIdx === undefined) continue;
      const weekIdx = Math.floor((startOfBucket(row.timestamp, "week") - earliest) / WEEK_MS);
      if (weekIdx < cohortIdx || weekIdx >= cohortCount) continue;
      active[cohortIdx]![weekIdx - cohortIdx]!.add(row.userId);
    }

    const rows = cohortSizes.map((size, cohortIdx) => {
      const cells: number[] = [];
      const maxWeek = cohortCount - cohortIdx;
      for (let w = 0; w < maxWeek; w++) {
        if (size === 0) {
          cells.push(0);
          continue;
        }
        const count = active[cohortIdx]![w]!.size;
        cells.push(count / size);
      }
      return {
        cohortStart: earliest + cohortIdx * WEEK_MS,
        size,
        retention: cells,
      };
    });

    return { generatedAt: now, cohortCount, rows };
  },
});

// Launch acquisition funnel. Homepage visits are consent-gated event counts;
// product stages are unique non-QA users observed in the selected window.
// Follow-up requires two recorded builds in the same session, which separates
// an actual iteration from a user who happened to create two unrelated apps.
export const launchFunnel = query({
  args: {
    callerExternalId: v.string(),
    period: v.optional(PERIOD_VALIDATOR),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const period: Period = args.period ?? "month";
    const generatedAt = Date.now();
    const windowStart = generatedAt - periodMs(period);

    const pageViews = await ctx.db
      .query("marketingAnalyticsEvents")
      .withIndex("by_type_time", (q) =>
        q.eq("eventType", "page_view").gte("createdAt", windowStart),
      )
      .collect();
    const visits = pageViews.filter((event) => {
      const path = event.path.split("?", 1)[0];
      return path === "/";
    }).length;

    const usage = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", windowStart))
      .collect();
    const organicUsage = usage.filter((row) => row.isQaSession !== true);
    const startedUsers = new Set(organicUsage.map((row) => row.userId));
    const previewUsers = new Set(
      organicUsage
        .filter((row) => row.buildOutcome === "success")
        .map((row) => row.userId),
    );

    const sessionBuildCounts = new Map<string, number>();
    for (const row of organicUsage) {
      const key = `${row.userId}:${row.sessionId}`;
      sessionBuildCounts.set(key, (sessionBuildCounts.get(key) ?? 0) + 1);
    }
    const followUpUsers = new Set<string>();
    for (const row of organicUsage) {
      if (!previewUsers.has(row.userId)) continue;
      if ((sessionBuildCounts.get(`${row.userId}:${row.sessionId}`) ?? 0) >= 2) {
        followUpUsers.add(row.userId);
      }
    }

    const credits = await ctx.db.query("userCredits").collect();
    const paidUsers = new Set(
      credits
        .filter(
          (row) =>
            followUpUsers.has(row.userId) &&
            row.planId !== "free" &&
            row.billingStatus !== "paused",
        )
        .map((row) => row.userId),
    );

    const pct = (num: number, denom: number) => (denom > 0 ? num / denom : 0);
    const steps = [
      { key: "visits", label: "Homepage visits", count: visits, unit: "events", conversionFromPrev: 1 },
      { key: "buildStarted", label: "Build started", count: startedUsers.size, unit: "users", conversionFromPrev: pct(startedUsers.size, visits) },
      { key: "preview", label: "Preview succeeded", count: previewUsers.size, unit: "users", conversionFromPrev: pct(previewUsers.size, startedUsers.size) },
      { key: "followUp", label: "Follow-up sent", count: followUpUsers.size, unit: "users", conversionFromPrev: pct(followUpUsers.size, previewUsers.size) },
      { key: "paid", label: "Paid after follow-up", count: paidUsers.size, unit: "users", conversionFromPrev: pct(paidUsers.size, followUpUsers.size) },
    ];

    return {
      period,
      windowStart,
      generatedAt,
      steps,
      visitMeasurement: "consent-gated homepage page views",
      productMeasurement: "unique non-QA users in the selected window",
    };
  },
});

// ─── Churn (D/W/M/Y window) ────────────────────────────────────────────
// Without a subscription-event ledger, churn is approximated from
// `userCredits.billingStatus`:
//   churned (involuntary) = current `paused` rows updated within window
//   pastDue               = current `past_due` rows updated within window
//   newPaid               = `active`, planId !== free, periodStart in window
export const churn = query({
  args: {
    callerExternalId: v.string(),
    period: v.optional(PERIOD_VALIDATOR),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const period: Period = args.period ?? "month";
    const windowStart = Date.now() - periodMs(period);
    const now = Date.now();

    const credits = await ctx.db.query("userCredits").collect();
    const plans = await ctx.db.query("plans").collect();
    const planPrice = new Map(plans.map((p) => [p.planId, p.priceCents] as const));

    let activePaid = 0;
    let mrrCents = 0;
    let pastDue = 0;
    let paused = 0;
    let newPaid = 0;
    let pastDueMrrCents = 0;
    let pausedMrrCents = 0;
    for (const c of credits) {
      if (c.planId === "free") continue;
      const price = planPrice.get(c.planId) ?? 0;
      if (c.billingStatus === "active" || c.billingStatus === undefined) {
        activePaid += 1;
        mrrCents += price;
        if (c.periodStart >= windowStart) newPaid += 1;
      } else if (c.billingStatus === "past_due") {
        pastDue += 1;
        pastDueMrrCents += price;
      } else if (c.billingStatus === "paused") {
        if (c.billingStatusUpdatedAt && c.billingStatusUpdatedAt >= windowStart) {
          paused += 1;
          pausedMrrCents += price;
        }
      }
    }

    const churnDenom = activePaid + paused;
    const churnRate = churnDenom > 0 ? paused / churnDenom : 0;

    return {
      period,
      windowStart,
      generatedAt: now,
      activePaid,
      mrrCents,
      newPaid,
      pastDue,
      pastDueMrrCents,
      pausedInWindow: paused,
      pausedMrrCents,
      churnRate,
      atRiskMrrCents: pastDueMrrCents + pausedMrrCents,
    };
  },
});

// ─── LTV / ARPU / payback ──────────────────────────────────────────────
// MRR  = sum(plan.priceCents) for active non-free userCredits.
// ARPU = MRR / paying users (monthly).
// Gross margin = 1 − (model COGS / retail revenue) over last 90 days.
// Monthly churn = paused-in-30d / (active + paused-in-30d).
// LTV = ARPU * grossMargin / monthlyChurn (Bessemer formula). Falls back to
//       ARPU × 36 when churn is zero so the card never shows ∞.
// CAC: from infraSpend rows where category === "marketing" over the last
//      90 days, divided by paying users acquired in the same window.
// Payback months = CAC / (ARPU * grossMargin).
export const ltv = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const now = Date.now();
    const thirty = now - 30 * DAY_MS;
    const ninety = now - 90 * DAY_MS;

    const credits = await ctx.db.query("userCredits").collect();
    const plans = await ctx.db.query("plans").collect();
    const planPrice = new Map(plans.map((p) => [p.planId, p.priceCents] as const));

    let activePaid = 0;
    let mrrCents = 0;
    let paused30d = 0;
    let newPaid90d = 0;
    for (const c of credits) {
      if (c.planId === "free") continue;
      if (c.billingStatus === "active" || c.billingStatus === undefined) {
        activePaid += 1;
        mrrCents += planPrice.get(c.planId) ?? 0;
        if ((c.periodStart ?? 0) >= ninety) newPaid90d += 1;
      } else if (
        c.billingStatus === "paused" &&
        c.billingStatusUpdatedAt &&
        c.billingStatusUpdatedAt >= thirty
      ) {
        paused30d += 1;
      }
    }
    const arpuCents = activePaid > 0 ? mrrCents / activePaid : 0;
    const monthlyChurn = activePaid + paused30d > 0 ? paused30d / (activePaid + paused30d) : 0;

    const usage90d = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", ninety))
      .collect();
    const wholesale = usage90d.reduce((s, u) => s + (u.costMicrodollars ?? 0), 0);
    const retail = usage90d.reduce((s, u) => s + (u.creditsCharged ?? 0) * 1000, 0);
    const grossMargin = retail > 0 ? Math.max(0, (retail - wholesale) / retail) : 0;

    const arpuMonthlyMicrodollars = arpuCents * 10_000;
    const ltvMicrodollars =
      monthlyChurn > 0
        ? (arpuMonthlyMicrodollars * grossMargin) / monthlyChurn
        : arpuMonthlyMicrodollars * 36;

    const infra = await ctx.db.query("infraSpend").collect();
    const ninetyMonthKey = new Date(ninety).toISOString().slice(0, 7);
    const marketingMicrodollars =
      infra
        .filter((r) => r.category === "marketing" && r.periodMonth >= ninetyMonthKey)
        .reduce((s, r) => s + r.amountCents, 0) * 10_000;
    const cacMicrodollars = newPaid90d > 0 ? marketingMicrodollars / newPaid90d : 0;
    const grossProfitPerCustomerMonthly = arpuMonthlyMicrodollars * grossMargin;
    const paybackMonths =
      grossProfitPerCustomerMonthly > 0
        ? cacMicrodollars / grossProfitPerCustomerMonthly
        : null;

    return {
      generatedAt: now,
      activePaid,
      mrrCents,
      arrCents: mrrCents * 12,
      arpuMonthlyMicrodollars,
      grossMargin,
      monthlyChurn,
      ltvMicrodollars,
      newPaid90d,
      marketingSpend90dMicrodollars: marketingMicrodollars,
      cacMicrodollars,
      paybackMonths,
    };
  },
});

// ─── MRR waterfall (D/W/M/Y window) ────────────────────────────────────
// Buckets MRR delta in the window into:
//   newCents         — periodStart in window, billingStatus=active, paid plan
//   expansionCents   — plan-change audit rows in window where after-plan price > before-plan price
//   contractionCents — plan-change audit rows in window where after-plan price < before-plan price
//   churnCents       — paused-in-window paid plans (lost MRR)
// Net = new + expansion − contraction − churn.
//
// All four are sourced from the existing `userCredits` and `adminAuditLog`
// tables; no new schema. Caller can render this as a stacked bar to show
// the math behind the period's net MRR change.
export const mrrWaterfall = query({
  args: {
    callerExternalId: v.string(),
    period: v.optional(PERIOD_VALIDATOR),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const period: Period = args.period ?? "month";
    const windowStart = Date.now() - periodMs(period);
    const now = Date.now();

    const credits = await ctx.db.query("userCredits").collect();
    const plans = await ctx.db.query("plans").collect();
    const planPrice = new Map(plans.map((p) => [p.planId, p.priceCents] as const));

    let newCents = 0;
    let churnCents = 0;
    for (const c of credits) {
      if (c.planId === "free") continue;
      const price = planPrice.get(c.planId) ?? 0;
      if (
        (c.billingStatus === "active" || c.billingStatus === undefined) &&
        c.periodStart >= windowStart
      ) {
        newCents += price;
      } else if (
        c.billingStatus === "paused" &&
        c.billingStatusUpdatedAt &&
        c.billingStatusUpdatedAt >= windowStart
      ) {
        churnCents += price;
      }
    }

    // Expansion / contraction from plan-change audit rows in window.
    const planChanges = await ctx.db
      .query("adminAuditLog")
      .withIndex("by_at", (q) => q.gte("at", windowStart))
      .collect();
    let expansionCents = 0;
    let contractionCents = 0;
    for (const e of planChanges) {
      if (e.action !== "user.plan.change") continue;
      const before = e.before as { planId?: string } | null | undefined;
      const after = e.after as { planId?: string } | null | undefined;
      if (!before?.planId || !after?.planId) continue;
      const beforePrice = planPrice.get(before.planId) ?? 0;
      const afterPrice = planPrice.get(after.planId) ?? 0;
      const delta = afterPrice - beforePrice;
      if (delta > 0) expansionCents += delta;
      else if (delta < 0) contractionCents += Math.abs(delta);
    }

    const netCents = newCents + expansionCents - contractionCents - churnCents;
    return {
      period,
      windowStart,
      generatedAt: now,
      newCents,
      expansionCents,
      contractionCents,
      churnCents,
      netCents,
    };
  },
});

// ─── Error clusters — repair guidance ──────────────────────────────────
// Groups recent failed projects by previewState.failed.error.reason so the
// operator can prioritise which root cause to fix this week. Each cluster
// reports count, distinct affected users, and one example with hint + log
// tail to drop into a debugging session.
export const errorClusters = query({
  args: {
    callerExternalId: v.string(),
    sinceMs: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const since = args.sinceMs ?? Date.now() - 7 * DAY_MS;
    const limit = Math.min(Math.max(args.limit ?? 10, 1), 50);

    const projects = await ctx.db.query("projects").collect();

    type Cluster = {
      reason: string;
      count: number;
      users: Set<string>;
      example: {
        projectId: string;
        name: string;
        userId: string;
        hint: string;
        buildLogTail: string | null;
        updatedAt: number;
      } | null;
    };
    const byReason = new Map<string, Cluster>();
    for (const p of projects) {
      if (p.updatedAt < since) continue;
      const ps = p.previewState;
      if (ps?.status !== "failed") continue;
      const reason = ps.error.reason;
      const c =
        byReason.get(reason) ??
        ({ reason, count: 0, users: new Set<string>(), example: null } as Cluster);
      c.count += 1;
      c.users.add(p.userId);
      if (!c.example || p.updatedAt > c.example.updatedAt) {
        c.example = {
          projectId: p.projectId,
          name: p.name ?? p.slug ?? p.projectId,
          userId: p.userId,
          hint: ps.error.hint,
          buildLogTail: ps.error.buildLog ?? null,
          updatedAt: p.updatedAt,
        };
      }
      byReason.set(reason, c);
    }

    const rows = [...byReason.values()]
      .map((c) => ({
        reason: c.reason,
        count: c.count,
        affectedUsers: c.users.size,
        example: c.example,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);

    return {
      generatedAt: Date.now(),
      sinceMs: since,
      totalFailures: rows.reduce((s, r) => s + r.count, 0),
      clusters: rows,
    };
  },
});

// ─── Top customers by MRR contribution ────────────────────────────────
// Lists the largest paying accounts so the operator can prioritise account
// management and outreach. Sorted by plan price descending; ties broken by
// most-recent activity. Each row carries last-usage and recent failure
// count so an at-risk top customer surfaces immediately.
export const topCustomers = query({
  args: {
    callerExternalId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const limit = Math.min(Math.max(args.limit ?? 10, 1), 50);
    const fourteen = Date.now() - 14 * DAY_MS;
    const oneDay = Date.now() - DAY_MS;

    const credits = (await ctx.db.query("userCredits").collect()).filter(
      (c) => c.planId !== "free",
    );
    if (credits.length === 0) {
      return { generatedAt: Date.now(), rows: [] };
    }
    const plans = await ctx.db.query("plans").collect();
    const planPrice = new Map(plans.map((p) => [p.planId, p.priceCents] as const));

    const userIds = new Set(credits.map((c) => c.userId));
    const users = await ctx.db.query("users").collect();
    const userByExt = new Map(
      users.filter((u) => userIds.has(u.externalId)).map((u) => [u.externalId, u] as const),
    );

    const recentUsage = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", fourteen))
      .collect();
    const lastUsageByUser = new Map<string, number>();
    for (const r of recentUsage) {
      if (!userIds.has(r.userId)) continue;
      const prev = lastUsageByUser.get(r.userId) ?? 0;
      if (r.timestamp > prev) lastUsageByUser.set(r.userId, r.timestamp);
    }

    const projects = await ctx.db.query("projects").collect();
    const failuresByUser = new Map<string, number>();
    for (const p of projects) {
      if (!userIds.has(p.userId)) continue;
      if (p.updatedAt < oneDay) continue;
      if (p.previewState?.status !== "failed") continue;
      failuresByUser.set(p.userId, (failuresByUser.get(p.userId) ?? 0) + 1);
    }

    const ranked = credits
      .map((c) => {
        const u = userByExt.get(c.userId);
        const priceCents = planPrice.get(c.planId) ?? 0;
        return {
          externalId: c.userId,
          email: u?.email ?? null,
          planId: c.planId,
          mrrCents: priceCents,
          billingStatus: c.billingStatus ?? "active",
          lastUsageAt: lastUsageByUser.get(c.userId) ?? null,
          recentFailures24h: failuresByUser.get(c.userId) ?? 0,
        };
      })
      .sort((a, b) => {
        if (b.mrrCents !== a.mrrCents) return b.mrrCents - a.mrrCents;
        return (b.lastUsageAt ?? 0) - (a.lastUsageAt ?? 0);
      })
      .slice(0, limit);

    return { generatedAt: Date.now(), rows: ranked };
  },
});

// ─── Daily snapshot (cron-driven) ──────────────────────────────────────
// Captures one row per UTC day so the dashboard can render real historical
// trend lines. Idempotent: re-running on the same day overwrites that day's
// row with the latest values, so manual reruns or cron retries are safe.
//
// Internal — invoked by web/convex/crons.ts. No admin role check needed
// because internal callers can't be reached from the public API surface.
export const captureSnapshot = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const date = new Date(now).toISOString().slice(0, 10);
    const DAY = 24 * 60 * 60 * 1000;
    const thirtyDaysAgo = now - 30 * DAY;
    const oneDayAgo = now - DAY;

    const users = await ctx.db.query("users").collect();
    const credits = await ctx.db.query("userCredits").collect();
    const plans = await ctx.db.query("plans").collect();
    const planPrice = new Map(plans.map((p) => [p.planId, p.priceCents] as const));

    let mrrCents = 0;
    let usersPaid = 0;
    let pastDuePaying = 0;
    let pausedPaying = 0;
    for (const c of credits) {
      if (c.planId === "free") continue;
      const price = planPrice.get(c.planId) ?? 0;
      if (c.billingStatus === "active" || c.billingStatus === undefined) {
        usersPaid += 1;
        mrrCents += price;
      } else if (c.billingStatus === "past_due") {
        pastDuePaying += 1;
      } else if (c.billingStatus === "paused") {
        pausedPaying += 1;
      }
    }

    const usage30d = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", thirtyDaysAgo))
      .collect();
    const wholesale = usage30d.reduce((s, u) => s + (u.costMicrodollars ?? 0), 0);
    const retail = usage30d.reduce((s, u) => s + (u.creditsCharged ?? 0) * 1000, 0);
    const marginPctLast30d = retail > 0 ? Math.max(0, (retail - wholesale) / retail) : 0;
    const buildsLast24h = usage30d.filter((u) => u.timestamp >= oneDayAgo).length;
    const usersActive30d = users.filter((u) => u.updatedAt > thirtyDaysAgo).length;

    const existing = await ctx.db
      .query("metricsSnapshots")
      .withIndex("by_date", (q) => q.eq("date", date))
      .unique();
    const row = {
      date,
      capturedAt: now,
      mrrCents,
      arrCents: mrrCents * 12,
      usersTotal: users.length,
      usersPaid,
      usersActive30d,
      buildsLast24h,
      marginPctLast30d,
      pastDuePaying,
      pausedPaying,
    };
    if (existing) {
      await ctx.db.patch(existing._id, row);
      return { date, updated: true };
    }
    await ctx.db.insert("metricsSnapshots", row);
    return { date, updated: false };
  },
});

// ─── Snapshot history (admin-read) ─────────────────────────────────────
// Returns the last N daily snapshots, oldest-first, so a chart can plot
// them directly. Defaults to 90 days.
export const snapshotHistory = query({
  args: {
    callerExternalId: v.string(),
    days: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const days = Math.min(Math.max(args.days ?? 90, 7), 365);
    const rows = await ctx.db
      .query("metricsSnapshots")
      .withIndex("by_date")
      .order("desc")
      .take(days);
    return {
      generatedAt: Date.now(),
      rows: rows.slice().reverse().map((r) => ({
        date: r.date,
        capturedAt: r.capturedAt,
        mrrCents: r.mrrCents,
        arrCents: r.arrCents,
        usersTotal: r.usersTotal,
        usersPaid: r.usersPaid,
        usersActive30d: r.usersActive30d,
        buildsLast24h: r.buildsLast24h,
        marginPctLast30d: r.marginPctLast30d,
        pastDuePaying: r.pastDuePaying,
        pausedPaying: r.pausedPaying,
      })),
    };
  },
});
