/**
 * Admin billing API — payment reconciliation.
 *
 * Two things had no operator view:
 *  - `stripeWebhookEvents` rows stuck in `processing`. The webhook handler
 *    claims an event, dispatches the billing mutation, then marks processed
 *    or releases. If the worker dies in between, the row sits claimed. The
 *    claim self-expires after 5 minutes (STALE_CLAIM_MS in
 *    stripeWebhookEvents.ts), but only if Stripe retries — and Stripe stops
 *    retrying after 3 days. A stuck row is a silently dropped payment event.
 *  - `creditTopups.refundedAt`. A refund arriving outside the webhook path
 *    left granted credits in place with no way to reverse them.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireFounder } from "./auth";
import { writeAudit } from "./audit";
import { takeBackCredits } from "../credits";

/** Mirrors STALE_CLAIM_MS in convex/stripeWebhookEvents.ts. */
const STALE_CLAIM_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

async function emailsByUserId(ctx: any, ids: string[]) {
  const out = new Map<string, string | null>();
  for (const userId of new Set(ids)) {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q: any) => q.eq("externalId", userId))
      .unique();
    out.set(userId, user?.email ?? null);
  }
  return out;
}

// ─── Webhook health ───────────────────────────────────────────────────
export const webhookHealth = query({
  args: {
    callerExternalId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 300, 500);
    const now = Date.now();

    const rows = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_processedAt")
      .order("desc")
      .take(limit);

    const byType: Record<string, number> = {};
    const stuck = [];
    let processing = 0;
    for (const r of rows) {
      byType[r.eventType] = (byType[r.eventType] ?? 0) + 1;
      // A row with no status predates the claim flow and means "processed".
      if ((r.status ?? "processed") !== "processing") continue;
      processing += 1;
      if (now - r.processedAt > STALE_CLAIM_MS) {
        stuck.push({
          _id: String(r._id),
          eventId: r.eventId,
          eventType: r.eventType,
          claimedAt: r.processedAt,
          stuckForMs: now - r.processedAt,
        });
      }
    }

    return {
      total: rows.length,
      processing,
      stuck: stuck.sort((a, b) => b.stuckForMs - a.stuckForMs),
      byType: Object.entries(byType)
        .map(([eventType, count]) => ({ eventType, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
      staleClaimMs: STALE_CLAIM_MS,
      truncated: rows.length >= limit,
    };
  },
});

// Deletes the claim marker so Stripe's next retry reprocesses the event —
// the same effect as the handler's own `release` path.
export const releaseStuckEvent = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    eventDocId: v.id("stripeWebhookEvents"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const row = await ctx.db.get(args.eventDocId);
    if (!row) throw new Error("admin: webhook event not found");

    // Releasing a processed marker would reopen the double-grant race the
    // claim exists to close. Same guard as stripeWebhookEvents.release.
    if ((row.status ?? "processed") === "processed") {
      return { ok: true, released: false, reasonCode: "already-processed" };
    }

    await ctx.db.delete(row._id);
    await writeAudit(ctx, {
      actor,
      action: "billing.webhook.release",
      targetType: "stripeWebhookEvent",
      targetId: row.eventId,
      before: { status: row.status ?? "processed", claimedAt: row.processedAt },
      after: { status: "released", eventType: row.eventType },
      reason,
    });
    return { ok: true, released: true };
  },
});

// ─── Credit top-ups ───────────────────────────────────────────────────
export const topups = query({
  args: {
    callerExternalId: v.optional(v.string()),
    filter: v.optional(v.union(v.literal("all"), v.literal("granted"), v.literal("refunded"))),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 300, 500);
    const filter = args.filter ?? "all";
    const now = Date.now();

    const all = await ctx.db
      .query("creditTopups")
      .withIndex("by_grantedAt")
      .order("desc")
      .take(limit);

    const rows =
      filter === "all"
        ? all
        : all.filter((r) => (filter === "refunded" ? !!r.refundedAt : !r.refundedAt));

    const emails = await emailsByUserId(ctx, rows.map((r) => r.userId));

    const since = now - 30 * DAY_MS;
    const totals = {
      credits30d: all.filter((r) => r.grantedAt >= since && !r.refundedAt)
        .reduce((n, r) => n + r.credits, 0),
      count30d: all.filter((r) => r.grantedAt >= since).length,
      refunded30d: all.filter((r) => (r.refundedAt ?? 0) >= since).length,
      refundedCredits30d: all
        .filter((r) => (r.refundedAt ?? 0) >= since)
        .reduce((n, r) => n + r.credits, 0),
    };

    return {
      totals,
      truncated: all.length >= limit,
      rows: rows.map((r) => ({
        _id: String(r._id),
        userId: r.userId,
        email: emails.get(r.userId) ?? null,
        sessionId: r.sessionId,
        packId: r.packId,
        credits: r.credits,
        grantedAt: r.grantedAt,
        refundedAt: r.refundedAt ?? null,
      })),
    };
  },
});

export const reverseTopup = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    topupId: v.id("creditTopups"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    // Founder-gated: this debits a real balance the customer paid for.
    await requireFounder(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const topup = await ctx.db.get(args.topupId);
    if (!topup) throw new Error("admin: top-up not found");
    if (topup.refundedAt) return { ok: true, changed: false };

    const credits = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", topup.userId))
      .unique();
    if (!credits) throw new Error("admin: user has no credit record");

    // Refuse rather than drive the balance negative. A user who already spent
    // the credits needs a billing decision, not a silent negative balance that
    // blocks every future build with no explanation.
    const balance = Math.max(0, credits.creditsRemaining) + Math.max(0, credits.purchasedCredits ?? 0);
    if (balance < topup.credits) {
      throw new Error(
        `admin: balance ${balance} is below the ${topup.credits} being reversed — ` +
          "the credits have already been spent, so this needs a billing decision, not a debit",
      );
    }

    // A top-up was granted into the purchased pool, so it comes back out of
    // that pool first — the same reversal the refund webhook applies.
    const refundedAt = Date.now();
    await ctx.db.patch(topup._id, { refundedAt });
    const newBalance = await takeBackCredits(ctx, credits, topup.credits);

    await writeAudit(ctx, {
      actor,
      action: "billing.topup.reverse",
      targetType: "creditTopup",
      targetId: String(topup._id),
      before: {
        refundedAt: null,
        credits: topup.credits,
        balance,
        owner: topup.userId,
      },
      after: {
        refundedAt,
        balance: newBalance,
        stripeSessionId: topup.sessionId,
      },
      reason,
    });
    return { ok: true, changed: true, newBalance };
  },
});
