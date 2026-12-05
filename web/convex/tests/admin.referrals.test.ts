import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, seedFounderWithBase, testAs } from "./auth.helpers";

const DAY = 24 * 60 * 60 * 1000;

async function userId(t: any, externalId: string) {
  return await t.run(async (ctx: any) => {
    const u = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q: any) => q.eq("externalId", externalId))
      .unique();
    return u._id;
  });
}

const baseConfig = {
  conversionReward: 500,
  hostingReward: 1000,
  attributionWindowDays: 30,
  dailyRewardCapPerReferrer: 50_000,
  reason: "test",
};

describe("admin.referrals guards", () => {
  it("rejects non-admin callers on every read", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    for (const fn of [
      api.admin.referrals.overview,
      api.admin.referrals.config,
      api.admin.referrals.fraudQueue,
      api.admin.referrals.rewards,
    ]) {
      await expect(t.query(fn as any, { callerExternalId: "ext-user" })).rejects.toThrow(
        /forbidden/,
      );
    }
  });

  it("requires founder — not merely admin — to change reward rates", async () => {
    const { base, asFounder } = await seedFounderWithBase("ext-founder");
    const asAdmin = base.withIdentity({ subject: "ext-admin" });
    await asAdmin.mutation(api.users.getOrCreate, {
      externalId: "ext-admin",
      email: "a@test.com",
    });
    await asFounder.mutation(api.admin.auth.assignRole, {
      targetExternalId: "ext-admin",
      role: "admin",
    });

    await expect(
      asAdmin.mutation(api.admin.referrals.updateConfig as any, {
        callerExternalId: "ext-admin",
        ...baseConfig,
      }),
    ).rejects.toThrow(/founder role required/);
  });
});

