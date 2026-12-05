/**
 * Pricing singleton config + FAQ CRUD. Drives the non-per-tier parts of
 * the public /pricing page: promo code, annual bonus %, hero / banner
 * copy, and the FAQ accordion.
 *
 * The config is modelled as a table for reactivity + audit-log uniformity
 * but is always read/written by a singleton key ("default").
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireAdminActor } from "./auth";
import { writeAudit } from "./audit";

const SINGLETON = "default";
const LEGACY_FOUNDER_TITLE = "Founder promo";
const LEGACY_FOUNDER_COPY =
  "Early adopters get 40-50% off every paid plan, locked in for the lifetime of your subscription.";
const LEGACY_ANNUAL_COPY = "Save 25% + 20% more turns & credits with annual";

// Fallback values that mirror the current hardcoded constants in
// web/app/pricing/page.tsx. Returned when the config table is empty so
// the page never fails on a fresh database.
const DEFAULTS = {
  promoCode: "based",
  annualBonusPct: 20,
  monthlySavingsLabel: "Save 25%",
  annualDiscountCopy: "Save about 25% + get 20% more successful builds & credits with annual",
  founderBannerTitle: "Beta pricing",
  founderBannerCopy:
    "Introductory pricing is applied automatically at checkout. No promo code or annual commitment required.",
  heroEyebrow: "Pricing",
  heroTitle: "Pick a tier. Build the thing.",
  heroSubtitle: "Honest, usage-based. Cancel anytime.",
};

// ─── Admin read (auth-gated, full row) ───────────────────────────────
export const get = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const row = await ctx.db
      .query("pricingConfig")
      .withIndex("by_singleton", (q) => q.eq("singleton", SINGLETON))
      .unique();
    if (row) return row;
    return { singleton: SINGLETON, ...DEFAULTS, updatedAt: 0 };
  },
});

// ─── Public read: unauthenticated, merged with defaults ──────────────
// /pricing calls this; a missing row returns DEFAULTS so the page is
// always renderable.
export const getPublic = query({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("pricingConfig")
      .withIndex("by_singleton", (q) => q.eq("singleton", SINGLETON))
      .unique();
    if (!row) return { singleton: SINGLETON, ...DEFAULTS, updatedAt: 0 };

    // Old launch rows survive deploys because pricing is admin-editable. Keep
    // that stale seed from resurrecting manufactured scarcity on the public
    // page while the stored row is being migrated.
    return {
      ...row,
      annualDiscountCopy: row.annualDiscountCopy === LEGACY_ANNUAL_COPY
        ? DEFAULTS.annualDiscountCopy
        : row.annualDiscountCopy,
      founderBannerTitle: row.founderBannerTitle === LEGACY_FOUNDER_TITLE
        ? DEFAULTS.founderBannerTitle
        : row.founderBannerTitle,
      founderBannerCopy: row.founderBannerCopy === LEGACY_FOUNDER_COPY
        ? DEFAULTS.founderBannerCopy
        : row.founderBannerCopy,
    };
  },
});

// ─── Admin write ─────────────────────────────────────────────────────
export const update = mutation({
  args: {
    callerExternalId: v.string(),
    promoCode: v.string(),
    annualBonusPct: v.number(),
    monthlySavingsLabel: v.string(),
    annualDiscountCopy: v.string(),
    founderBannerTitle: v.string(),
    founderBannerCopy: v.string(),
    heroEyebrow: v.string(),
    heroTitle: v.string(),
    heroSubtitle: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    if (args.annualBonusPct < 0 || args.annualBonusPct > 100) {
      throw new Error("admin: annualBonusPct must be in [0, 100]");
    }

    const { callerExternalId: _legacyCaller, reason, ...config } = args;
    const existing = await ctx.db
      .query("pricingConfig")
      .withIndex("by_singleton", (q) => q.eq("singleton", SINGLETON))
      .unique();

    const now = Date.now();
    const payload = {
      singleton: SINGLETON,
      ...config,
      updatedAt: now,
      updatedBy: actor,
    };

    if (existing) {
      const before = { ...existing };
      await ctx.db.patch(existing._id, payload);
      await writeAudit(ctx, {
        actor,
        action: "pricing.config.update",
        targetType: "config",
        targetId: SINGLETON,
        before,
        after: payload,
        reason,
      });
    } else {
      await ctx.db.insert("pricingConfig", payload);
      await writeAudit(ctx, {
        actor,
        action: "pricing.config.create",
        targetType: "config",
        targetId: SINGLETON,
        before: null,
        after: payload,
        reason,
      });
    }

    return { ok: true };
  },
});

// ─── FAQ CRUD ────────────────────────────────────────────────────────

export const faqList = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const rows = await ctx.db.query("pricingFaq").collect();
    return rows.slice().sort((a, b) => a.sortOrder - b.sortOrder);
  },
});

export const faqListPublic = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("pricingFaq").collect();
    return rows
      .filter((r) => r.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  },
});

export const faqUpsert = mutation({
  args: {
    callerExternalId: v.string(),
    id: v.optional(v.id("pricingFaq")),
    question: v.string(),
    answer: v.string(),
    sortOrder: v.number(),
    isActive: v.boolean(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    if (!args.question.trim() || !args.answer.trim()) {
      throw new Error("admin: question and answer required");
    }

    const now = Date.now();
    const payload = {
      question: args.question,
      answer: args.answer,
      sortOrder: args.sortOrder,
      isActive: args.isActive,
      updatedAt: now,
      updatedBy: actor,
    };

    if (args.id) {
      const existing = await ctx.db.get(args.id);
      if (!existing) throw new Error("admin: FAQ entry not found");
      await ctx.db.patch(args.id, payload);
      await writeAudit(ctx, {
        actor,
        action: "pricing.faq.update",
        targetType: "faq",
        targetId: args.id,
        before: existing,
        after: payload,
        reason: args.reason,
      });
      return { ok: true, id: args.id };
    }

    const id = await ctx.db.insert("pricingFaq", payload);
    await writeAudit(ctx, {
      actor,
      action: "pricing.faq.create",
      targetType: "faq",
      targetId: id,
      before: null,
      after: payload,
      reason: args.reason,
    });
    return { ok: true, id };
  },
});

export const faqDelete = mutation({
  args: {
    callerExternalId: v.string(),
    id: v.id("pricingFaq"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("admin: FAQ entry not found");
    await ctx.db.delete(args.id);
    await writeAudit(ctx, {
      actor,
      action: "pricing.faq.delete",
      targetType: "faq",
      targetId: args.id,
      before: existing,
      after: null,
      reason: args.reason,
    });
    return { ok: true };
  },
});

export const faqReorder = mutation({
  args: {
    callerExternalId: v.string(),
    order: v.array(v.object({ id: v.id("pricingFaq"), sortOrder: v.number() })),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    for (const entry of args.order) {
      await ctx.db.patch(entry.id, {
        sortOrder: entry.sortOrder,
        updatedAt: Date.now(),
        updatedBy: actor,
      });
    }
    await writeAudit(ctx, {
      actor,
      action: "pricing.faq.reorder",
      targetType: "faq",
      targetId: "*",
      before: null,
      after: args.order,
      reason: args.reason,
    });
    return { ok: true };
  },
});
