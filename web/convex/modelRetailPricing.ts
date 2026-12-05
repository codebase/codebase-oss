/**
 * Convex Model Retail Pricing — what we charge users.
 *
 * modelPricing holds wholesale (provider cost).
 * This table holds retail (user-facing).
 * Markup is derived: (retail - wholesale) / wholesale.
 *
 * See feature-admin-business-panel.md § Retail Seed for the v1 sheet.
 */
import { query, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./admin/auth";

// v1 retail sheet. Edit via admin.pricing.updateRetail after seed.
const RETAIL_V1: Array<{
  modelId: string;
  retailInputPerMtok: number;
  retailOutputPerMtok: number;
  tier: "commodity" | "workhorse" | "premium" | "captive";
}> = [
  // In-house Codebase Auto via the stable d4f alias. User-facing
  // default, priced at the 1x band so the dropdown shows "1X" next to it.
  // Legacy 'minimax-m2.7' id retained so historical billing rows still match.
  { modelId: "d4f",                          retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00,  tier: "commodity" },
  // Auto's fast tier (in-house Qwen). Same card as d4f so an Auto build costs
  // the same ~140 credits whichever in-house tier the router picks.
  { modelId: "q27fp8",                       retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00,  tier: "commodity" },
  { modelId: "minimax-m2.7",                 retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00,  tier: "commodity" },
  // Commodity — high markup, elastic demand
  { modelId: "llama3.1-8b",                  retailInputPerMtok: 0.20, retailOutputPerMtok: 0.25,  tier: "commodity" },
  // Workhorse — 60-70% markup
  { modelId: "qwen3.5-flash",                retailInputPerMtok: 0.17, retailOutputPerMtok: 0.65,  tier: "workhorse" },
  { modelId: "qwen3.8-flash",                retailInputPerMtok: 0.25, retailOutputPerMtok: 0.80,  tier: "workhorse" },
  { modelId: "z-ai/glm-5.3",                 retailInputPerMtok: 2.25, retailOutputPerMtok: 7.00, tier: "premium" },
  { modelId: "deepseek/deepseek-v4.1-flash",  retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00, tier: "workhorse" },
  { modelId: "minimax/minimax-m3",           retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00, tier: "workhorse" },
  { modelId: "moonshotai/kimi-k3",           retailInputPerMtok: 5.00, retailOutputPerMtok: 24.00, tier: "premium" },
  { modelId: "xiaomi/mimo-v2.6-pro",         retailInputPerMtok: 0.75, retailOutputPerMtok: 1.50, tier: "workhorse" },
  { modelId: "openai/gpt-oss-120b",          retailInputPerMtok: 0.25, retailOutputPerMtok: 1.00,  tier: "workhorse" },
  { modelId: "gpt-oss-120b",                 retailInputPerMtok: 0.60, retailOutputPerMtok: 1.30,  tier: "workhorse" },
  { modelId: "deepseek-v3.2",                retailInputPerMtok: 0.48, retailOutputPerMtok: 0.72,  tier: "workhorse" },
  { modelId: "MiniMax-M2.5",                 retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00,  tier: "workhorse" },
  { modelId: "MiniMax-M2.7",                 retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00,  tier: "workhorse" },
  { modelId: "qwen3.5-plus",                 retailInputPerMtok: 0.65, retailOutputPerMtok: 4.00,  tier: "workhorse" },
  // Premium — aspirational flagship open-weight
  { modelId: "MiniMax-M3",                   retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00,  tier: "premium" },
  // Codebase Auto's escalation and fallback targets (product audit B11): these
  // billed at the bare 1.5x floor under the "Auto" label because no retail
  // row existed. Rates sit above the floor on every wholesale price they map to.
  { modelId: "deepseek-v4-pro",              retailInputPerMtok: 2.00, retailOutputPerMtok: 6.00,  tier: "premium" },
  { modelId: "deepseek-v4-flash",            retailInputPerMtok: 0.70, retailOutputPerMtok: 2.00,  tier: "workhorse" },
  { modelId: "deepseek-flash",               retailInputPerMtok: 0.70, retailOutputPerMtok: 2.00,  tier: "workhorse" },
  { modelId: "accounts/fireworks/models/deepseek-v4p1-flash", retailInputPerMtok: 0.50, retailOutputPerMtok: 2.00, tier: "workhorse" },
  { modelId: "accounts/fireworks/models/deepseek-v4-pro",   retailInputPerMtok: 2.70, retailOutputPerMtok: 6.00, tier: "premium" },
  { modelId: "accounts/fireworks/models/deepseek-v4-flash", retailInputPerMtok: 0.25, retailOutputPerMtok: 0.50, tier: "workhorse" },
  { modelId: "MiniMax-M2.5-highspeed",       retailInputPerMtok: 1.00, retailOutputPerMtok: 4.00,  tier: "premium" },
  { modelId: "MiniMax-M2.7-highspeed",       retailInputPerMtok: 1.00, retailOutputPerMtok: 4.00,  tier: "premium" },
  { modelId: "qwen3-coder-480b-a35b-instruct", retailInputPerMtok: 2.25, retailOutputPerMtok: 11.25, tier: "premium" },
  { modelId: "qwen3-coder-plus",             retailInputPerMtok: 1.60, retailOutputPerMtok: 8.00,  tier: "premium" },
  { modelId: "qwen3.5-397b-a17b",            retailInputPerMtok: 1.00, retailOutputPerMtok: 6.00,  tier: "premium" },
  { modelId: "glm-5.2",                      retailInputPerMtok: 2.25, retailOutputPerMtok: 7.00,  tier: "premium" },
  { modelId: "glm-5.3",                      retailInputPerMtok: 2.25, retailOutputPerMtok: 7.00,  tier: "premium" },
  { modelId: "glm-5.1",                      retailInputPerMtok: 1.60, retailOutputPerMtok: 5.20,  tier: "premium" },
  { modelId: "glm-5-turbo",                  retailInputPerMtok: 2.00, retailOutputPerMtok: 6.60,  tier: "premium" },
  { modelId: "kimi-k2.7-code",               retailInputPerMtok: 1.60, retailOutputPerMtok: 6.50,  tier: "premium" },
  { modelId: "kimi-k2.7-code-highspeed",     retailInputPerMtok: 2.80, retailOutputPerMtok: 12.00, tier: "premium" },
  { modelId: "kimi-k3",                      retailInputPerMtok: 4.50, retailOutputPerMtok: 22.50, tier: "premium" },
  { modelId: "mimo-v2.5-pro",                retailInputPerMtok: 0.75, retailOutputPerMtok: 1.50,  tier: "premium" },
  { modelId: "mimo-v2.6-pro",                retailInputPerMtok: 0.75, retailOutputPerMtok: 1.50,  tier: "premium" },
  { modelId: "zai-glm-4.7",                  retailInputPerMtok: 3.60, retailOutputPerMtok: 4.60,  tier: "premium" },
  // Captive — thinner markup; users seek the brand
  { modelId: "gpt-5.2-codex",                retailInputPerMtok: 2.80, retailOutputPerMtok: 21.00, tier: "captive" },
  { modelId: "claude-sonnet-4-6",            retailInputPerMtok: 4.50, retailOutputPerMtok: 22.00, tier: "captive" },
  { modelId: "claude-opus-4-6",              retailInputPerMtok: 7.50, retailOutputPerMtok: 37.50, tier: "captive" },
];

// ─── Seed (upsert) ──────────────────────────────────────────────────
export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let count = 0;
    for (const retail of RETAIL_V1) {
      const wholesale = await ctx.db
        .query("modelPricing")
        .withIndex("by_modelId", (q) => q.eq("modelId", retail.modelId))
        .unique();

      const markupIn = wholesale
        ? (retail.retailInputPerMtok - wholesale.inputCostPerMtok) / Math.max(wholesale.inputCostPerMtok, 0.0001)
        : 0;
      const markupOut = wholesale
        ? (retail.retailOutputPerMtok - wholesale.outputCostPerMtok) / Math.max(wholesale.outputCostPerMtok, 0.0001)
        : 0;

      const existing = await ctx.db
        .query("modelRetailPricing")
        .withIndex("by_modelId", (q) => q.eq("modelId", retail.modelId))
        .unique();

      const record = {
        modelId: retail.modelId,
        retailInputPerMtok: retail.retailInputPerMtok,
        retailOutputPerMtok: retail.retailOutputPerMtok,
        markupInputPct: markupIn,
        markupOutputPct: markupOut,
        tier: retail.tier,
        effectiveAt: now,
        notes: "seed v1",
      };
      if (existing) {
        await ctx.db.patch(existing._id, record);
      } else {
        await ctx.db.insert("modelRetailPricing", record);
      }
      count++;
    }
    return { seeded: count };
  },
});