describe("admin.referrals.updateConfig", () => {
  it("seeds the singleton on first save and audits the change", async () => {
    const t = await seedFounder("ext-admin");
    await t.mutation(api.admin.referrals.updateConfig as any, {
      callerExternalId: "ext-admin",
      ...baseConfig,
      conversionReward: 750,
      reason: "match competitor payout",
    });

    const cfg = (await t.query(api.admin.referrals.config as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(cfg.seeded).toBe(true);
    expect(cfg.conversionReward).toBe(750);
    // Tiers fall back to the in-code defaults rather than being wiped.
    expect(cfg.tiers.length).toBeGreaterThan(0);

    const audit = await t.run(async (ctx: any) =>
      ctx.db.query("adminAuditLog").collect(),
    );
    const entry = audit.find((a: any) => a.action === "referrals.config.update");
    expect(entry.reason).toBe("match competitor payout");
    expect(entry.before).toBeNull();
    expect(entry.after.conversionReward).toBe(750);
  });

  it("rejects a blank reason and out-of-range attribution windows", async () => {
    const t = await seedFounder("ext-admin");
    await expect(
      t.mutation(api.admin.referrals.updateConfig as any, {
        callerExternalId: "ext-admin",
        ...baseConfig,
        reason: "  ",
      }),
    ).rejects.toThrow(/reason required/);

    await expect(
      t.mutation(api.admin.referrals.updateConfig as any, {
        callerExternalId: "ext-admin",
        ...baseConfig,
        attributionWindowDays: 400,
      }),
    ).rejects.toThrow(/between 1 and 365/);

    await expect(
      t.mutation(api.admin.referrals.updateConfig as any, {
        callerExternalId: "ext-admin",
        ...baseConfig,
        conversionReward: -1,
      }),
    ).rejects.toThrow(/non-negative/);

    // The same typo ceiling the per-influencer deal form enforces. A stray
    // zero on the global row mints at the wrong rate for every referrer.
    await expect(
      t.mutation(api.admin.referrals.updateConfig as any, {
        callerExternalId: "ext-admin",
        ...baseConfig,
        conversionReward: 10_000_001,
      }),
    ).rejects.toThrow(/10000000 or fewer credits/);

    await expect(
      t.mutation(api.admin.referrals.updateConfig as any, {
        callerExternalId: "ext-admin",
        ...baseConfig,
        hostingReward: 12.5,
      }),
    ).rejects.toThrow(/whole number/);
  });

  it("still accepts a rate at the ceiling", async () => {
    const t = await seedFounder("ext-admin");
    await t.mutation(api.admin.referrals.updateConfig as any, {
      callerExternalId: "ext-admin",
      ...baseConfig,
      conversionReward: 10_000_000,
    });
    const config = await t.query(api.admin.referrals.config, {
      callerExternalId: "ext-admin",
    });
    expect(config.conversionReward).toBe(10_000_000);
  });
});

describe("admin.referrals.fraudQueue", () => {
  it("returns pending flags with the credits at stake for that referrer", async () => {
    const t = await seedFounder("ext-admin");
    const uid = await userId(t, "ext-admin");

    await t.run(async (ctx: any) => {
      await ctx.db.insert("fraudFlags", {
        userId: uid,
        reason: "self-referral",
        status: "pending",
        details: { matchedEmail: "x@y.com" },
        flaggedAt: Date.now(),
      });
      await ctx.db.insert("referralRewards", {
        referrerId: uid,
        rewardType: "conversion",
        creditsGranted: 500,
        idempotencyKey: "k1",
        grantedAt: Date.now(),
      });
      await ctx.db.insert("referralRewards", {
        referrerId: uid,
        rewardType: "conversion",
        creditsGranted: 500,
        idempotencyKey: "k2",
        grantedAt: Date.now(),
      });
    });

    const queue = (await t.query(api.admin.referrals.fraudQueue as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(queue.rows).toHaveLength(1);
    expect(queue.rows[0].reason).toBe("self-referral");
    expect(queue.rows[0].creditsAtStake).toBe(1000);
    expect(queue.rows[0].rewardCount).toBe(2);
    expect(queue.counts["self-referral"]).toBe(1);
  });
});

describe("admin.referrals.reviewFlag", () => {
  it("records the decision, audits it, and is idempotent", async () => {
    const t = await seedFounder("ext-admin");
    const uid = await userId(t, "ext-admin");
    const flagId = await t.run(async (ctx: any) =>
      ctx.db.insert("fraudFlags", {
        userId: uid,
        reason: "reward-velocity",
        status: "pending",
        flaggedAt: Date.now(),
      }),
    );

    const args = {
      callerExternalId: "ext-admin",
      flagId,
      decision: "approved" as const,
      reason: "confirmed duplicate signups from one device",
    };
    const first = (await t.mutation(api.admin.referrals.reviewFlag as any, args)) as any;
    const second = (await t.mutation(api.admin.referrals.reviewFlag as any, args)) as any;

    expect(first.alreadyReviewed).toBe(false);
    expect(second.alreadyReviewed).toBe(true);

    const audit = await t.run(async (ctx: any) =>
      ctx.db.query("adminAuditLog").collect(),
    );
    const entries = audit.filter((a: any) => a.targetType === "fraudFlag");
    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe("referrals.fraud.approved");
    expect(entries[0].before.status).toBe("pending");
  });
});

describe("admin.referrals.rewards", () => {
  it("classifies rewards into vesting / due / paid and totals them", async () => {
    const t = await seedFounder("ext-admin");
    const uid = await userId(t, "ext-admin");
    const now = Date.now();

    await t.run(async (ctx: any) => {
      await ctx.db.insert("referralRewards", {
        referrerId: uid, rewardType: "conversion", creditsGranted: 100,
        idempotencyKey: "v", grantedAt: now, deferredUntil: now + 10 * DAY,
      });
      await ctx.db.insert("referralRewards", {
        referrerId: uid, rewardType: "conversion", creditsGranted: 200,
        idempotencyKey: "d", grantedAt: now, deferredUntil: now - DAY,
      });
      await ctx.db.insert("referralRewards", {
        referrerId: uid, rewardType: "hosting", creditsGranted: 400,
        idempotencyKey: "p", grantedAt: now, paidOut: true,
      });
      await ctx.db.insert("referralRewards", {
        referrerId: uid, rewardType: "conversion_reversal", creditsGranted: -50,
        idempotencyKey: "r", grantedAt: now,
      });
    });

    const all = (await t.query(api.admin.referrals.rewards as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(all.totals).toEqual({ vesting: 100, due: 200, paid: 400, reversed: 50 });

    // A clawback must not appear under "due" — that is the number an operator
    // reads as "about to be paid out".
    const due = (await t.query(api.admin.referrals.rewards as any, {
      callerExternalId: "ext-admin",
      filter: "due",
    })) as any;
    expect(due.rows.map((r: any) => r.creditsGranted)).toEqual([200]);

    const reversed = (await t.query(api.admin.referrals.rewards as any, {
      callerExternalId: "ext-admin",
      filter: "reversed",
    })) as any;
    expect(reversed.rows.map((r: any) => r.creditsGranted)).toEqual([-50]);
  });
});
