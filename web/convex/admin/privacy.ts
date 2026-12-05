/**
 * Admin privacy API — the data-subject request (DSAR) queue.
 *
 * `accountSettings.requestAccountDeletion` writes rows here with
 * `status: "pending_review"` and nobody could read them. GDPR Art. 12(3)
 * gives one month to respond, so an unread queue is a statutory clock
 * running against us.
 *
 * PII posture: `privacyRequests.snapshot` holds the user's *exported personal
 * data*. Returning it here would turn a compliance tool into a PII browser,
 * so every query in this file strips it and reports presence + size only.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireAdminActor, requireFounderActor } from "./auth";
import { writeAudit } from "./audit";

const DAY_MS = 24 * 60 * 60 * 1000;
/** GDPR Art. 12(3) response deadline. */
export const SLA_DAYS = 30;

type Row = {
  _id: string;
  requestType: "export" | "delete_account";
  status: "pending_review" | "completed";
  requestedAt: number;
  completedAt: number | null;
  confirmation: string | null;
  reason: string | null;
  retentionNotice: string;
  hasSnapshot: boolean;
  snapshotBytes: number;
  externalId: string;
  email: string | null;
  ageDays: number;
  slaBreached: boolean;
};

/** Size of the stored snapshot without ever returning its contents. */
function snapshotBytes(snapshot: unknown): number {
  if (snapshot === undefined || snapshot === null) return 0;
  try {
    return JSON.stringify(snapshot).length;
  } catch {
    return 0;
  }
}

function ageDays(from: number, to: number): number {
  return Math.max(0, Math.floor((to - from) / DAY_MS));
}

// ─── Queue: open requests first, then recently completed ──────────────
export const queue = query({
  args: {
    // Ignored — identity comes from the verified token (see admin/auth.ts).
    callerExternalId: v.optional(v.string()),
    status: v.optional(v.union(v.literal("pending_review"), v.literal("completed"))),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ rows: Row[]; truncated: boolean }> => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 200, 500);
    const now = Date.now();

    const raw = args.status
      ? await ctx.db
          .query("privacyRequests")
          .withIndex("by_status", (q) => q.eq("status", args.status!))
          .order("desc")
          .take(limit)
      : [
          ...(await ctx.db
            .query("privacyRequests")
            .withIndex("by_status", (q) => q.eq("status", "pending_review"))
            .order("desc")
            .take(limit)),
          ...(await ctx.db
            .query("privacyRequests")
            .withIndex("by_status", (q) => q.eq("status", "completed"))
            .order("desc")
            .take(limit)),
        ].slice(0, limit);

    // Batch the user join — one indexed pass per distinct id, never per row.
    const emails = new Map<string, string | null>();
    for (const externalId of new Set(raw.map((r) => r.externalId))) {
      const user = await ctx.db
        .query("users")
        .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
        .unique();
      emails.set(externalId, user?.email ?? null);
    }

    const rows: Row[] = raw.map((r) => {
      const age = ageDays(r.requestedAt, r.completedAt ?? now);
      return {
        _id: String(r._id),
        requestType: r.requestType,
        status: r.status,
        requestedAt: r.requestedAt,
        completedAt: r.completedAt ?? null,
        confirmation: r.confirmation ?? null,
        reason: r.reason ?? null,
        retentionNotice: r.retentionNotice,
        hasSnapshot: r.snapshot !== undefined && r.snapshot !== null,
        snapshotBytes: snapshotBytes(r.snapshot),
        externalId: r.externalId,
        email: emails.get(r.externalId) ?? null,
        ageDays: age,
        slaBreached: r.status === "pending_review" && age > SLA_DAYS,
      };
    });

    // Open requests first, oldest first within that group — the queue reads
    // top-down in the order an operator should actually work it.
    rows.sort((a, b) => {
      if (a.status !== b.status) return a.status === "pending_review" ? -1 : 1;
      return a.status === "pending_review"
        ? a.requestedAt - b.requestedAt
        : b.requestedAt - a.requestedAt;
    });

    return { rows, truncated: raw.length >= limit };
  },
});

// ─── Stats strip ──────────────────────────────────────────────────────
export const stats = query({
  args: { callerExternalId: v.optional(v.string()) },
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();

    const open = await ctx.db
      .query("privacyRequests")
      .withIndex("by_status", (q) => q.eq("status", "pending_review"))
      .take(500);
    const completed = await ctx.db
      .query("privacyRequests")
      .withIndex("by_status", (q) => q.eq("status", "completed"))
      .order("desc")
      .take(500);

    let oldestOpenDays = 0;
    let breaching = 0;
    let openDeletions = 0;
    for (const r of open) {
      const age = ageDays(r.requestedAt, now);
      if (age > oldestOpenDays) oldestOpenDays = age;
      if (age > SLA_DAYS) breaching += 1;
      if (r.requestType === "delete_account") openDeletions += 1;
    }

    const since = now - 30 * DAY_MS;
    const completed30d = completed.filter((r) => (r.completedAt ?? 0) >= since);
    const turnarounds = completed30d
      .map((r) => ageDays(r.requestedAt, r.completedAt ?? now))
      .sort((a, b) => a - b);
    const medianTurnaroundDays =
      turnarounds.length > 0 ? turnarounds[Math.floor(turnarounds.length / 2)]! : null;

    return {
      open: open.length,
      openDeletions,
      openExports: open.length - openDeletions,
      breaching,
      oldestOpenDays,
      completed30d: completed30d.length,
      medianTurnaroundDays,
      slaDays: SLA_DAYS,
    };
  },
});

// ─── Resolve a request ────────────────────────────────────────────────
// `delete_account` is founder-gated: marking it complete asserts the user's
// data is gone, which is irreversible and legally load-bearing.
export const resolve = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    requestId: v.id("privacyRequests"),
    confirmation: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request) throw new Error("admin: privacy request not found");

    // Account deletion is irreversible, so it takes a founder; everything
    // else any operator can close. Either way the audit row names the
    // operator who resolved it, not the user who asked.
    const { externalId: actor } =
      request.requestType === "delete_account"
        ? await requireFounderActor(ctx)
        : await requireAdminActor(ctx);

    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");
    const confirmation = args.confirmation.trim();
    if (!confirmation) throw new Error("admin: confirmation required");

    // Idempotent — re-resolving returns current state without a second audit row.
    if (request.status === "completed") {
      return { ok: true, alreadyCompleted: true };
    }

    const completedAt = Date.now();
    await ctx.db.patch(request._id, {
      status: "completed" as const,
      completedAt,
      confirmation,
      reason,
    });

    await writeAudit(ctx, {
      actor,
      action: `privacy.request.resolve.${request.requestType}`,
      targetType: "privacyRequest",
      targetId: String(request._id),
      before: { status: request.status, completedAt: request.completedAt ?? null },
      after: { status: "completed", completedAt, confirmation },
      reason,
    });

    return {
      ok: true,
      alreadyCompleted: false,
      turnaroundDays: ageDays(request.requestedAt, completedAt),
    };
  },
});
