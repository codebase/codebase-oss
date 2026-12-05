import { internalMutation } from "./_generated/server";
import { v } from "convex/values";

/**
 * Stripe webhook idempotency (F09 / code-ydhr).
 *
 * Dedup is claim-first and atomic: `claim` checks for an existing row and
 * inserts the marker inside ONE Convex mutation (a serializable
 * transaction), so two concurrent retries of the same event.id can never
 * both observe "not yet processed". The webhook handler claims before
 * dispatching any billing mutation, then either `markProcessed` (success)
 * or `release` (failure — deletes the row so Stripe's retry reprocesses).
 *
 * A claim stuck in `processing` (worker died between claim and release)
 * becomes claimable again after STALE_CLAIM_MS, keeping at-least-once
 * delivery without reopening the double-grant race in normal operation.
 */

const STALE_CLAIM_MS = 5 * 60 * 1000;

export const claim = internalMutation({
  args: {
    eventId: v.string(),
    eventType: v.string(),
  },
  handler: async (ctx, { eventId, eventType }) => {
    const existing = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
      .first();

    if (existing) {
      // Rows without a status predate the claim flow and mean "processed".
      const status = existing.status ?? "processed";
      const stale =
        status === "processing" &&
        Date.now() - existing.processedAt > STALE_CLAIM_MS;
      if (!stale) {
        return { claimed: false, status };
      }
      await ctx.db.patch(existing._id, { processedAt: Date.now() });
      return { claimed: true, takeover: true };
    }

    await ctx.db.insert("stripeWebhookEvents", {
      eventId,
      eventType,
      processedAt: Date.now(),
      status: "processing",
    });
    return { claimed: true };
  },
});

export const markProcessed = internalMutation({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const row = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
      .first();
    if (!row) return { marked: false };
    await ctx.db.patch(row._id, { status: "processed", processedAt: Date.now() });
    return { marked: true };
  },
});

export const release = internalMutation({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const row = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
      .first();
    // Never release a processed marker — only an in-flight claim.
    if (!row || (row.status ?? "processed") === "processed") {
      return { released: false };
    }
    await ctx.db.delete(row._id);
    return { released: true };
  },
});

/**
 * Retention: delete rows older than 30 days. Stripe retries for at most
 * 3 days; 30 days gives us comfortable headroom for diagnostics. Scheduled
 * hourly in convex/crons.ts; range-reads by_processedAt in batches rather than
 * collecting the whole table.
 */
export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const stale = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_processedAt", (q) => q.lt("processedAt", cutoff))
      .take(2000);
    for (const row of stale) await ctx.db.delete(row._id);
    return { deleted: stale.length };
  },
});
