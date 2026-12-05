import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

// Helper: seed plans + a cheap model for credit tests
async function seedPlansAndPricing(t: ReturnType<typeof testAs>) {
  await t.mutation(internal.plans.seed as any, {});
  await t.mutation(api.modelPricing.upsert, {
    modelId: "cheap-model",
    provider: "test",
    inputCostPerMtok: 0.10,
    outputCostPerMtok: 0.40,
    isCheap: true,
    isFree: false,
  });
  await t.mutation(api.modelPricing.upsert, {
    modelId: "expensive-model",
    provider: "test",
    inputCostPerMtok: 5.0,
    outputCostPerMtok: 25.0,
    isCheap: false,
    isFree: false,
  });
  await t.mutation(api.modelPricing.upsert, {
    modelId: "free-model",
    provider: "test",
    inputCostPerMtok: 0,
    outputCostPerMtok: 0,
    isCheap: true,
    isFree: true,
  });
}

describe("credits", () => {
  it("commits one inference history row with its idempotent debit", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const args = { userId: "u1", model: "cheap-model", inputTokens: 1_000_000, outputTokens: 0,
      debitKey: "inference:atomic", usageLog: {
        sessionId: "cli:atomic", provider: "test", inputTokens: 1_000_000, cachedInputTokens: 0,
        outputTokens: 0, buildType: "cli-inference", buildOutcome: "success", isCheapModel: true,
        startedAt: 1, finishedAt: 2,
      } };
    const first = await t.mutation(internal.credits.debitCredits, args);
    expect(await t.mutation(internal.credits.debitCredits, args)).toEqual(first);
    const rows = await t.run((ctx) => ctx.db.query("usageLog").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: "u1", sessionId: "cli:atomic", model: "cheap-model",
      costMicrodollars: first.costMicrodollars, creditsCharged: first.creditsCharged });
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(1000 - first.creditsCharged);
    await expect(t.mutation(internal.credits.debitCredits, { ...args, userId: "other" })).rejects.toThrow("ownership mismatch");
  });

  it("backfills a retried legacy debit's missing history without a second charge", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const args = { userId: "u1", model: "cheap-model", inputTokens: 1_000_000, outputTokens: 0, debitKey: "legacy-inference" };
    const first = await t.mutation(internal.credits.debitCredits, args);
    const withHistory = { ...args, usageLog: { sessionId: "cli:legacy", provider: "test", inputTokens: 1_000_000,
      cachedInputTokens: 0, outputTokens: 0, buildType: "cli-inference", buildOutcome: "success", isCheapModel: true,
      startedAt: 1, finishedAt: 2 } };
    await t.mutation(internal.credits.debitCredits, withHistory);
    await t.mutation(internal.credits.debitCredits, withHistory);
    expect(await t.run((ctx) => ctx.db.query("usageLog").collect())).toHaveLength(1);
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(1000 - first.creditsCharged);
  });

  it("inference allowance returns the same operator retail card as settlement", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.run(async (ctx: any) => {
      await ctx.db.insert("modelRetailPricing", { modelId: "cheap-model", retailInputPerMtok: 0.5,
        retailOutputPerMtok: 2, markupInputPct: 400, markupOutputPct: 400,
        tier: "workhorse", effectiveAt: Date.now() });
    });
    expect(await t.query(internal.credits.checkBuildAllowed, {
      userId: "u1", modelId: "cheap-model", usageKind: "inference",
    })).toMatchObject({ allowed: true, retailPricing: { retailInputRate: 0.5, retailOutputRate: 2 } });
    expect(await t.mutation(internal.credits.debitCredits, {
      userId: "u1", model: "cheap-model", inputTokens: 1_000_000, outputTokens: 0,
    })).toMatchObject({ creditsCharged: 500 });
    expect(await t.query(internal.credits.checkBuildAllowed, {
      userId: "u1", modelId: "free-model", usageKind: "inference",
    })).toMatchObject({ retailPricing: { retailInputRate: 0, retailOutputRate: 0 } });
  });

  it("never fabricates a cache discount when a supplier publishes none", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const debit = await t.mutation(internal.credits.debitCredits, {
      userId: "u1", model: "cheap-model", inputTokens: 1_000_000,
      cachedInputTokens: 1_000_000, outputTokens: 0,
    });
    expect(debit).toMatchObject({ costMicrodollars: 100_000, creditsCharged: 150 });
  });
  // ─── ensureUser ───────────────────────────────────────────────────
  it("ensureUser creates a free plan account", async () => {
    const t = testAs("u1");
    const result = await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    expect(result).toMatchObject({
      userId: "u1",
      planId: "free",
      creditsRemaining: 1000,
    });
    expect(result).not.toHaveProperty("anyBuildsRemaining");
    expect(result).not.toHaveProperty("cheapBuildsRemaining");
  });

  it("ensureUser is idempotent", async () => {
    const t = testAs("u1");
    const first = await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const second = await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    expect(first!._id).toBe(second!._id);
  });

  // ─── checkBuildAllowed ────────────────────────────────────────────
  it("checkBuildAllowed allows build for unknown user", async () => {
    const t = testAs("u1");
    const result = await t.query(internal.credits.checkBuildAllowed, {
      userId: "unknown",
      modelId: "any",
    });
    expect(result.allowed).toBe(true);
    expect(result.creditsRemaining).toBe(1000);
  });

  it("checkBuildAllowed admits any model while credits cover its retail estimate", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    // Free = 1,000 credits; expensive-model needs ~563 at the 1.5x floor.
    const expensive = await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "expensive-model" });
    expect(expensive).toMatchObject({ allowed: true, creditsRemaining: 1000 });
    const cheap = await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "cheap-model" });
    expect(cheap.allowed).toBe(true);
  });

  it("checkBuildAllowed denies every paid model once credits are exhausted", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "u1")).unique();
      await ctx.db.patch(row._id, { creditsRemaining: 0 });
    });
    const result = await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "cheap-model" });
    expect(result).toMatchObject({ allowed: false, code: "insufficient-credits", creditsRemaining: 0 });
    expect(result.reason).toContain("No credits remaining");
    // Free models still run on an empty balance.
    expect((await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "free-model" })).allowed).toBe(true);
  });
  // ─── x402 wallet accounts: the verdict the payment gate challenges on ──
  // The gate offers a top-up exactly when this query refuses with
  // insufficient-credits, so these are the wallet cases it must cover.
  describe("checkBuildAllowed for an x402 wallet account", () => {
    const WALLET = "x402:0xbe9960cb17c0c44c111afe463b5c3c7348ab61b3";
    async function paidWallet(t: ReturnType<typeof testAs>, credits: number) {
      await seedPlansAndPricing(t);
      await t.mutation(internal.credits.ensureUser, { userId: WALLET, startingCredits: 0 });
      if (credits > 0) await t.mutation(internal.credits.addCredits, { userId: WALLET, credits, sessionId: `x402:eip155:84532:0x${credits}`, packId: "x402" });
    }

    it("refuses at zero credits", async () => {
      const t = testAs("u1");
      await paidWallet(t, 0);
      const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: WALLET, modelId: "cheap-model" });
      expect(verdict).toMatchObject({ allowed: false, code: "insufficient-credits", creditsRemaining: 0 });
    });

    it("refuses a positive balance below the model's minimum, and admits a cheaper model", async () => {
      const t = testAs("u1");
      // Less than one $1.00 payment left; expensive-model's retail estimate
      // (~563) is capped at the 200 credits one payment grants.
      await paidWallet(t, 150);
      const expensive = await t.query(internal.credits.checkBuildAllowed, { userId: WALLET, modelId: "expensive-model" });
      expect(expensive).toMatchObject({ allowed: false, code: "insufficient-credits", creditsRemaining: 150 });
      expect((await t.query(internal.credits.checkBuildAllowed, { userId: WALLET, modelId: "cheap-model" })).allowed).toBe(true);
    });

    it("refuses when a running build already holds the balance", async () => {
      const t = testAs("u1");
      await paidWallet(t, 300);
      expect((await t.mutation(internal.credits.reserveBuild, { userId: WALLET, modelId: "expensive-model", sessionId: "running" })).allowed).toBe(true);
      // The running build holds the capped estimate (200); 100 is left.
      const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: WALLET, modelId: "expensive-model" });
      expect(verdict).toMatchObject({ allowed: false, code: "insufficient-credits", creditsRemaining: 100 });
    });
  });

  // ─── reserveBuild / releaseBuild (launch T1.8 TOCTOU) ────────────────
  it("reserveBuild holds the retail estimate of in-flight builds against the balance", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "pro" });
    // 300 credits: room for one expensive build (estimate capped at 200), not two.
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "u1")).unique();
      await ctx.db.patch(row._id, { creditsRemaining: 300 });
    });

    const first = await t.mutation(internal.credits.reserveBuild, { userId: "u1", modelId: "expensive-model", sessionId: "s1" });
    const second = await t.mutation(internal.credits.reserveBuild, { userId: "u1", modelId: "expensive-model", sessionId: "s2" });
    expect(first.allowed).toBe(true);
    expect(second).toMatchObject({ allowed: false, code: "insufficient-credits", creditsRemaining: 100 });
    // A cheap build (~11 credits) still fits in what is left.
    expect((await t.mutation(internal.credits.reserveBuild, { userId: "u1", modelId: "cheap-model", sessionId: "s2" })).allowed).toBe(true);
    // The plain query sees the holds too.
    const check = await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "expensive-model" });
    expect(check.allowed).toBe(false);

    await t.mutation(internal.credits.releaseBuild, { userId: "u1", sessionId: "s1" });
    const afterRelease = await t.mutation(internal.credits.reserveBuild, { userId: "u1", modelId: "expensive-model", sessionId: "s3" });
    expect(afterRelease.allowed).toBe(true);
  });

  it("reserveBuild is idempotent per session and caps concurrent builds per user", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "pro" }); // 25,000 credits

    const ids = ["a", "b", "c", "d"];
    const results = [];
    for (const id of ids) {
      results.push(await t.mutation(internal.credits.reserveBuild, { userId: "u1", modelId: "expensive-model", sessionId: id }));
    }
    expect(results.slice(0, 3).every((r) => r.allowed)).toBe(true);
    expect(results[3]).toMatchObject({ allowed: false, code: "concurrent-builds" });

    // Re-reserving an in-flight session (a retry) does not take a second slot.
    const again = await t.mutation(internal.credits.reserveBuild, { userId: "u1", modelId: "expensive-model", sessionId: "a" });
    expect(again.allowed).toBe(true);
    const stillCapped = await t.mutation(internal.credits.reserveBuild, { userId: "u1", modelId: "expensive-model", sessionId: "d" });
    expect(stillCapped.allowed).toBe(false);
  });

  it("reserveBuild treats a reservation older than the TTL as orphaned", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "pro" });
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "u1")).unique();
      const stale = Date.now() - 3 * 60 * 60 * 1000;
      await ctx.db.patch(row._id, { activeBuilds: [
        { sessionId: "x", at: stale, cheap: false },
        { sessionId: "y", at: stale, cheap: false },
        { sessionId: "z", at: stale, cheap: false },
      ] });
    });
    const result = await t.mutation(internal.credits.reserveBuild, { userId: "u1", modelId: "expensive-model", sessionId: "fresh" });
    expect(result.allowed).toBe(true);
  });

  // ─── Cost-aware admission (product audit B11) ────────────────────────
  it("refuses a build the balance cannot cover at retail, naming both numbers", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    // expensive-model retail (1.5x floor): 50k*7.5 + 5k*37.5 per Mtok = $0.5625 -> 563 credits,
    // capped at MAX_ADMISSION_CREDITS (200) so one x402 payment can start it.
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "u1")).unique();
      await ctx.db.patch(row._id, { creditsRemaining: 150 });
    });
    const denied = await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "expensive-model" });
    expect(denied).toMatchObject({ allowed: false, code: "insufficient-credits", creditsRemaining: 150 });
    expect(denied.reason).toContain("about 200 credits");
    expect(denied.reason).toContain("you have 150");
    // 200 credits, one payment, starts the expensive model.
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "u1")).unique();
      await ctx.db.patch(row._id, { creditsRemaining: 200 });
    });
    expect((await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "expensive-model" })).allowed).toBe(true);
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "u1")).unique();
      await ctx.db.patch(row._id, { creditsRemaining: 150 });
    });
    // The same balance easily covers the cheap model (~11 credits).
    expect((await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "cheap-model" })).allowed).toBe(true);
    // Inference keeps the simple non-zero rule.
    expect((await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "expensive-model", usageKind: "inference" })).allowed).toBe(true);
  });


  it("inference is admitted on credits alone", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.run(async (ctx) => {
      const user = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q: any) => q.eq("userId", "u1"))
        .unique();
    });

    const result = await t.query(internal.credits.checkBuildAllowed, {
      userId: "u1",
      modelId: "cheap-model",
      usageKind: "inference",
    });

    expect(result.allowed).toBe(true);
    expect(result.creditsRemaining).toBe(1000);
  });

  it("inference is denied when metered credits are exhausted", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.run(async (ctx) => {
      const user = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q: any) => q.eq("userId", "u1"))
        .unique();
      if (user) await ctx.db.patch(user._id, { creditsRemaining: 0 });
    });

    const result = await t.query(internal.credits.checkBuildAllowed, {
      userId: "u1",
      modelId: "cheap-model",
      usageKind: "inference",
    });

    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("No credits remaining");
  });


  // ─── debitCredits ───────────────────────────��─────────────────────
  it("debitCredits clamps the debit to available balance and reports the overdraft", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "u1",
      model: "cheap-model",
      inputTokens: 2_000_000,
      outputTokens: 2_000_000,
    });
    // Wholesale: 2M * 0.10 + 2M * 0.40 = $1.00 -> costMicrodollars 1,000,000.
    // Retail (no retail row -> 1.5x floor, launch T0.5): $1.50 -> 1,500 credits.
    // User started with 1,000 credits — we can only take 1,000, and the
    // 500-credit gap surfaces as overdraft so callers can log / alert instead
    // of silently losing money.
    expect(result!.costMicrodollars).toBe(1000000);
    expect(result!.creditsCharged).toBe(1000);
    expect(result!.overdraftCredits).toBe(500);
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.creditsRemaining).toBe(0);
  });

  it("debitCredits reports no overdraft when balance covers the cost", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    // Spend 10 tokens each at cheap-model pricing — well under the 50
    // credit free-tier pool.
    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "u1",
      model: "cheap-model",
      inputTokens: 10_000,
      outputTokens: 10_000,
    });
    expect(result!.creditsCharged).toBeGreaterThan(0);
    expect(result!.overdraftCredits).toBe(0);
  });

  it("debitCredits costs waived usage without changing the balance", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "u1",
      model: "cheap-model",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      chargeCredits: false,
    });

    expect(result).toMatchObject({
      costMicrodollars: 500000,
      creditsCharged: 0,
      overdraftCredits: 0,
    });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.creditsRemaining).toBe(1000);
  });

  it("debitCredits prices OpenAI-style cached input at the cache-hit rate", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(api.modelPricing.upsert, {
      modelId: "cached-model",
      provider: "test",
      inputCostPerMtok: 0.10,
      cachedInputCostPerMtok: 0.01,
      outputCostPerMtok: 0.40,
      isCheap: true,
      isFree: false,
    });
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });

    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "u1",
      model: "cached-model",
      inputTokens: 1_000_000,
      cachedInputTokens: 800_000,
      outputTokens: 100_000,
      inputTokensIncludeCached: true,
      chargeCredits: false,
    });

    expect(result).toMatchObject({
      costMicrodollars: 68_000,
      creditsCharged: 0,
      overdraftCredits: 0,
    });
  });

  it("debitCredits preserves fresh-only Anthropic input semantics", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(api.modelPricing.upsert, {
      modelId: "cached-model",
      provider: "test",
      inputCostPerMtok: 0.10,
      cachedInputCostPerMtok: 0.01,
      outputCostPerMtok: 0.40,
      isCheap: true,
      isFree: false,
    });
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });

    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "u1",
      model: "cached-model",
      inputTokens: 200_000,
      cachedInputTokens: 800_000,
      outputTokens: 100_000,
      inputTokensIncludeCached: false,
      chargeCredits: false,
    });

    expect(result?.costMicrodollars).toBe(68_000);
  });

  it("debitCredits bills an unknown model at the fallback rate instead of 0", async () => {
    const t = testAs("u1");
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "u1",
      model: "nonexistent",
      inputTokens: 1000,
      outputTokens: 1000,
    });
    expect(result!.creditsCharged).toBeGreaterThan(0);
    expect(result!.pricingFallback).toBe(true);
  });

  it("refundFailedBuildCredits restores failed charges once and preserves audit data", async () => {
    const t = testAs("u1");
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.run(async (ctx) => {
      const account = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q: any) => q.eq("userId", "u1"))
        .unique();
      await ctx.db.patch(account!._id, { creditsRemaining: 43 });
      await ctx.db.insert("usageLog", {
        userId: "u1",
        sessionId: "failed-session",
        model: "cheap-model",
        provider: "test",
        inputTokens: 1000,
        outputTokens: 500,
        costMicrodollars: 7000,
        creditsCharged: 7,
        buildType: "initial",
        isCheapModel: true,
        buildOutcome: "qa_failed",
        turnCharged: false,
        timestamp: Date.now(),
      });
    });

    const first = await t.mutation(internal.credits.refundFailedBuildCredits, {});
    expect(first).toMatchObject({ refundedRows: 1, creditsRefunded: 7, skippedRows: 0 });
    expect(first.users).toEqual([{ userId: "u1", credits: 7 }]);
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(50);

    const rows = await t.query(api.usageLog.queryBySession, { sessionId: "failed-session" });
    expect(rows[0]).toMatchObject({
      creditsCharged: 0,
      creditsRefunded: 7,
      buildOutcome: "qa_failed",
      turnCharged: false,
    });
    expect(rows[0]?.creditsRefundedAt).toBeTypeOf("number");

    const second = await t.mutation(internal.credits.refundFailedBuildCredits, {});
    expect(second).toMatchObject({ refundedRows: 0, creditsRefunded: 0, skippedRows: 0 });
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(50);
  });

  it("correctNoChangeBuildCharge refunds one charged no-op exactly once", async () => {
    const t = testAs("u1");
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const usageLogId = await t.run(async (ctx) => {
      const account = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q: any) => q.eq("userId", "u1"))
        .unique();
      await ctx.db.patch(account!._id, { creditsRemaining: 45 });
      return await ctx.db.insert("usageLog", {
        userId: "u1",
        sessionId: "no-op-session",
        model: "cheap-model",
        provider: "test",
        inputTokens: 1000,
        outputTokens: 500,
        costMicrodollars: 5000,
        creditsCharged: 5,
        buildType: "follow_up",
        isCheapModel: true,
        buildOutcome: "success",
        timestamp: Date.now(),
      });
    });

    const first = await t.mutation(internal.credits.correctNoChangeBuildCharge, {
      usageLogId,
      expectedUserId: "u1",
      expectedSessionId: "no-op-session",
    });
    expect(first).toMatchObject({ corrected: true, creditsRefunded: 5 });
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(50);
    const rows = await t.query(api.usageLog.queryBySession, { sessionId: "no-op-session" });
    expect(rows[0]).toMatchObject({ buildOutcome: "incomplete", creditsCharged: 0, creditsRefunded: 5 });

    const second = await t.mutation(internal.credits.correctNoChangeBuildCharge, {
      usageLogId,
      expectedUserId: "u1",
      expectedSessionId: "no-op-session",
    });
    expect(second).toEqual({ corrected: false, reason: "already-corrected" });
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(50);
  });

  // ─── getBalance ───────────────────────────────────────────────────
  it("getBalance returns plan defaults for unknown user", async () => {
    const t = testAs("u1");
    const balance = await t.query(internal.credits.getBalance, { userId: "unknown" });
    expect(balance.planId).toBe("free");
    expect(balance.monthlyCredits).toBe(1000);
    expect(balance.creditsRemaining).toBe(1000);
    expect(balance.plan).toMatchObject({ name: "Free", monthlyCredits: 1000 });
    expect(balance.plan).not.toHaveProperty("anyModelBuilds");
  });

  it("getBalance returns plan details when plans seeded", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.planName).toBe("Free");
    expect(balance.monthlyCredits).toBe(1000);
    expect(balance.plan).toMatchObject({ priceCents: 0, monthlyCredits: 1000 });
  });

  it("getBalance returns fallback plan details before plans are seeded", async () => {
    const t = testAs("u1");
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.planName).toBe("Free");
    expect(balance.monthlyCredits).toBe(1000);
    expect(balance.plan).toMatchObject({ name: "Free", monthlyCredits: 1000 });
  });

  // ─── resetPeriod ─────────��────────────────────────────────────────
  it("resetPeriod refills the plan credit grant", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    // Spend some credits
    await t.mutation(internal.credits.debitCredits, { userId: "u1", model: "cheap-model", inputTokens: 100_000, outputTokens: 100_000 });
    // Reset
    await t.mutation(internal.credits.resetPeriod, { userId: "u1" });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.creditsRemaining).toBe(1000);
  });

  // ��── upgradePlan ──────────────────────────────────────────────────
  it("upgradePlan upgrades existing user and grants the plan credits", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "pro" });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.planId).toBe("pro");
    expect(balance.creditsRemaining).toBe(25000);
  });

  it("upgradePlan creates new account for non-existent user", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "new-user", planId: "starter" });
    const balance = await t.query(internal.credits.getBalance, { userId: "new-user" });
    expect(balance.planId).toBe("starter");
    expect(balance.creditsRemaining).toBe(2000);
  });

  it("upgradePlan throws for unknown planId", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await expect(
      t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "nonexistent" })
    ).rejects.toThrow("Unknown plan");
  });

  it("upgradePlan with billingCycle='annual' applies +20% bonus to credits", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.upgradePlan, {
      userId: "u1",
      planId: "starter",
      billingCycle: "annual",
    });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    // Starter base: 2000 credits. +20% → 2400.
    expect(balance.creditsRemaining).toBe(2400);
    expect(balance.billingCycle).toBe("annual");
  });

  it("upgradePlan with billingCycle='monthly' stores monthly and uses base quotas", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.upgradePlan, {
      userId: "u1",
      planId: "starter",
      billingCycle: "monthly",
    });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.creditsRemaining).toBe(2000);
    expect(balance.billingCycle).toBe("monthly");
  });

  it("upgradePlan applies the annual bonus to Pro credits", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.upgradePlan, {
      userId: "u1",
      planId: "pro",
      billingCycle: "annual",
    });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.creditsRemaining).toBe(30000); // 25000 * 1.2
  });

  it("resetPeriod re-applies annual bonus for users on annual cycle", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.upgradePlan, {
      userId: "u1",
      planId: "starter",
      billingCycle: "annual",
    });
    // Spend some credits to prove the reset re-fills with bonus
    await t.mutation(internal.credits.debitCredits, { userId: "u1", model: "cheap-model", inputTokens: 100_000, outputTokens: 100_000 });
    await t.mutation(internal.credits.resetPeriod, { userId: "u1" });
    const balance = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(balance.creditsRemaining).toBe(2400);
  });

  // ─── isAvailable ───────���──────────────────────────────────────────
  it("isAvailable returns false when no plans seeded", async () => {
    const t = testAs("u1");
    const result = await t.query(api.credits.isAvailable, {});
    expect(result).toBe(false);
  });

  it("isAvailable returns true after plans seeded", async () => {
    const t = testAs("u1");
    await t.mutation(internal.plans.seed as any, {});
    const result = await t.query(api.credits.isAvailable, {});
    expect(result).toBe(true);
  });

  it("revokeTopupBySession reverses a grant, clamps at zero, and is idempotent", async () => {
    const t = testAs("u1");
    await t.mutation(internal.credits.ensureUser, { userId: "u1" }); // 1000 free
    await t.mutation(internal.credits.addCredits, {
      userId: "u1",
      credits: 100,
      sessionId: "cs_refund_1",
      packId: "pack_100",
    });
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(1100);

    const first = await t.mutation(internal.credits.revokeTopupBySession, { sessionId: "cs_refund_1" });
    expect(first.revoked).toBe(true);
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(1000);

    // Second call (Stripe retry / double dispatch) must not double-debit.
    const second = await t.mutation(internal.credits.revokeTopupBySession, { sessionId: "cs_refund_1" });
    expect(second.revoked).toBe(false);
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(1000);
  });

  // ─── Purchased credits survive plan resets (launch T0.3) ──────────
  it("resetPeriod preserves purchased top-up credits", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" }); // 1000 plan credits
    await t.mutation(internal.credits.addCredits, {
      userId: "u1", credits: 1000, sessionId: "cs_keep_1", packId: "pack_1000",
    });
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(2000);

    // Renewal used to SET the balance to plan defaults, destroying the $25
    // pack a user bought two days earlier.
    await t.mutation(internal.credits.resetPeriod, { userId: "u1" });
    const after = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(after.creditsRemaining).toBe(2000);
    expect(after.purchasedCredits).toBe(1000);
  });

  it("upgradePlan preserves purchased top-up credits", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.mutation(internal.credits.addCredits, {
      userId: "u1", credits: 400, sessionId: "cs_keep_2", packId: "pack_400",
    });
    await t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "pro" });
    const after = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(after.purchasedCredits).toBe(400);
    expect(after.creditsRemaining).toBeGreaterThanOrEqual(400);
  });

  it("debitCredits drains plan credits before purchased credits", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" }); // 50 plan
    await t.mutation(internal.credits.addCredits, {
      userId: "u1", credits: 100, sessionId: "cs_drain_1", packId: "pack_100",
    });
    // 1M output tokens on the expensive model costs well over 50 credits.
    await t.mutation(internal.credits.debitCredits, {
      userId: "u1", model: "expensive-model", inputTokens: 0, outputTokens: 1_000_000,
    });
    const after = await t.query(internal.credits.getBalance, { userId: "u1" });
    // Plan pool is exhausted first; the remainder comes out of purchased.
    expect(after.planCredits).toBe(0);
    expect(after.purchasedCredits).toBeLessThan(100);
    expect(after.purchasedCredits).toBeGreaterThanOrEqual(0);
    expect(after.creditsRemaining).toBe(after.planCredits + after.purchasedCredits);
  });

  // ─── Dunning enforcement (launch T0.4) ────────────────────────────
  it("blocks builds for a paused (charged-back) paid account", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "pro" });
    await t.mutation(internal.credits.setBillingStatus, { userId: "u1", billingStatus: "paused" });
    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "cheap-model" });
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe("billing_paused");
  });

  it("blocks past_due paid accounts once the grace window lapses, not before", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "pro" });
    await t.mutation(internal.credits.setBillingStatus, { userId: "u1", billingStatus: "past_due" });
    // Inside the grace window Stripe is still retrying: keep building.
    const during = await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "cheap-model" });
    expect(during.allowed).toBe(true);
    // Age the status past the window.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", (q) => q.eq("userId", "u1")).unique();
      await ctx.db.patch(row!._id, { billingStatusUpdatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 });
    });
    const after = await t.query(internal.credits.checkBuildAllowed, { userId: "u1", modelId: "cheap-model" });
    expect(after.allowed).toBe(false);
    expect(after.code).toBe("billing_past_due");
  });

  it("resetPeriod refuses to refill a paused or lapsed past_due account", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.mutation(internal.credits.upgradePlan, { userId: "u1", planId: "pro" });
    await t.mutation(internal.credits.debitCredits, { userId: "u1", model: "cheap-model", inputTokens: 100_000, outputTokens: 100_000 });
    await t.mutation(internal.credits.setBillingStatus, { userId: "u1", billingStatus: "paused" });
    const before = await t.query(internal.credits.getBalance, { userId: "u1" });
    const result = await t.mutation(internal.credits.resetPeriod, { userId: "u1" });
    expect(result).toMatchObject({ reset: false });
    const after = await t.query(internal.credits.getBalance, { userId: "u1" });
    expect(after.creditsRemaining).toBe(before.creditsRemaining);
    expect(after.creditsRemaining).toBeLessThan(25000);
  });

  // ─── Retail pricing on the debit path (launch T0.5) ───────────────
  it("debitCredits charges retail when a retail row exists, and still reports wholesale cost", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.mutation(internal.credits.addCredits, {
      userId: "u1", credits: 100_000, sessionId: "cs_retail", packId: "pack_big",
    });
    // Wholesale cheap-model: 0.10 in / 0.40 out. Retail: 4x.
    await t.mutation(internal.modelRetailPricing.upsert, {
      modelId: "cheap-model", retailInputPerMtok: 0.40, retailOutputPerMtok: 1.60, tier: "commodity",
    });
    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "u1", model: "cheap-model", inputTokens: 1_000_000, outputTokens: 1_000_000,
    });
    // Provider cost stays truthful for margin telemetry: $0.50 -> 500,000 µ$.
    expect(result.costMicrodollars).toBe(500_000);
    // The user pays retail: $2.00 -> 2,000 credits (credits = ceil(USD*1000)).
    expect(result.creditsCharged).toBe(2_000);
    expect(result.retailMicrodollars).toBe(2_000_000);
  });

  it("debitCredits never bills below cost when no retail row exists", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.mutation(internal.credits.addCredits, {
      userId: "u1", credits: 100_000, sessionId: "cs_floor", packId: "pack_big",
    });
    const result = await t.mutation(internal.credits.debitCredits, {
      userId: "u1", model: "expensive-model", inputTokens: 1_000_000, outputTokens: 0,
    });
    // Wholesale $5.00; floor markup applies so the charge exceeds cost.
    expect(result.costMicrodollars).toBe(5_000_000);
    expect(result.creditsCharged).toBeGreaterThan(5_000);
  });

  it.each([0, 21_100])("records provider expense %s independently of retail with idempotent settlement", async (providerCostMicrodollars) => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await t.mutation(internal.modelRetailPricing.upsert, {
      modelId: "cheap-model", retailInputPerMtok: 0.40, retailOutputPerMtok: 1.60, tier: "commodity",
    });
    const args = { userId: "u1", model: "cheap-model", inputTokens: 1_000_000,
      outputTokens: 0, providerCostMicrodollars, debitKey: "cache-expense" };
    const result = await t.mutation(internal.credits.debitCredits, args);
    expect(result).toMatchObject({ costMicrodollars: providerCostMicrodollars, creditsCharged: 400, retailMicrodollars: 400_000 });
    expect(await t.mutation(internal.credits.debitCredits, { ...args, providerCostMicrodollars: 99 })).toEqual(result);
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(600);
  });

  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1])("rejects invalid trusted provider expense %s", async (providerCostMicrodollars) => {
    const t = testAs("u1");
    await t.mutation(internal.credits.ensureUser, { userId: "u1" });
    await expect(t.mutation(internal.credits.debitCredits, {
      userId: "u1", model: "cheap-model", inputTokens: 1, outputTokens: 0, providerCostMicrodollars,
    })).rejects.toThrow("Invalid provider cost");
    expect((await t.query(internal.credits.getBalance, { userId: "u1" })).creditsRemaining).toBe(1000);
  });


  it("revokeTopupBySession is a no-op for an unknown session", async () => {
    const t = testAs("u1");
    const res = await t.mutation(internal.credits.revokeTopupBySession, { sessionId: "cs_nope" });
    expect(res.revoked).toBe(false);
    expect(res.reason).toBe("no-topup");
  });

  // ─── One-currency migration (audit §4) ────────────────────────────
  it("migrateToCreditsOnly strips pool, grace and cooldown fields and keeps credits", async () => {
    const t = testAs("u1");
    await t.run(async (ctx: any) => {
      await ctx.db.insert("userCredits", {
        userId: "legacy", planId: "starter", creditsRemaining: 1234, purchasedCredits: 500,
        anyBuildsRemaining: 7, cheapBuildsRemaining: 3, firstBuildCompletedAt: 1,
        activeBuilds: [{ sessionId: "s", at: Date.now(), cheap: true }],
        periodStart: 0, periodEnd: Date.now() + 1000, updatedAt: 0,
      });
      await ctx.db.insert("plans", {
        planId: "starter", name: "Indie", priceCents: 1200, monthlyCredits: 2000,
        anyModelBuilds: 30, cheapBuilds: 100, turnsIncluded: 30, bonusCredits: 2000, projectCooldownSeconds: 120,
        projectsTooltip: "A two-minute pause between starting new projects.",
      });
      await ctx.db.insert("platformLevers", { key: "main", cooldownSecondsByPlan: { free: 600 }, updatedAt: 0 });
      await ctx.db.insert("userRateState", { userId: "legacy", currentCooldownEndsAt: Date.now() + 60_000, updatedAt: 0 });
    });

    const first = await t.mutation(internal.credits.migrateToCreditsOnly, {});
    expect(first).toEqual({ accounts: 1, plans: 1, levers: 1, rateStates: 1 });

    const after = await t.run(async (ctx: any) => ({
      account: await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", "legacy")).unique(),
      plan: await ctx.db.query("plans").withIndex("by_planId", (q: any) => q.eq("planId", "starter")).unique(),
      levers: await ctx.db.query("platformLevers").first(),
      rate: await ctx.db.query("userRateState").first(),
    }));
    expect(after.account).toMatchObject({ creditsRemaining: 1234, purchasedCredits: 500 });
    for (const field of ["anyBuildsRemaining", "cheapBuildsRemaining", "firstBuildCompletedAt"]) {
      expect(after.account).not.toHaveProperty(field);
    }
    expect(after.account.activeBuilds[0]).not.toHaveProperty("cheap");
    expect(after.plan).toMatchObject({ monthlyCredits: 2000, priceCents: 1200 });
    for (const field of ["anyModelBuilds", "cheapBuilds", "turnsIncluded", "bonusCredits", "projectCooldownSeconds", "projectsTooltip"]) {
      expect(after.plan).not.toHaveProperty(field);
    }
    expect(after.levers).not.toHaveProperty("cooldownSecondsByPlan");
    expect(after.rate).not.toHaveProperty("currentCooldownEndsAt");

    expect(await t.mutation(internal.credits.migrateToCreditsOnly, {}))
      .toEqual({ accounts: 0, plans: 0, levers: 0, rateStates: 0 });
  });

  it("a new Free account can start its first build on the 1,000-credit grant alone", async () => {
    const t = testAs("u1");
    await seedPlansAndPricing(t);
    await t.mutation(internal.credits.ensureUser, { userId: "fresh" });
    const verdict = await t.mutation(internal.credits.reserveBuild, { userId: "fresh", modelId: "cheap-model", sessionId: "first" });
    expect(verdict).toMatchObject({ allowed: true, creditsRemaining: 1000 });
    expect(verdict).not.toHaveProperty("usedFirstBuildGrace");
  });
});