// ─── Get by modelId ─────────────────────────────────────────────────
export const get = query({
  args: { modelId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("modelRetailPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();
  },
});

// ─── List all retail entries ────────────────────────────────────────
export const list = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("modelRetailPricing").collect();
  },
});

// ─── List with wholesale join (for admin pricing table) ─────────────
// Returns the combined view the admin panel needs: every model with
// both wholesale and retail sides visible. Admin-only: it is our provider
// cost and margin per model, which was readable by any anonymous client.
export const listWithWholesale = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const wholesale = await ctx.db.query("modelPricing").collect();
    const retail = await ctx.db.query("modelRetailPricing").collect();
    const retailByModel = new Map(retail.map((r) => [r.modelId, r]));
    return wholesale.map((w) => {
      const r = retailByModel.get(w.modelId);
      return {
        modelId: w.modelId,
        provider: w.provider,
        wholesaleInputPerMtok: w.inputCostPerMtok,
        wholesaleCachedInputPerMtok: w.cachedInputCostPerMtok ?? null,
        wholesaleOutputPerMtok: w.outputCostPerMtok,
        pricingMode: w.pricingMode ?? "flat",
        offPeakInputPerMtok: w.offPeakInputCostPerMtok ?? null,
        offPeakCachedInputPerMtok: w.offPeakCachedInputCostPerMtok ?? null,
        offPeakOutputPerMtok: w.offPeakOutputCostPerMtok ?? null,
        pricingTiers: w.pricingTiers ?? [],
        pricingSourceUrl: w.pricingSourceUrl ?? null,
        pricingCheckedAt: w.pricingCheckedAt ?? null,
        isCheap: w.isCheap,
        isFree: w.isFree,
        retailInputPerMtok: r?.retailInputPerMtok ?? null,
        retailOutputPerMtok: r?.retailOutputPerMtok ?? null,
        markupInputPct: r?.markupInputPct ?? null,
        markupOutputPct: r?.markupOutputPct ?? null,
        tier: r?.tier ?? null,
        effectiveAt: r?.effectiveAt ?? null,
      };
    });
  },
});

