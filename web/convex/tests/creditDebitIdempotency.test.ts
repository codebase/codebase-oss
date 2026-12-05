import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

async function seed(t: ReturnType<typeof testAs>, userId: string) {
  await t.mutation(internal.plans.seed as any, {});
  await t.mutation(api.modelPricing.upsert, {
    modelId: "m1", provider: "test", inputCostPerMtok: 1, outputCostPerMtok: 4, isCheap: false, isFree: false,
  });
  await t.mutation(internal.credits.ensureUser, { userId });
  await t.run(async (ctx) => {
    await ctx.db.insert("apiKeys", {
      userId, prefix: "cb_key1", keyHash: "h", name: "k", scopes: [], environment: "live", createdAt: Date.now(), creditsSpent: 0,
    } as any);
  });
}

const DEBIT = { model: "m1", inputTokens: 100_000, outputTokens: 50_000, apiKeyPrefix: "cb_key1" };

async function state(t: ReturnType<typeof testAs>, userId: string) {
  return await t.run(async (ctx) => ({
    credits: await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", userId)).unique(),
    key: await ctx.db.query("apiKeys").withIndex("by_prefix", (q: any) => q.eq("prefix", "cb_key1")).first(),
  }));
}

describe("debitCredits idempotency", () => {
  it("a retried debit with the same key charges once and returns the original result", async () => {
    const t = testAs("idem");
    await seed(t, "idem");
    const first = await t.mutation(internal.credits.debitCredits, { userId: "idem", ...DEBIT, debitKey: "build:s1:1:0" });
    expect(first.creditsCharged).toBeGreaterThan(0);
    const after1 = await state(t, "idem");

    const retry = await t.mutation(internal.credits.debitCredits, { userId: "idem", ...DEBIT, debitKey: "build:s1:1:0" });

    expect(retry).toEqual(first);
    const after2 = await state(t, "idem");
    expect(after2.credits!.creditsRemaining).toBe(after1.credits!.creditsRemaining);
    expect(after2.key!.creditsSpent).toBe(first.creditsCharged);
  });

  it("distinct keys each charge", async () => {
    const t = testAs("idem2");
    await seed(t, "idem2");
    const a = await t.mutation(internal.credits.debitCredits, { userId: "idem2", ...DEBIT, debitKey: "k-a" });
    await t.mutation(internal.credits.debitCredits, { userId: "idem2", ...DEBIT, debitKey: "k-b" });
    const s = await state(t, "idem2");
    expect(s.credits!.creditsRemaining).toBe(1000 - 2 * a.creditsCharged);
    expect(s.key!.creditsSpent).toBe(2 * a.creditsCharged);
  });

  it("a debit without a key keeps the old non-deduplicated behavior", async () => {
    const t = testAs("idem3");
    await seed(t, "idem3");
    const a = await t.mutation(internal.credits.debitCredits, { userId: "idem3", ...DEBIT });
    await t.mutation(internal.credits.debitCredits, { userId: "idem3", ...DEBIT });
    const s = await state(t, "idem3");
    expect(s.credits!.creditsRemaining).toBe(1000 - 2 * a.creditsCharged);
  });

  it("prunes debit receipts past the retention window", async () => {
    const t = testAs("idem4");
    await seed(t, "idem4");
    await t.mutation(internal.credits.debitCredits, { userId: "idem4", ...DEBIT, debitKey: "old" });
    await t.run(async (ctx) => {
      const r = await ctx.db.query("creditDebits").withIndex("by_debitKey", (q: any) => q.eq("debitKey", "old")).unique();
      await ctx.db.patch(r!._id, { createdAt: Date.now() - 8 * 24 * 60 * 60 * 1000 });
    });
    await t.mutation(internal.credits.debitCredits, { userId: "idem4", ...DEBIT, debitKey: "new" });
    const res = await t.mutation(internal.credits.pruneCreditDebits, {});
    expect(res.deleted).toBe(1);
    const left = await t.run(async (ctx) => ctx.db.query("creditDebits").collect());
    expect(left.map((r: any) => r.debitKey)).toEqual(["new"]);
  });
});
