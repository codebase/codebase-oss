/**
 * Admin abuse API — the human review queue for flags the platform raises
 * automatically (margin-bleed, cooldown-bust, rapid-create) plus manual
 * operator flags. `sweep` is invoked periodically to refresh the queue.
 *
 * Every state change (acknowledge / action / dismiss) is audit-logged so
 * we always know who cleared what and why.
 */
import { mutation, query, internalMutation } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireAdminActor } from "./auth";
import { writeAudit } from "./audit";

const VALID_STATUS = new Set(["open", "acknowledged", "actioned", "dismissed"]);

// ─── Summary tallies (powers the top strip of the queue page) ───────
export const summary = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const counts = { open: 0, acknowledged: 0, actioned: 0, dismissed: 0 };
    const bySeverity: Record<string, number> = { info: 0, warn: 0, critical: 0 };
    const bySource: Record<string, number> = {};
    for (const status of Object.keys(counts) as Array<keyof typeof counts>) {
      const rows = await ctx.db
        .query("abuseFlags")
        .withIndex("by_status_createdAt", (q) => q.eq("status", status))
        .take(1000);
      counts[status] = rows.length;
      if (status === "open") {
        // Only break down open flags — the "review queue health" signal.
        for (const f of rows) {
          bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
          bySource[f.source] = (bySource[f.source] ?? 0) + 1;
        }
      }
    }
    const lastSweep = await ctx.db
      .query("adminAuditLog")
      .withIndex("by_target", (q) =>
        q.eq("targetType", "config").eq("targetId", "abuse-sweep"),
      )
      .order("desc")
      .first();
    return {
      counts,
      bySeverity,
      bySource,
      lastSweepAt: lastSweep?.at ?? null,
      lastSweepActor: lastSweep?.actorEmail ?? lastSweep?.actor ?? null,
    };
  },
});

// ─── List flags, filtered ────────────────────────────────────────────
export const list = query({
  args: {
    callerExternalId: v.string(),
    status: v.optional(v.string()),
    source: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const limit = Math.min(args.limit ?? 100, 500);

    let rows;
    if (args.status && VALID_STATUS.has(args.status)) {
      rows = await ctx.db
        .query("abuseFlags")
        .withIndex("by_status_createdAt", (q) => q.eq("status", args.status!))
        .order("desc")
        .take(limit);
    } else if (args.source) {
      rows = await ctx.db
        .query("abuseFlags")
        .withIndex("by_source_createdAt", (q) => q.eq("source", args.source!))
        .order("desc")
        .take(limit);
    } else {
      rows = await ctx.db.query("abuseFlags").order("desc").take(limit);
    }
    return rows;
  },
});

// ─── Detail: a single flag plus the user's current credits snapshot ──
export const detail = query({
  args: {
    callerExternalId: v.string(),
    flagId: v.id("abuseFlags"),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const flag = await ctx.db.get(args.flagId);
    if (!flag) return null;
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", flag.userId))
      .unique();
    const credits = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", flag.userId))
      .unique();
    return {
      flag,
      user: user
        ? { _id: user._id, email: user.email ?? null, externalId: user.externalId }
        : null,
      credits: credits
        ? {
            planId: credits.planId,
            creditsRemaining: credits.creditsRemaining,
          }
        : null,
    };
  },
});

// ─── Resolve (acknowledge / action / dismiss) ────────────────────────
export const resolve = mutation({
  args: {
    callerExternalId: v.string(),
    flagId: v.id("abuseFlags"),
    status: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { role: caller, externalId: actor } = await requireAdminActor(ctx);
    if (!VALID_STATUS.has(args.status)) {
      throw new Error(`admin: invalid status ${args.status}`);
    }
    const flag = await ctx.db.get(args.flagId);
    if (!flag) throw new Error("admin: flag not found");
    const before = { status: flag.status, reviewNote: flag.reviewNote ?? null };
    await ctx.db.patch(flag._id, {
      status: args.status,
      reviewedAt: Date.now(),
      reviewedBy: actor,
      reviewNote: args.note,
    });
    await writeAudit(ctx, {
      actor,
      action: "abuse.flag.resolve",
      targetType: "abuseFlag",
      targetId: String(flag._id),
      before,
      after: { status: args.status, reviewNote: args.note ?? null, resolvedBy: caller },
      reason: args.note ?? args.status,
    });
    return { ok: true };
  },
});

// ─── Manual flag (operator creates a flag against a user) ────────────
export const manualFlag = mutation({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    severity: v.string(),
    summary: v.string(),
    evidence: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!["info", "warn", "critical"].includes(args.severity)) {
      throw new Error("admin: severity must be info|warn|critical");
    }
    if (!args.summary.trim()) throw new Error("admin: summary required");
    const id = await ctx.db.insert("abuseFlags", {
      userId: args.externalId,
      source: "manual",
      severity: args.severity,
      summary: args.summary,
      evidence: args.evidence,
      status: "open",
      createdAt: Date.now(),
    });
    await writeAudit(ctx, {
      actor,
      action: "abuse.flag.manual",
      targetType: "user",
      targetId: args.externalId,
      before: null,
      after: { severity: args.severity, summary: args.summary },
      reason: args.summary,
    });
    return { ok: true, flagId: id };
  },
});

