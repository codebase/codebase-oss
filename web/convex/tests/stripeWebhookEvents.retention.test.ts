import { describe, it, expect } from "vitest";
import { internal } from "../_generated/api";
import crons from "../crons";
import { testAnon } from "./auth.helpers";

const DAY = 24 * 60 * 60 * 1000;

describe("stripeWebhookEvents retention", () => {
  it("is scheduled", () => {
    const jobs = (crons as unknown as { crons: Record<string, unknown> }).crons;
    expect(Object.keys(jobs)).toContain("prune processed Stripe webhook events");
  });

  it("range-deletes rows older than 30 days by processedAt", async () => {
    const t = testAnon();
    await t.run(async (ctx) => {
      await ctx.db.insert("stripeWebhookEvents", { eventId: "old", eventType: "x", processedAt: Date.now() - 31 * DAY, status: "processed" });
      await ctx.db.insert("stripeWebhookEvents", { eventId: "new", eventType: "x", processedAt: Date.now() - DAY, status: "processed" });
    });
    const res = await t.mutation(internal.stripeWebhookEvents.cleanup, {});
    expect(res.deleted).toBe(1);
    const left = await t.run(async (ctx) => ctx.db.query("stripeWebhookEvents").collect());
    expect(left.map((r) => r.eventId)).toEqual(["new"]);
  });
});
