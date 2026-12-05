import { describe, it, expect } from "vitest";
import { internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedReferrer(t: ReturnType<typeof testAs>, externalId: string, withCredits = true) {
  return await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", {
      externalId,
      email: `${externalId}@test.com`,
      name: externalId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as any);
    if (withCredits) {
      await ctx.db.insert("userCredits", {
        userId: externalId,
        planId: "starter",
        creditsRemaining: 1000,
        purchasedCredits: 0,
        periodStart: Date.now(),
        periodEnd: Date.now() + 30 * DAY_MS,
        updatedAt: Date.now(),
      });
    }
    return id;
  });
}

async function seedMaturedReward(t: ReturnType<typeof testAs>, referrerId: any, credits: number, extra: any = {}) {
  return await t.run(async (ctx) =>
    ctx.db.insert("referralRewards", {
      referrerId,
      rewardType: "conversion",
      creditsGranted: credits,
      idempotencyKey: `k-${Math.random()}`,
      deferredUntil: Date.now() - 1000,
      paidOut: false,
      grantedAt: Date.now() - 31 * DAY_MS,
      ...extra,
    }),
  );
}

async function creditsOf(t: ReturnType<typeof testAs>, externalId: string) {
  return await t.run(async (ctx) =>
    ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", externalId)).unique(),
  );
}

describe("referral payouts", () => {
  it("credits the referrer's externalId account into the non-expiring pool", async () => {
    const t = testAs("payout-ref");
    const referrerId = await seedReferrer(t, "payout-ref");
    const rewardId = await seedMaturedReward(t, referrerId, 300);

    await t.mutation(internal.referrals.processTierPayouts, {});

    const row = await creditsOf(t, "payout-ref");
    expect(row!.purchasedCredits).toBe(300);
    expect(row!.creditsRemaining).toBe(1000);
    const reward = await t.run(async (ctx) => ctx.db.get(rewardId));
    expect(reward!.paidOut).toBe(true);
    expect(reward!.creditAppliedAt).toBeTypeOf("number");
  });

  it("creates the referrer's credit account instead of marking an unapplied payout paid", async () => {
    const t = testAs("payout-nocredits");
    const referrerId = await seedReferrer(t, "payout-nocredits", false);
    const rewardId = await seedMaturedReward(t, referrerId, 200);

    await t.mutation(internal.referrals.processTierPayouts, {});

    const row = await creditsOf(t, "payout-nocredits");
    expect(row!.purchasedCredits).toBe(200);
    const reward = await t.run(async (ctx) => ctx.db.get(rewardId));
    expect(reward!.paidOut).toBe(true);
  });

  it("leaves a reward unpaid when the referrer user no longer exists", async () => {
    const t = testAs("payout-gone");
    const referrerId = await seedReferrer(t, "payout-gone", false);
    const rewardId = await seedMaturedReward(t, referrerId, 200);
    await t.run(async (ctx) => ctx.db.delete(referrerId));

    await t.mutation(internal.referrals.processTierPayouts, {});

    const reward = await t.run(async (ctx) => ctx.db.get(rewardId));
    expect(reward!.paidOut).toBe(false);
  });

  it("lists legacy rewards marked paid whose credit was never applied, for founder backfill", async () => {
    const t = testAs("payout-legacy");
    const referrerId = await seedReferrer(t, "payout-legacy");
    // Legacy: paidOut true but the credit silently no-op'd (no creditAppliedAt).
    await seedMaturedReward(t, referrerId, 150, { paidOut: true });
    await seedMaturedReward(t, referrerId, 999, { paidOut: true, creditAppliedAt: Date.now() });
    await seedMaturedReward(t, referrerId, 50, { rewardType: "conversion_reversal", paidOut: true });

    const report = await t.query(internal.referrals.listUnappliedPaidRewards, {});
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ externalId: "payout-legacy", creditsGranted: 150 });
    expect(report.totalCredits).toBe(150);
    // Reporting never mutates balances.
    expect((await creditsOf(t, "payout-legacy"))!.purchasedCredits).toBe(0);
  });

  it("pays a matured reward even behind many already-paid ones", async () => {
    const t = testAs("payout-many");
    const referrerId = await seedReferrer(t, "payout-many");
    for (let i = 0; i < 120; i++) {
      await seedMaturedReward(t, referrerId, 1, { paidOut: true, creditAppliedAt: Date.now(), deferredUntil: Date.now() - 10 * DAY_MS });
    }
    const rewardId = await seedMaturedReward(t, referrerId, 5);
    await t.mutation(internal.referrals.processTierPayouts, {});
    const reward = await t.run(async (ctx) => ctx.db.get(rewardId));
    expect(reward!.paidOut).toBe(true);
  });

  it("counts today's payouts toward the daily cap by when they were paid, not granted", async () => {
    const t = testAs("payout-cap");
    const referrerId = await seedReferrer(t, "payout-cap");
    // Paid out an hour ago; granted (and vested) a month before that.
    await seedMaturedReward(t, referrerId, 49_900, { paidOut: true, creditAppliedAt: Date.now() - 60 * 60 * 1000 });
    const rewardId = await seedMaturedReward(t, referrerId, 500);

    await t.mutation(internal.referrals.processTierPayouts, {});

    const reward = await t.run(async (ctx) => ctx.db.get(rewardId));
    expect(reward!.paidOut).toBe(false);
    expect(reward!.deferredUntil!).toBeGreaterThan(Date.now());
  });
});