// ─── Sweep: generate auto-flags from recent usage ────────────────────
// Internal so the cron can call it without auth; also callable from the
// admin UI (via the public `runSweep` wrapper below) for on-demand refresh.
export const sweepInternal = internalMutation({
  args: {
    windowMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const window = args.windowMs ?? 24 * 60 * 60 * 1000;
    const since = Date.now() - window;

    // Pull all usage rows since `since` (bounded — older rows ignored).
    const recent = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gt("timestamp", since))
      .take(5000);

    // ─── Rule 1: margin-bleed ────────────────────────────────────────
    // Per-user COGS sum vs plan.priceCents. If wholesale this period
    // already exceeds the subscription price, flag. Conservative — only
    // flags accounts that have cost us more than we billed in 24h.
    const cogsByUser = new Map<string, number>();
    for (const row of recent) {
      cogsByUser.set(row.userId, (cogsByUser.get(row.userId) ?? 0) + row.costMicrodollars);
    }

    let inserted = 0;
    for (const [userId, microdollars] of cogsByUser.entries()) {
      const credits = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .unique();
      if (!credits) continue;
      const plan = await ctx.db
        .query("plans")
        .withIndex("by_planId", (q) => q.eq("planId", credits.planId))
        .unique();
      if (!plan) continue;
      // cents to microdollars: priceCents * 10_000
      const planMicrodollars = plan.priceCents * 10_000;
      if (planMicrodollars > 0 && microdollars > planMicrodollars) {
        const existing = await ctx.db
          .query("abuseFlags")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .filter((q) => q.eq(q.field("source"), "margin-bleed"))
          .filter((q) => q.eq(q.field("status"), "open"))
          .first();
        if (existing) continue;
        await ctx.db.insert("abuseFlags", {
          userId,
          source: "margin-bleed",
          severity: microdollars > planMicrodollars * 2 ? "critical" : "warn",
          summary: `COGS $${(microdollars / 1_000_000).toFixed(2)} vs plan $${(plan.priceCents / 100).toFixed(2)} (${plan.name}) in ${Math.round(window / 3_600_000)}h`,
          evidence: { cogsMicrodollars: microdollars, planPriceCents: plan.priceCents, windowMs: window },
          status: "open",
          createdAt: Date.now(),
        });
        inserted++;
      }
    }

    // ─── Rule 2: cooldown-bust ──────────────────────────────────────
    // Two builds within 10 seconds of each other. Heuristic for the
    // scripted abuser pattern. Bucketed per user.
    const byUserTimes = new Map<string, number[]>();
    for (const row of recent) {
      const arr = byUserTimes.get(row.userId) ?? [];
      arr.push(row.timestamp);
      byUserTimes.set(row.userId, arr);
    }
    for (const [userId, times] of byUserTimes.entries()) {
      const sorted = times.sort((a, b) => a - b);
      let bursts = 0;
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i]! - sorted[i - 1]! < 10_000) bursts++;
      }
      if (bursts < 3) continue;
      const existing = await ctx.db
        .query("abuseFlags")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .filter((q) => q.eq(q.field("source"), "cooldown-bust"))
        .filter((q) => q.eq(q.field("status"), "open"))
        .first();
      if (existing) continue;
      await ctx.db.insert("abuseFlags", {
        userId,
        source: "cooldown-bust",
        severity: bursts > 20 ? "critical" : "warn",
        summary: `${bursts} build bursts < 10s apart in ${Math.round(window / 3_600_000)}h`,
        evidence: { bursts, windowMs: window },
        status: "open",
        createdAt: Date.now(),
      });
      inserted++;
    }

    return { inserted };
  },
});

// ─── Public wrapper so the admin UI can trigger a sweep on demand ────
export const runSweep = mutation({
  args: {
    callerExternalId: v.string(),
    windowMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    // Inline sweep logic — re-implemented rather than cross-calling the
    // internalMutation because Convex disallows mutation → mutation.
    const window = args.windowMs ?? 24 * 60 * 60 * 1000;
    const since = Date.now() - window;
    const recent = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gt("timestamp", since))
      .take(5000);

    const cogsByUser = new Map<string, number>();
    for (const row of recent) {
      cogsByUser.set(row.userId, (cogsByUser.get(row.userId) ?? 0) + row.costMicrodollars);
    }
    let inserted = 0;
    for (const [userId, microdollars] of cogsByUser.entries()) {
      const credits = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .unique();
      if (!credits) continue;
      const plan = await ctx.db
        .query("plans")
        .withIndex("by_planId", (q) => q.eq("planId", credits.planId))
        .unique();
      if (!plan) continue;
      const planMicrodollars = plan.priceCents * 10_000;
      if (planMicrodollars > 0 && microdollars > planMicrodollars) {
        const existing = await ctx.db
          .query("abuseFlags")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .filter((q) => q.eq(q.field("source"), "margin-bleed"))
          .filter((q) => q.eq(q.field("status"), "open"))
          .first();
        if (existing) continue;
        await ctx.db.insert("abuseFlags", {
          userId,
          source: "margin-bleed",
          severity: microdollars > planMicrodollars * 2 ? "critical" : "warn",
          summary: `COGS $${(microdollars / 1_000_000).toFixed(2)} vs plan $${(plan.priceCents / 100).toFixed(2)} (${plan.name}) in ${Math.round(window / 3_600_000)}h`,
          evidence: {
            cogsMicrodollars: microdollars,
            planPriceCents: plan.priceCents,
            windowMs: window,
          },
          status: "open",
          createdAt: Date.now(),
        });
        inserted++;
      }
    }

    await writeAudit(ctx, {
      actor,
      action: "abuse.sweep.run",
      targetType: "config",
      targetId: "abuse-sweep",
      before: null,
      after: { inserted, windowMs: window },
      reason: "manual sweep",
    });
    return { ok: true, inserted };
  },
});
