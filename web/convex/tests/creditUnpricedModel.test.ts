import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

async function price(t: ReturnType<typeof testAs>, modelId: string, input: number, output: number, isFree = false) {
  await t.mutation(api.modelPricing.upsert, {
    modelId, provider: "test", inputCostPerMtok: input, outputCostPerMtok: output, isCheap: false, isFree,
  });
}

const USAGE = { inputTokens: 1_000_000, outputTokens: 100_000 };

describe("debit for a model with no pricing row", () => {
  it("charges at the most expensive priced model's rate, not zero", async () => {
    const t = testAs("unpriced");
    await price(t, "cheap", 0.1, 0.4);
    await price(t, "premium", 5, 25);
    await price(t, "free", 0, 0, true);
    await t.mutation(internal.credits.ensureUser, { userId: "unpriced" });
    await t.run(async (ctx) => {
      const r = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "unpriced")).unique();
      await ctx.db.patch(r!._id, { purchasedCredits: 1_000_000 });
    });

    const known = await t.mutation(internal.credits.debitCredits, { userId: "unpriced", model: "premium", ...USAGE });
    const unknown = await t.mutation(internal.credits.debitCredits, { userId: "unpriced", model: "mystery-model", ...USAGE });

    expect(unknown.creditsCharged).toBeGreaterThan(0);
    expect(unknown.creditsCharged).toBe(known.creditsCharged);
    expect(unknown.pricingFallback).toBe(true);
    expect(known.pricingFallback).toBeUndefined();
  });

  it("charges at the documented default rate when no model is priced at all", async () => {
    const t = testAs("unpriced2");
    await t.mutation(internal.credits.ensureUser, { userId: "unpriced2" });
    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "unpriced2", model: "mystery-model", inputTokens: 10_000, outputTokens: 1_000,
    });
    // $15/$75 per Mtok wholesale x 1.5 retail floor = $0.225 + $0.1125 → 338 credits.
    expect(result.creditsCharged).toBe(338);
    expect(result.pricingFallback).toBe(true);
  });

  it("admits a build on an unpriced model only when the balance covers the fallback estimate", async () => {
    const t = testAs("unpriced3");
    await price(t, "premium", 5, 25);
    await t.mutation(internal.credits.ensureUser, { userId: "unpriced3" });
    await t.run(async (ctx) => {
      const r = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "unpriced3")).unique();
      await ctx.db.patch(r!._id, { creditsRemaining: 1 });
    });
    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: "unpriced3", modelId: "mystery-model" });
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe("insufficient-credits");
  });
});
