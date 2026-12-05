import { describe, it, expect } from "vitest";
import { internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

// Flat-priced work (a generated image) has no token count; it is charged a
// fixed number of credits through the same debit path and idempotency.
describe("debitCredits with fixedCredits", () => {
  it("charges exactly the fixed amount, whatever the model's pricing", async () => {
    const t = testAs("fixed");
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(internal.credits.ensureUser, { userId: "fixed" });
    const before = await t.run(async (ctx) =>
      ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "fixed")).unique());

    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "fixed", model: "grid-image", inputTokens: 0, outputTokens: 0, fixedCredits: 20, debitKey: "image:1",
    });
    expect(result.creditsCharged).toBe(20);
    expect(result.pricingFallback).toBeUndefined();

    const retry = await t.mutation(internal.credits.debitCredits, {
      userId: "fixed", model: "grid-image", inputTokens: 0, outputTokens: 0, fixedCredits: 20, debitKey: "image:1",
    });
    expect(retry).toEqual(result);

    const after = await t.run(async (ctx) =>
      ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "fixed")).unique());
    expect(after!.creditsRemaining).toBe(before!.creditsRemaining - 20);
  });
});
