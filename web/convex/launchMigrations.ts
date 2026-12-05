import { internalMutation } from "./_generated/server";

const LEGACY_FOUNDER_TITLE = "Founder promo";
const LEGACY_FOUNDER_COPY =
  "Early adopters get 40-50% off every paid plan, locked in for the lifetime of your subscription.";
const LEGACY_ANNUAL_COPY = new Set([
  "Save 25% + 20% more turns & credits with annual",
  "Save about 25% + get 20% more successful builds & credits with annual",
]);

// One currency (audit §4): turn/build-allowance bullets are dropped (null);
// credit bullets become the canonical "N credits a month — about M builds".
const FEATURE_COPY: Record<string, string | null> = {
  "5 turns + 50 credits, any model": null,
  "30 turns/mo — any model": null,
  "100 turns/mo — any model": null,
  "Unlimited open-weight turns": null,
  "5 successful builds + 50 metered credits": null,
  "30 successful builds/mo — any model": null,
  "100 successful builds/mo — any model": null,
  "Unlimited successful builds": null,
  "Finish your first build on us": null,
  "1,000 credits a month — about 7 builds — plus 5 any-model and 15 fast turns": "1,000 credits a month",
  "2,000 bonus credits after that": "2,000 credits a month",
  "2,000 metered credits for model usage": "2,000 credits a month",
  "8,000 bonus credits after that": "8,000 credits a month",
  "8,000 metered credits for model usage": "8,000 credits a month",
  "25,000 credits for corporate models": "25,000 credits a month",
  "25,000 metered credits for model usage": "25,000 credits a month",
};

/** Idempotent production data cleanup for the public launch UX. */
export const applyUxSanity = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let pricingChanged = false;
    let plansChanged = 0;
    let launchModeChanged = false;

    const pricing = await ctx.db
      .query("pricingConfig")
      .withIndex("by_singleton", (q) => q.eq("singleton", "default"))
      .unique();
    if (pricing) {
      const patch: Record<string, unknown> = {};
      if (LEGACY_ANNUAL_COPY.has(pricing.annualDiscountCopy)) {
        patch.annualDiscountCopy = "Save about 25% + get 20% more credits with annual";
      }
      if (pricing.founderBannerTitle === LEGACY_FOUNDER_TITLE) {
        patch.founderBannerTitle = "Beta pricing";
      }
      if (pricing.founderBannerCopy === LEGACY_FOUNDER_COPY) {
        patch.founderBannerCopy =
          "Introductory pricing is applied automatically at checkout. No promo code or annual commitment required.";
      }
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(pricing._id, {
          ...patch,
          updatedAt: now,
          updatedBy: "launch-ux-migration",
        });
        pricingChanged = true;
      }
    }

    for (const plan of await ctx.db.query("plans").collect()) {
      if (!plan.features?.length) continue;
      let changed = false;
      const features = plan.features.flatMap((feature) => {
        if (!(feature.label in FEATURE_COPY)) return [feature];
        changed = true;
        const label = FEATURE_COPY[feature.label];
        return label ? [{ ...feature, label }] : [];
      });
      if (changed) {
        await ctx.db.patch(plan._id, {
          features,
          updatedAt: now,
          updatedBy: "launch-ux-migration",
        });
        plansChanged += 1;
      }
    }

    const settings = await ctx.db
      .query("platformSettings")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    if (settings?.launchMode === "invite-only") {
      await ctx.db.patch(settings._id, {
        launchMode: "open",
        updatedAt: now,
        updatedBy: "launch-ux-migration",
      });
      launchModeChanged = true;
    }

    return { pricingChanged, plansChanged, launchModeChanged };
  },
});
