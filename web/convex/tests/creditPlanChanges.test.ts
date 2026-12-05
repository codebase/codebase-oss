import { describe, it, expect } from "vitest";
import { internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

async function seed(t: ReturnType<typeof testAs>) {
  await t.mutation(internal.plans.seed as any, {});
}

async function row(t: ReturnType<typeof testAs>, userId: string) {
  return await t.run(async (ctx) =>
    ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", userId)).unique(),
  );
}

async function setRemaining(t: ReturnType<typeof testAs>, userId: string, patch: Record<string, unknown>) {
  await t.run(async (ctx) => {
    const r = await ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", userId)).unique();
    await ctx.db.patch(r!._id, patch as any);
  });
}

describe("plan changes mid-period", () => {
  it("Pro -> Builder -> Pro does not refill the balance or restart the period", async () => {
    const t = testAs("farm");
    await seed(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "farm", planId: "pro", billingCycle: "monthly", refill: true });
    const start = await row(t, "farm");
    expect(start!.creditsRemaining).toBe(25000);
    await setRemaining(t, "farm", { creditsRemaining: 100 });

    await t.mutation(internal.credits.upgradePlan, { userId: "farm", planId: "builder", billingCycle: "monthly" });
    expect((await row(t, "farm"))!.creditsRemaining).toBe(100);
    await t.mutation(internal.credits.upgradePlan, { userId: "farm", planId: "pro", billingCycle: "monthly" });

    const after = await row(t, "farm");
    expect(after!.planId).toBe("pro");
    expect(after!.creditsRemaining).toBe(100);
    expect(after!.periodEnd).toBe(start!.periodEnd);
    expect(after!.periodStart).toBe(start!.periodStart);
  });

  it("a mid-period upgrade adds only the grant difference and keeps the period", async () => {
    const t = testAs("upg");
    await seed(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "upg", planId: "builder", billingCycle: "monthly", refill: true });
    const start = await row(t, "upg");
    await setRemaining(t, "upg", { creditsRemaining: 3000 });

    await t.mutation(internal.credits.upgradePlan, { userId: "upg", planId: "pro", billingCycle: "monthly" });

    const after = await row(t, "upg");
    expect(after!.creditsRemaining).toBe(3000 + (25000 - 8000));
    expect(after!.periodEnd).toBe(start!.periodEnd);
  });

  it("a downgrade neither claws back nor adds credits", async () => {
    const t = testAs("down");
    await seed(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "down", planId: "pro", billingCycle: "monthly", refill: true });
    await setRemaining(t, "down", { creditsRemaining: 20000 });
    await t.mutation(internal.credits.upgradePlan, { userId: "down", planId: "starter", billingCycle: "monthly" });
    const after = await row(t, "down");
    expect(after!.planId).toBe("starter");
    expect(after!.creditsRemaining).toBe(20000);
  });

  it("a legacy row without a recorded period grant uses its current plan's grant as the baseline", async () => {
    const t = testAs("legacy");
    await seed(t);
    await t.mutation(internal.credits.ensureUser, { userId: "legacy" });
    await setRemaining(t, "legacy", { planId: "builder", creditsRemaining: 500 });
    await t.mutation(internal.credits.upgradePlan, { userId: "legacy", planId: "pro" });
    expect((await row(t, "legacy"))!.creditsRemaining).toBe(500 + 17000);
  });

  it("a new subscription (refill) grants the full plan and starts the Stripe period", async () => {
    const t = testAs("fresh");
    await seed(t);
    await t.mutation(internal.credits.ensureUser, { userId: "fresh" });
    await setRemaining(t, "fresh", { creditsRemaining: 0 });
    const periodStart = Date.now() - 1000;
    const periodEnd = periodStart + 31 * DAY_MS;
    await t.mutation(internal.credits.upgradePlan, {
      userId: "fresh", planId: "pro", billingCycle: "monthly", refill: true, periodStart, periodEnd,
    });
    const after = await row(t, "fresh");
    expect(after!.creditsRemaining).toBe(25000);
    expect(after!.periodStart).toBe(periodStart);
    expect(after!.periodEnd).toBe(periodEnd);
  });

  it("a plan change adopts Stripe's current period end when supplied", async () => {
    const t = testAs("adopt");
    await seed(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "adopt", planId: "builder", billingCycle: "monthly", refill: true });
    const periodEnd = Date.now() + 12 * DAY_MS;
    await t.mutation(internal.credits.upgradePlan, { userId: "adopt", planId: "pro", billingCycle: "monthly", periodEnd });
    expect((await row(t, "adopt"))!.periodEnd).toBe(periodEnd);
  });

  it("renewal resets the period grant so the next upgrade adds the difference again", async () => {
    const t = testAs("renew");
    await seed(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "renew", planId: "pro", billingCycle: "monthly", refill: true });
    await t.mutation(internal.credits.upgradePlan, { userId: "renew", planId: "builder", billingCycle: "monthly" });
    const periodEnd = Date.now() + 30 * DAY_MS;
    await t.mutation(internal.credits.resetPeriod, { userId: "renew", periodEnd });
    const renewed = await row(t, "renew");
    expect(renewed!.creditsRemaining).toBe(8000);
    expect(renewed!.periodEnd).toBe(periodEnd);
    await t.mutation(internal.credits.upgradePlan, { userId: "renew", planId: "pro", billingCycle: "monthly" });
    expect((await row(t, "renew"))!.creditsRemaining).toBe(25000);
  });
});
