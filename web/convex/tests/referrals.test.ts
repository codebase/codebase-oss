import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs, testAnon } from "./auth.helpers";

// Helper: create a user and return the Convex doc id
async function createUser(t: ReturnType<typeof testAs>, externalId: string) {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("users", {
      externalId,
      email: `${externalId}@test.com`,
      name: externalId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as any);
  });
}

// Helper: give a user credits so applyCredits has a row to patch
async function seedCredits(t: ReturnType<typeof testAs>, userId: string) {
  await t.run(async (ctx) => {
    await ctx.db.insert("userCredits", {
      userId,
      planId: "starter",
      creditsRemaining: 1000,
      periodStart: Date.now(),
      periodEnd: Date.now() + 30 * 24 * 60 * 60 * 1000,
      updatedAt: Date.now(),
    });
  });
}

describe("referrals", () => {
  // ─── generateCode ────────────────────────────────────────────────
  it("generateCode creates a code for a user", async () => {
    const t = testAs("referrer1");
    const uid = await createUser(t, "referrer1");
    const result = await t.mutation(internal.referrals.generateCode, { userId: uid, customCode: "mycode-123" });
    expect(result.code).toBe("mycode-123");
    expect(result.id).toBeTruthy();
  });

  it("generateCode rejects denylisted codes", async () => {
    const t = testAs("referrer2");
    const uid = await createUser(t, "referrer2");
    await expect(
      t.mutation(internal.referrals.generateCode, { userId: uid, customCode: "admin" }),
    ).rejects.toThrow();
  });

  // ─── trackClick ──────────────────────────────────────────────────
  it("trackClick records a click event and deduplicates within 24h", async () => {
    const t = testAs("referrer3");
    const uid = await createUser(t, "referrer3");
    await t.mutation(internal.referrals.generateCode, { userId: uid });

    const stats = await t.query(api.referrals.getMyStats, { userId: uid });
    const code = stats.code!;

    const r1 = await t.mutation(api.referrals.trackClick, { code, anonId: "anon1" });
    expect(r1.tracked).toBe(true);

    // Same anonId within 24h → deduped
    const r2 = await t.mutation(api.referrals.trackClick, { code, anonId: "anon1" });
    expect(r2.tracked).toBe(false);

    // Different anonId → tracked
    const r3 = await t.mutation(api.referrals.trackClick, { code, anonId: "anon2" });
    expect(r3.tracked).toBe(true);
  });

  // ─── attributeSignup ────────────────────────────────────────────
  it("attributeSignup stamps invitedByUserId on the referee", async () => {
    const t = testAs("ref-signup-referrer");
    const referrerId = await createUser(t, "ref-signup-referrer");
    const refereeId = await createUser(t, "ref-signup-referee");

    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "signup-1" });
    // Plant a click so the attribution window check has a recent event
    await t.mutation(api.referrals.trackClick, { code: "signup-1", anonId: "a1" });

    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "signup-1",
    });

    const referee = await t.run(async (ctx) => ctx.db.get(refereeId));
    expect(referee?.invitedByUserId).toBe(referrerId);
    expect(referee?.invitedViaCode).toBe("signup-1");
  });

  it("attributeSignup blocks self-referral", async () => {
    const t = testAs("self-ref");
    const uid = await createUser(t, "self-ref");
    await t.mutation(internal.referrals.generateCode, { userId: uid, customCode: "selfcode-1" });
    await t.mutation(api.referrals.trackClick, { code: "selfcode-1", anonId: "a1" });

    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: uid,
      referralCode: "selfcode-1",
    });

    // Should NOT have been attributed
    const user = await t.run(async (ctx) => ctx.db.get(uid));
    expect(user?.invitedByUserId).toBeUndefined();
  });

  it("attributeSignup is idempotent — second call is a no-op", async () => {
    const t = testAs("idem-referrer");
    const referrerId = await createUser(t, "idem-referrer");
    const refereeId = await createUser(t, "idem-referee");
    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "idemcode-1" });
    await t.mutation(api.referrals.trackClick, { code: "idemcode-1", anonId: "a1" });

    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "idemcode-1",
    });
    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "idemcode-1",
    });

    // Should have exactly 1 signup event
    const events = await t.run(async (ctx) =>
      ctx.db.query("referralEvents")
        .filter((q: any) => q.and(
          q.eq(q.field("refereeId"), refereeId),
          q.eq(q.field("eventType"), "signup"),
        ))
        .collect(),
    );
    expect(events).toHaveLength(1);
  });

  // ─── attributeConversion ────────────────────────────────────────
  it("attributeConversion creates a deferred reward (Net 30)", async () => {
    const t = testAs("conv-referrer");
    const referrerId = await createUser(t, "conv-referrer");
    const refereeId = await createUser(t, "conv-referee");
    await seedCredits(t, "conv-referrer");

    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "convcode-1" });
    await t.mutation(api.referrals.trackClick, { code: "convcode-1", anonId: "a1" });
    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "convcode-1",
    });

    await t.mutation(internal.referrals.attributeConversion as any, {
      refereeId,
      planId: "starter",
    });

    // Should have a deferred reward
    const rewards = await t.run(async (ctx) =>
      ctx.db.query("referralRewards")
        .withIndex("by_referrer", (q: any) => q.eq("referrerId", referrerId))
        .collect(),
    );
    expect(rewards).toHaveLength(1);
    expect(rewards[0].rewardType).toBe("conversion");
    expect(rewards[0].paidOut).toBe(false);
    expect(rewards[0].deferredUntil).toBeTypeOf("number");
    expect(rewards[0].deferredUntil!).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);

    // Credits should NOT have been applied yet (deferred)
    const credits = await t.run(async (ctx) =>
      ctx.db.query("userCredits")
        .withIndex("by_userId", (q: any) => q.eq("userId", "conv-referrer"))
        .unique(),
    );
    expect(credits?.creditsRemaining).toBe(1000); // unchanged
  });

  it("attributeConversion is idempotent", async () => {
    const t = testAs("conv-idem-referrer");
    const referrerId = await createUser(t, "conv-idem-referrer");
    const refereeId = await createUser(t, "conv-idem-referee");
    await seedCredits(t, "conv-idem-referrer");

    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "convidem-1" });
    await t.mutation(api.referrals.trackClick, { code: "convidem-1", anonId: "a1" });
    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "convidem-1",
    });

    await t.mutation(internal.referrals.attributeConversion as any, { refereeId, planId: "starter" });
    await t.mutation(internal.referrals.attributeConversion as any, { refereeId, planId: "starter" });

    const rewards = await t.run(async (ctx) =>
      ctx.db.query("referralRewards")
        .withIndex("by_referrer", (q: any) => q.eq("referrerId", referrerId))
        .filter((q: any) => q.eq(q.field("rewardType"), "conversion"))
        .collect(),
    );
    expect(rewards).toHaveLength(1);
  });

  // ─── per-influencer terms ────────────────────────────────────────
  it("attributeConversion spends the influencer's negotiated reward and vesting", async () => {
    const t = testAs("terms-referrer");
    const referrerId = await createUser(t, "terms-referrer");
    const refereeId = await createUser(t, "terms-referee");
    await seedCredits(t, "terms-referrer");
    await t.run(async (ctx) => {
      await ctx.db.patch(referrerId, {
        influencerTerms: { conversionReward: 2500, vestingDays: 7 },
      } as any);
    });

    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "terms-1" });
    await t.mutation(api.referrals.trackClick, { code: "terms-1", anonId: "a1" });
    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "terms-1",
    });
    await t.mutation(internal.referrals.attributeConversion as any, {
      refereeId,
      planId: "starter",
    });

    const reward = await t.run(async (ctx) =>
      ctx.db.query("referralRewards")
        .withIndex("by_referrer", (q: any) => q.eq("referrerId", referrerId))
        .filter((q: any) => q.eq(q.field("rewardType"), "conversion"))
        .unique(),
    );
    expect(reward!.creditsGranted).toBe(2500);
    // 7-day vesting, not the Net-30 default.
    expect(reward!.deferredUntil!).toBeLessThan(Date.now() + 8 * 24 * 60 * 60 * 1000);
    expect(reward!.deferredUntil!).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
  });

  it("attributeHostingActivation spends the influencer's hosting override", async () => {
    const t = testAs("terms-host-referrer");
    const referrerId = await createUser(t, "terms-host-referrer");
    const refereeId = await createUser(t, "terms-host-referee");
    await t.run(async (ctx) => {
      await ctx.db.patch(referrerId, { influencerTerms: { hostingReward: 4000 } } as any);
    });

    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "terms-2" });
    await t.mutation(api.referrals.trackClick, { code: "terms-2", anonId: "a1" });
    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "terms-2",
    });
    await t.mutation(internal.referrals.attributeHostingActivation as any, {
      refereeId,
      projectId: "proj-1",
    });

    const reward = await t.run(async (ctx) =>
      ctx.db.query("referralRewards")
        .withIndex("by_referrer", (q: any) => q.eq("referrerId", referrerId))
        .filter((q: any) => q.eq(q.field("rewardType"), "hosting"))
        .unique(),
    );
    expect(reward!.creditsGranted).toBe(4000);
  });

  it("a referrer with no terms still gets the global config numbers", async () => {
    const t = testAs("noterms-referrer");
    const referrerId = await createUser(t, "noterms-referrer");
    const refereeId = await createUser(t, "noterms-referee");
    await seedCredits(t, "noterms-referrer");

    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "noterms-1" });
    await t.mutation(api.referrals.trackClick, { code: "noterms-1", anonId: "a1" });
    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "noterms-1",
    });
    await t.mutation(internal.referrals.attributeConversion as any, {
      refereeId,
      planId: "starter",
    });

    const reward = await t.run(async (ctx) =>
      ctx.db.query("referralRewards")
        .withIndex("by_referrer", (q: any) => q.eq("referrerId", referrerId))
        .filter((q: any) => q.eq(q.field("rewardType"), "conversion"))
        .unique(),
    );
    expect(reward!.creditsGranted).toBe(500);
    expect(reward!.deferredUntil!).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
  });

  it("a narrowed attribution window drops a stale signup", async () => {
    const t = testAs("window-referrer");
    const referrerId = await createUser(t, "window-referrer");
    const refereeId = await createUser(t, "window-referee");
    await t.run(async (ctx) => {
      await ctx.db.patch(referrerId, { influencerTerms: { attributionWindowDays: 1 } } as any);
    });

    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "window-1" });
    // A click two days old — inside the global 30-day window, outside this
    // influencer's negotiated one-day window.
    await t.run(async (ctx) => {
      await ctx.db.insert("referralEvents", {
        code: "window-1",
        referrerId,
        anonId: "stale",
        eventType: "click",
        timestamp: Date.now() - 2 * 24 * 60 * 60 * 1000,
      });
    });

    await t.mutation(internal.referrals.attributeSignup as any, {
      newUserId: refereeId,
      referralCode: "window-1",
    });

    const referee = await t.run(async (ctx) => ctx.db.get(refereeId));
    expect(referee?.invitedByUserId).toBeUndefined();
  });

  // ─── checkAndGrantTiers ──────────────────────────────────────────
  it("checkAndGrantTiers grants missing tier bonuses as deferred", async () => {
    const t = testAs("tier-referrer");
    const referrerId = await createUser(t, "tier-referrer");
    await seedCredits(t, "tier-referrer");
    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "tiercode-1" });

    // Simulate 2 distinct conversions by inserting events directly
    for (let i = 0; i < 2; i++) {
      const refereeId = await createUser(t, `tier-referee-${i}`);
      await t.run(async (ctx) => {
        await ctx.db.insert("referralEvents", {
          code: "tiercode-1",
          referrerId,
          refereeId,
          eventType: "conversion",
          timestamp: Date.now(),
        });
      });
    }

    await t.mutation(internal.referrals.checkAndGrantTiers as any, { referrerId });

    const tierRewards = await t.run(async (ctx) =>
      ctx.db.query("referralRewards")
        .withIndex("by_referrer", (q: any) => q.eq("referrerId", referrerId))
        .filter((q: any) => q.eq(q.field("rewardType"), "tier_bonus"))
        .collect(),
    );
    // Should have tier 1 (threshold=1) bonus
    expect(tierRewards.length).toBeGreaterThanOrEqual(1);
    expect(tierRewards[0].paidOut).toBe(false);
    expect(tierRewards[0].deferredUntil).toBeTypeOf("number");
  });

  // ─── fraudSweep ──────────────────────────────────────────────────
  it("fraudSweep flags anon-cluster velocity", async () => {
    const t = testAs("fraud-referrer");
    const referrerId = await createUser(t, "fraud-referrer");
    await t.mutation(internal.referrals.generateCode, { userId: referrerId, customCode: "fraudcode-1" });

    // Insert 6 clicks from same anonId in the last hour
    for (let i = 0; i < 6; i++) {
      await t.run(async (ctx) => {
        await ctx.db.insert("referralEvents", {
          code: "fraudcode-1",
          referrerId,
          anonId: "suspicious-anon",
          eventType: "click",
          timestamp: Date.now() - i * 60_000,
        });
      });
    }

    await t.mutation(internal.referrals.fraudSweep as any, {});

    const flags = await t.run(async (ctx) =>
      ctx.db.query("fraudFlags")
        .withIndex("by_userId", (q: any) => q.eq("userId", referrerId))
        .collect(),
    );
    expect(flags.length).toBeGreaterThanOrEqual(1);
    expect(flags[0].reason).toBe("anon-cluster-velocity");
  });

  // ─── getPublicConfig ─────────────────────────────────────────────
  it("getPublicConfig returns tier definitions and vesting info", async () => {
    const t = testAnon();
    const config = await t.query(api.referrals.getPublicConfig, {});
    expect(config.tiers).toBeInstanceOf(Array);
    expect(config.tiers.length).toBeGreaterThanOrEqual(1);
    expect(config.vestingDays).toBe(30);
    expect(config.conversionReward).toBeTypeOf("number");
  });
});
