import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { internal } from "../_generated/api";

describe("stripeWebhookEvents claim-first idempotency (code-ydhr)", () => {
  it("claims a fresh event and rejects a second claim", async () => {
    const t = convexTest({ schema } as any);
    const first = await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_1",
      eventType: "invoice.payment_succeeded",
    });
    expect(first.claimed).toBe(true);

    const second = await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_1",
      eventType: "invoice.payment_succeeded",
    });
    expect(second.claimed).toBe(false);
    expect(second.status).toBe("processing");
  });

  it("concurrent claims of the same event admit exactly one winner", async () => {
    const t = convexTest({ schema } as any);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        t.mutation(internal.stripeWebhookEvents.claim, {
          eventId: "evt_race",
          eventType: "invoice.payment_succeeded",
        }),
      ),
    );
    const winners = results.filter((r) => r.claimed);
    expect(winners).toHaveLength(1);
  });

  it("markProcessed makes the event permanently a duplicate", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_2",
      eventType: "checkout.session.completed",
    });
    const marked = await t.mutation(internal.stripeWebhookEvents.markProcessed, {
      eventId: "evt_2",
    });
    expect(marked.marked).toBe(true);

    const retry = await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_2",
      eventType: "checkout.session.completed",
    });
    expect(retry.claimed).toBe(false);
    expect(retry.status).toBe("processed");
  });

  it("release makes a failed event claimable again", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_3",
      eventType: "invoice.payment_failed",
    });
    const released = await t.mutation(internal.stripeWebhookEvents.release, {
      eventId: "evt_3",
    });
    expect(released.released).toBe(true);

    const retry = await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_3",
      eventType: "invoice.payment_failed",
    });
    expect(retry.claimed).toBe(true);
  });

  it("release never deletes a processed marker", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_4",
      eventType: "invoice.payment_succeeded",
    });
    await t.mutation(internal.stripeWebhookEvents.markProcessed, {
      eventId: "evt_4",
    });
    const released = await t.mutation(internal.stripeWebhookEvents.release, {
      eventId: "evt_4",
    });
    expect(released.released).toBe(false);

    const retry = await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_4",
      eventType: "invoice.payment_succeeded",
    });
    expect(retry.claimed).toBe(false);
  });

  it("a stale processing claim can be taken over", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_5",
      eventType: "invoice.payment_succeeded",
    });
    // Backdate the claim past the stale threshold.
    await t.run(async (ctx: any) => {
      const row = await ctx.db
        .query("stripeWebhookEvents")
        .withIndex("by_eventId", (q: any) => q.eq("eventId", "evt_5"))
        .first();
      await ctx.db.patch(row._id, { processedAt: Date.now() - 6 * 60 * 1000 });
    });
    const takeover = await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_5",
      eventType: "invoice.payment_succeeded",
    });
    expect(takeover.claimed).toBe(true);
    expect(takeover.takeover).toBe(true);
  });

  it("legacy rows without a status count as processed", async () => {
    const t = convexTest({ schema } as any);
    await t.run(async (ctx: any) => {
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_legacy",
        eventType: "invoice.payment_succeeded",
        processedAt: Date.now() - 60 * 60 * 1000,
      });
    });
    const claim = await t.mutation(internal.stripeWebhookEvents.claim, {
      eventId: "evt_legacy",
      eventType: "invoice.payment_succeeded",
    });
    expect(claim.claimed).toBe(false);
    expect(claim.status).toBe("processed");
  });
});
