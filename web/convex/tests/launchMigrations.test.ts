import { describe, expect, it } from "vitest";
import { api, internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

describe("launchMigrations.applyUxSanity", () => {
  it("opens launch access and removes stale pricing language idempotently", async () => {
    const t = testAnon();
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(internal.plans.seedPricingDefaults as any, {});

    await t.run(async (ctx) => {
      await ctx.db.insert("platformSettings", {
        key: "main",
        launchMode: "invite-only",
        invitesPerUser: 3,
        updatedAt: Date.now(),
      });
      const pricing = await ctx.db
        .query("pricingConfig")
        .withIndex("by_singleton", (q) => q.eq("singleton", "default"))
        .unique();
      await ctx.db.patch(pricing!._id, {
        annualDiscountCopy: "Save 25% + 20% more turns & credits with annual",
        founderBannerTitle: "Founder promo",
        founderBannerCopy:
          "Early adopters get 40-50% off every paid plan, locked in for the lifetime of your subscription.",
      });
      const starter = await ctx.db
        .query("plans")
        .withIndex("by_planId", (q) => q.eq("planId", "starter"))
        .unique();
      await ctx.db.patch(starter!._id, {
        features: [
          { label: "30 turns/mo — any model" },
          { label: "2,000 bonus credits after that" },
        ],
      });
    });

    const first = await t.mutation(internal.launchMigrations.applyUxSanity as any, {}) as any;
    expect(first).toEqual({ pricingChanged: true, plansChanged: 1, launchModeChanged: true });
    expect(await t.query(api.invites.getLaunchMode, {})).toMatchObject({ launchMode: "open" });
    const pricing = await t.query(api.admin.pricingConfig.getPublic as any, {}) as any;
    expect(pricing.founderBannerTitle).toBe("Beta pricing");
    expect(pricing.annualDiscountCopy).toBe("Save about 25% + get 20% more credits with annual");
    const starter = await t.query(api.plans.get, { planId: "starter" }) as any;
    // The turn bullet is dropped; the credit bullet states credits and builds.
    expect(starter.features.map((feature: any) => feature.label)).toEqual([
      "2,000 credits a month",
    ]);

    const second = await t.mutation(internal.launchMigrations.applyUxSanity as any, {}) as any;
    expect(second).toEqual({ pricingChanged: false, plansChanged: 0, launchModeChanged: false });
  });
});
