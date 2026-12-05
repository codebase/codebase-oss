/**
 * Admin pricing API — wholesale + retail CRUD with audit logging.
 *
 * Every mutation requires a `reason` field (admin-supplied free-text)
 * and writes to adminAuditLog with before/after snapshots.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireFounderActor } from "./auth";
import { writeAudit } from "./audit";

// ─── Combined pricing table view ────────────────────────────────────
export const listModels = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    return computeModelList(ctx);
  },
});

async function computeModelList(ctx: any) {
  const wholesale = await ctx.db.query("modelPricing").collect();
  const retail = await ctx.db.query("modelRetailPricing").collect();
  const retailByModel = new Map(retail.map((r: any) => [r.modelId, r]));
  return wholesale
    .map((w: any) => {
      const r = retailByModel.get(w.modelId) as any;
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
        hasRetail: r !== undefined,
      };
    })
    .sort((a: any, b: any) => a.modelId.localeCompare(b.modelId));
}

// ─── Update wholesale (provider cost basis) ─────────────────────────
// Founder-only. Wholesale drives COGS and the markup% the retail editor
// displays — a bad edit here can mask a margin problem across every tier.
export const updateWholesale = mutation({
  args: {
    callerExternalId: v.string(),
    modelId: v.string(),
    inputCostPerMtok: v.float64(),
    outputCostPerMtok: v.float64(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    if (args.inputCostPerMtok < 0 || args.outputCostPerMtok < 0) {
      throw new Error("admin: negative wholesale not allowed");
    }

    const existing = await ctx.db
      .query("modelPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();
    if (!existing) throw new Error(`admin: model ${args.modelId} not found`);

    const before = {
      inputCostPerMtok: existing.inputCostPerMtok,
      outputCostPerMtok: existing.outputCostPerMtok,
    };
    const after = {
      inputCostPerMtok: args.inputCostPerMtok,
      outputCostPerMtok: args.outputCostPerMtok,
    };

    await ctx.db.patch(existing._id, { ...after, updatedAt: Date.now() });

    // Markup on the associated retail entry is now stale — recompute.
    const retail = await ctx.db
      .query("modelRetailPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();
    if (retail) {
      await ctx.db.patch(retail._id, {
        markupInputPct:
          (retail.retailInputPerMtok - args.inputCostPerMtok) /
          Math.max(args.inputCostPerMtok, 0.0001),
        markupOutputPct:
          (retail.retailOutputPerMtok - args.outputCostPerMtok) /
          Math.max(args.outputCostPerMtok, 0.0001),
      });
    }

    await writeAudit(ctx, {
      actor,
      action: "pricing.wholesale.update",
      targetType: "model",
      targetId: args.modelId,
      before,
      after,
      reason: args.reason,
    });

    return { ok: true };
  },
});

// ─── Update retail (what users pay) ─────────────────────────────────
// Founder-only. Retail drives revenue and margin — a careless cut by a
// staff-level admin can drain per-token margin across every plan before
// anyone notices. Day-to-day display copy still lives behind admin.
export const updateRetail = mutation({
  args: {
    callerExternalId: v.string(),
    modelId: v.string(),
    retailInputPerMtok: v.float64(),
    retailOutputPerMtok: v.float64(),
    tier: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");

    // Safety rails
    const wholesale = await ctx.db
      .query("modelPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();
    if (!wholesale) throw new Error(`admin: model ${args.modelId} not found`);

    if (
      args.retailInputPerMtok < wholesale.inputCostPerMtok ||
      args.retailOutputPerMtok < wholesale.outputCostPerMtok
    ) {
      throw new Error(
        `admin: retail below wholesale — guaranteed loss. Use the founder-override endpoint if intentional (not yet built).`,
      );
    }

    const markupIn =
      (args.retailInputPerMtok - wholesale.inputCostPerMtok) /
      Math.max(wholesale.inputCostPerMtok, 0.0001);
    const markupOut =
      (args.retailOutputPerMtok - wholesale.outputCostPerMtok) /
      Math.max(wholesale.outputCostPerMtok, 0.0001);

    const existing = await ctx.db
      .query("modelRetailPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();

    const before = existing
      ? {
          retailInputPerMtok: existing.retailInputPerMtok,
          retailOutputPerMtok: existing.retailOutputPerMtok,
          tier: existing.tier,
          markupInputPct: existing.markupInputPct,
          markupOutputPct: existing.markupOutputPct,
        }
      : null;

    const after = {
      retailInputPerMtok: args.retailInputPerMtok,
      retailOutputPerMtok: args.retailOutputPerMtok,
      tier: args.tier,
      markupInputPct: markupIn,
      markupOutputPct: markupOut,
    };

    if (existing) {
      await ctx.db.patch(existing._id, {
        ...after,
        effectiveAt: Date.now(),
        updatedBy: actor,
      });
    } else {
      await ctx.db.insert("modelRetailPricing", {
        modelId: args.modelId,
        ...after,
        effectiveAt: Date.now(),
        updatedBy: actor,
      });
    }

    await writeAudit(ctx, {
      actor,
      action: "pricing.retail.update",
      targetType: "model",
      targetId: args.modelId,
      before,
      after,
      reason: args.reason,
    });

    return { ok: true, markupInputPct: markupIn, markupOutputPct: markupOut };
  },
});
