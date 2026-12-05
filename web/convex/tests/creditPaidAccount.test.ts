import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

/**
 * An account created because a payment arrived (an x402 wallet) starts with
 * exactly what it paid for: no free-plan welcome credits, and the purchase
 * lands in purchasedCredits so it survives period rollover.
 */
describe("paid-only credit accounts", () => {
  it("ensureUser with startingCredits=0 creates an empty free-plan account", async () => {
    const t = testAs("x402:0xabc");
    await t.mutation(internal.plans.seed as any, {});
    const created = await t.mutation(internal.credits.ensureUser, { userId: "x402:0xabc", startingCredits: 0 });
    expect(created!.planId).toBe("free");
    expect(created!.creditsRemaining).toBe(0);

    // Idempotent: a second call never re-grants anything.
    const again = await t.mutation(internal.credits.ensureUser, { userId: "x402:0xabc" });
    expect(again!._id).toEqual(created!._id);
    expect(again!.creditsRemaining).toBe(0);
  });

  it("a settled payment tops up purchasedCredits once per transaction", async () => {
    const t = testAs("x402:0xdef");
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(internal.credits.ensureUser, { userId: "x402:0xdef", startingCredits: 0 });
    const first = await t.mutation(internal.credits.addCredits, {
      userId: "x402:0xdef", credits: 500, sessionId: "x402:eip155:8453:0xtx1", packId: "x402",
    });
    expect(first).toMatchObject({ granted: true, newBalance: 500 });
    const replay = await t.mutation(internal.credits.addCredits, {
      userId: "x402:0xdef", credits: 500, sessionId: "x402:eip155:8453:0xtx1", packId: "x402",
    });
    expect(replay).toMatchObject({ granted: false, reason: "duplicate" });
  });

  it("getBalance reports the latest non-refunded purchase so publishing can treat the account as paid", async () => {
    const t = testAs("x402:0xfed");
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(internal.credits.ensureUser, { userId: "x402:0xfed", startingCredits: 0 });
    const before = await t.query(internal.credits.getBalance, { userId: "x402:0xfed" });
    expect(before).toMatchObject({ planId: "free", purchasedCredits: 0, lastPurchaseAt: null });

    await t.mutation(internal.credits.addCredits, { userId: "x402:0xfed", credits: 500, sessionId: "x402:tx1", packId: "x402" });
    const bought = await t.query(internal.credits.getBalance, { userId: "x402:0xfed" });
    expect(bought.purchasedCredits).toBe(500);
    expect(bought.lastPurchaseAt).toBeGreaterThan(0);

    await t.mutation(internal.credits.revokeTopupBySession, { sessionId: "x402:tx1" });
    const refunded = await t.query(internal.credits.getBalance, { userId: "x402:0xfed" });
    expect(refunded).toMatchObject({ purchasedCredits: 0, lastPurchaseAt: null });
  });

  it("the default welcome grant is unchanged for ordinary sign-ups", async () => {
    const t = testAs("human");
    await t.mutation(internal.plans.seed as any, {});
    const created = await t.mutation(internal.credits.ensureUser, { userId: "human" });
    expect(created!.creditsRemaining).toBe(1000);
  });

  // A wallet account sits on the Free plan row, but it never receives the
  // Free plan's monthly allowance: past its period end it keeps exactly what
  // it paid for, whether the rollover comes from the build check or a reset.
  async function expirePeriod(t: ReturnType<typeof testAs>, userId: string, creditsRemaining?: number) {
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", userId)).unique();
      await ctx.db.patch(row._id, { periodEnd: Date.now() - 1000, ...(creditsRemaining === undefined ? {} : { creditsRemaining }) });
    });
  }

  it("a wallet account past its period end keeps its paid balance and gets no monthly grant", async () => {
    const WALLET = "x402:0xbe9960cb17c0c44c111afe463b5c3c7348ab61b3";
    const t = testAs(WALLET);
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(api.modelPricing.upsert, {
      modelId: "cheap-model", provider: "test", inputCostPerMtok: 0.1, outputCostPerMtok: 0.4, isCheap: true, isFree: false,
    });
    await t.mutation(internal.credits.ensureUser, { userId: WALLET, startingCredits: 0 });
    await t.mutation(internal.credits.addCredits, { userId: WALLET, credits: 500, sessionId: "x402:eip155:84532:0xtx1", packId: "x402" });
    await expirePeriod(t, WALLET);

    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: WALLET, modelId: "cheap-model" });
    expect(verdict).toMatchObject({ allowed: true, creditsRemaining: 500 });
    expect(verdict.needsReset).toBeUndefined();

    const after = await t.mutation(internal.credits.resetPeriod, { userId: WALLET });
    expect(after).toMatchObject({ creditsRemaining: 0, purchasedCredits: 500, periodGrantCredits: 0 });
    expect(after!.periodEnd).toBeGreaterThan(Date.now());
    const balance = await t.query(internal.credits.getBalance, { userId: WALLET });
    expect(balance).toMatchObject({ creditsRemaining: 500, purchasedCredits: 500 });
  });

  it("an ordinary free account past its period end still gets its monthly reset", async () => {
    const t = testAs("human");
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(internal.credits.ensureUser, { userId: "human" });
    await expirePeriod(t, "human", 20);

    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: "human", modelId: "any" });
    expect(verdict).toMatchObject({ allowed: true, needsReset: true });
    const after = await t.mutation(internal.credits.resetPeriod, { userId: "human" });
    expect(after).toMatchObject({ creditsRemaining: 1000, periodGrantCredits: 1000 });
  });
});
