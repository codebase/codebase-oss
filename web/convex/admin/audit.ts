/**
 * Admin audit helpers.
 *
 * Every admin mutation must call `writeAudit` so we have an append-only
 * record of operator actions. Records include a before/after snapshot so
 * accidental or malicious changes are traceable and reversible.
 */
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./auth";

export async function writeAudit(
  ctx: MutationCtx,
  opts: {
    actor: string;
    action: string;
    targetType: string;
    targetId: string;
    before?: unknown;
    after?: unknown;
    reason: string;
  },
): Promise<Id<"adminAuditLog">> {
  // Denormalize actor email for fast filtering in the log view.
  let actorEmail: string | undefined;
  if (opts.actor) {
    const u = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", opts.actor))
      .unique();
    actorEmail = u?.email;
  }
  const auditLogId = await ctx.db.insert("adminAuditLog", {
    actor: opts.actor,
    actorEmail,
    action: opts.action,
    targetType: opts.targetType,
    targetId: opts.targetId,
    before: opts.before,
    after: opts.after,
    reason: opts.reason,
    at: Date.now(),
  });
  return auditLogId;
}

// ─── Summary stats for the Audit page header strip ──────────────────
export const summary = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const since24h = Date.now() - 24 * 60 * 60 * 1000;
    // Recent entries — ordered desc, trimmed client-side to 24h.
    const recent = await ctx.db
      .query("adminAuditLog")
      .withIndex("by_at")
      .order("desc")
      .take(500);
    const last24h = recent.filter((e) => e.at >= since24h);
    const actorsLast24h = new Set(last24h.map((e) => e.actor)).size;
    const actionsLast24h = new Set(last24h.map((e) => e.action)).size;

    // Top 5 action types in the last 24h.
    const actionTally: Record<string, number> = {};
    for (const e of last24h) {
      actionTally[e.action] = (actionTally[e.action] ?? 0) + 1;
    }
    const topActions = Object.entries(actionTally)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([action, count]) => ({ action, count }));

    return {
      entriesLast24h: last24h.length,
      actorsLast24h,
      actionsLast24h,
      topActions,
    };
  },
});

// ─── List audit entries (admin-read) ────────────────────────────────
export const list = query({
  args: {
    callerExternalId: v.string(),
    limit: v.optional(v.number()),
    actor: v.optional(v.string()),
    targetType: v.optional(v.string()),
    targetId: v.optional(v.string()),
    /** Prefix match on `action`, e.g. "privacy." or "moderation.site.". */
    actionPrefix: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const limit = Math.min(args.limit ?? 100, 500);

    // A narrowing filter has to read deeper than the page it returns, or a
    // filtered view shows fewer rows than exist and reads as "nothing here".
    const narrowing = !!args.actionPrefix || (!!args.targetType && !args.targetId);
    const scan = narrowing ? Math.min(limit * 10, 2000) : limit;

    let entries;
    if (args.actor) {
      entries = await ctx.db
        .query("adminAuditLog")
        .withIndex("by_actor", (q) => q.eq("actor", args.actor!))
        .order("desc")
        .take(scan);
    } else if (args.targetType && args.targetId) {
      entries = await ctx.db
        .query("adminAuditLog")
        .withIndex("by_target", (q) =>
          q.eq("targetType", args.targetType!).eq("targetId", args.targetId!),
        )
        .order("desc")
        .take(scan);
    } else {
      entries = await ctx.db
        .query("adminAuditLog")
        .withIndex("by_at")
        .order("desc")
        .take(scan);
    }

    // targetType alone previously did nothing — it only applied paired with a
    // targetId, so the fourteen targetTypes the operator surfaces write could
    // not be browsed at all. An audit trail nobody can query is evidence in
    // name only.
    if (args.targetType && !args.targetId) {
      entries = entries.filter((e) => e.targetType === args.targetType);
    }
    if (args.actionPrefix) {
      entries = entries.filter((e) => e.action.startsWith(args.actionPrefix!));
    }

    return entries.slice(0, limit);
  },
});

/**
 * Distinct target types present in the recent log, with counts — the filter
 * menu builds itself from what has actually been written rather than from a
 * hardcoded list that drifts as surfaces are added.
 */
export const targetTypes = query({
  args: { callerExternalId: v.optional(v.string()) },
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const entries = await ctx.db
      .query("adminAuditLog")
      .withIndex("by_at")
      .order("desc")
      .take(2000);

    const counts = new Map<string, number>();
    for (const e of entries) {
      counts.set(e.targetType, (counts.get(e.targetType) ?? 0) + 1);
    }
    return {
      scanned: entries.length,
      truncated: entries.length >= 2000,
      types: [...counts.entries()]
        .map(([targetType, count]) => ({ targetType, count }))
        .sort((a, b) => b.count - a.count),
    };
  },
});