// ─── Upsert a single retail entry (internal only) ──────────────────
// SECURITY: internalMutation, NOT a public mutation. It carried an
// "admin-gated" comment but had ZERO auth, so any browser Convex client could
// rewrite retail pricing. It has no in-app callers — the admin UI edits pricing
// through admin.pricing.updateRetail (founder-gated + audit-logged). Making it
// internal removes the browser-reachable write path entirely; call this only
// from backend scripts/seeds via the admin-keyed client.
export const upsert = internalMutation({
  args: {
    modelId: v.string(),
    retailInputPerMtok: v.float64(),
    retailOutputPerMtok: v.float64(),
    tier: v.string(),
    notes: v.optional(v.string()),
    updatedBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const wholesale = await ctx.db
      .query("modelPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();

    const markupIn = wholesale
      ? (args.retailInputPerMtok - wholesale.inputCostPerMtok) / Math.max(wholesale.inputCostPerMtok, 0.0001)
      : 0;
    const markupOut = wholesale
      ? (args.retailOutputPerMtok - wholesale.outputCostPerMtok) / Math.max(wholesale.outputCostPerMtok, 0.0001)
      : 0;

    const existing = await ctx.db
      .query("modelRetailPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();

    const record = {
      modelId: args.modelId,
      retailInputPerMtok: args.retailInputPerMtok,
      retailOutputPerMtok: args.retailOutputPerMtok,
      markupInputPct: markupIn,
      markupOutputPct: markupOut,
      tier: args.tier,
      effectiveAt: Date.now(),
      notes: args.notes,
      updatedBy: args.updatedBy,
    };

    if (existing) {
      await ctx.db.patch(existing._id, record);
      return existing._id;
    }
    return await ctx.db.insert("modelRetailPricing", record);
  },
});
