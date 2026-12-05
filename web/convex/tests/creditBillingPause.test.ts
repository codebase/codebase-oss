import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

describe("billing pause", () => {
  it("blocks a paused Free account (a disputed top-up) from building", async () => {
    const t = testAs("free-paused");
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(internal.credits.ensureUser, { userId: "free-paused" });
    await t.mutation(internal.credits.setBillingStatus, { userId: "free-paused", billingStatus: "paused" });

    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: "free-paused", modelId: "any" });
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe("billing_paused");
  });

  it("still ignores past_due on a Free account", async () => {
    const t = testAs("free-pastdue");
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(api.modelPricing.upsert, {
      modelId: "cheap", provider: "t", inputCostPerMtok: 0.1, outputCostPerMtok: 0.4, isCheap: true, isFree: false,
    });
    await t.mutation(internal.credits.ensureUser, { userId: "free-pastdue" });
    await t.run(async (ctx) => {
      const r = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "free-pastdue")).unique();
      await ctx.db.patch(r!._id, { billingStatus: "past_due", billingStatusUpdatedAt: 0 });
    });
    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: "free-pastdue", modelId: "cheap" });
    expect(verdict.allowed).toBe(true);
  });
});
