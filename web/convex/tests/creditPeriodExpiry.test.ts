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

describe("period expiry", () => {
  it("does not self-refill a lapsed monthly paid plan on build; Stripe renewal owns it", async () => {
    const t = testAs("paid-lapsed");
    await seed(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "paid-lapsed", planId: "pro", billingCycle: "monthly", refill: true });
    await setRemaining(t, "paid-lapsed", { periodEnd: Date.now() - 1000 });
    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: "paid-lapsed", modelId: "any" });
    expect(verdict.needsReset).toBeUndefined();
    const reserved = await t.mutation(internal.credits.reserveBuild, { userId: "paid-lapsed", modelId: "any", sessionId: "s1" });
    expect(reserved.needsReset).toBeUndefined();
  });

  it("still auto-resets a lapsed free plan", async () => {
    const t = testAs("free-lapsed");
    await seed(t);
    await t.mutation(internal.credits.ensureUser, { userId: "free-lapsed" });
    await setRemaining(t, "free-lapsed", { periodEnd: Date.now() - 1000 });
    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: "free-lapsed", modelId: "any" });
    expect(verdict.needsReset).toBe(true);
  });

  it("still auto-resets an annual plan monthly, since Stripe renews it only yearly", async () => {
    const t = testAs("annual-lapsed");
    await seed(t);
    await t.mutation(internal.credits.upgradePlan, { userId: "annual-lapsed", planId: "pro", billingCycle: "annual", refill: true });
    await setRemaining(t, "annual-lapsed", { periodEnd: Date.now() - 1000 });
    const verdict = await t.query(internal.credits.checkBuildAllowed, { userId: "annual-lapsed", modelId: "any" });
    expect(verdict.needsReset).toBe(true);
  });

  it("an annual plan keeps its 30-day grant period rather than Stripe's yearly one", async () => {
    const t = testAs("annual-period");
    await seed(t);
    const yearEnd = Date.now() + 365 * DAY_MS;
    await t.mutation(internal.credits.upgradePlan, {
      userId: "annual-period", planId: "pro", billingCycle: "annual", refill: true, periodEnd: yearEnd,
    });
    const r = await row(t, "annual-period");
    expect(r!.periodEnd).toBeLessThan(Date.now() + 31 * DAY_MS);
  });
});
