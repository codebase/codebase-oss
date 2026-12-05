/**
 * Admin plans API — CRUD for subscription tiers shown on /pricing.
 *
 * Every mutation requires `reason`, goes through `requireAdmin`, and writes
 * an `adminAuditLog` entry with before/after snapshots.
 *
 * The `plans` table doubles as both the billing plan (priceCents and
 * monthlyCredits — the one grant a plan makes) and the display card on
 * /pricing. Display fields are all
 * optional; a row written before those fields existed still validates.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireAdminActor } from "./auth";
import { writeAudit } from "./audit";

const featureValidator = v.object({
  label: v.string(),
  wip: v.optional(v.string()),
});

// ─── Read: all plans, admin-authenticated, sort by sortOrder ─────────
export const list = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const rows = await ctx.db.query("plans").collect();
    return rows
      .slice()
      .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
  },
});

// ─── Public read: visible plans only, no auth. ──────────────────────
// Used by /pricing and /checkout; admin surfaces must use the authenticated
// `list` query so hidden rows and operator-only metadata stay role-gated.
// Returns [] when the table is empty — callers should fall back to
// their hardcoded defaults so the page never breaks on a fresh DB.
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("plans").collect();
    return rows
      .filter((p) => p.isVisible !== false)
      .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
  },
});

// ─── Create or replace a plan by planId ──────────────────────────────
export const upsert = mutation({
  args: {
    callerExternalId: v.string(),
    planId: v.string(),
    name: v.string(),
    // Billing-path fields (required — they flow into userCredits debits)
    priceCents: v.number(),
    monthlyCredits: v.number(),
    // Display / quota fields (optional)
    priceMonthlyFounderCents: v.optional(v.number()),
    priceMonthlyFullCents: v.optional(v.number()),
    priceAnnualFounderCents: v.optional(v.number()),
    priceAnnualFullCents: v.optional(v.number()),
    activeProjectCap: v.optional(v.number()),
    slotCap: v.optional(v.number()),
    slotsFilled: v.optional(v.number()),
    cta: v.optional(v.string()),
    note: v.optional(v.string()),
    highlighted: v.optional(v.boolean()),
    isVisible: v.optional(v.boolean()),
    isTeam: v.optional(v.boolean()),
    sortOrder: v.optional(v.number()),
    features: v.optional(v.array(featureValidator)),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    if (args.priceCents < 0) throw new Error("admin: priceCents must be ≥ 0");
    if (args.monthlyCredits < 0) throw new Error("admin: monthlyCredits must be ≥ 0");

    const { callerExternalId: _legacyCaller, reason, ...fields } = args;

    const existing = await ctx.db
      .query("plans")
      .withIndex("by_planId", (q) => q.eq("planId", args.planId))
      .unique();

    const now = Date.now();
    const payload = {
      ...fields,
      updatedAt: now,
      updatedBy: actor,
    };

    if (existing) {
      const before = { ...existing };
      await ctx.db.patch(existing._id, payload);
      await writeAudit(ctx, {
        actor,
        action: "plan.update",
        targetType: "plan",
        targetId: args.planId,
        before,
        after: payload,
        reason,
      });
      return { ok: true, planId: args.planId, created: false };
    }

    await ctx.db.insert("plans", payload);
    await writeAudit(ctx, {
      actor,
      action: "plan.create",
      targetType: "plan",
      targetId: args.planId,
      before: null,
      after: payload,
      reason,
    });
    return { ok: true, planId: args.planId, created: true };
  },
});

// ─── Delete a plan ───────────────────────────────────────────────────
// Intentionally never used by /pricing; kept for the admin Plans tab.
export const remove = mutation({
  args: {
    callerExternalId: v.string(),
    planId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");

    const existing = await ctx.db
      .query("plans")
      .withIndex("by_planId", (q) => q.eq("planId", args.planId))
      .unique();
    if (!existing) throw new Error(`admin: plan ${args.planId} not found`);

    const before = { ...existing };
    await ctx.db.delete(existing._id);

    await writeAudit(ctx, {
      actor,
      action: "plan.delete",
      targetType: "plan",
      targetId: args.planId,
      before,
      after: null,
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Reorder: batch update sortOrder for a set of plans ─────────────
export const reorder = mutation({
  args: {
    callerExternalId: v.string(),
    order: v.array(v.object({ planId: v.string(), sortOrder: v.number() })),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");

    for (const entry of args.order) {
      const row = await ctx.db
        .query("plans")
        .withIndex("by_planId", (q) => q.eq("planId", entry.planId))
        .unique();
      if (row) {
        await ctx.db.patch(row._id, {
          sortOrder: entry.sortOrder,
          updatedAt: Date.now(),
          updatedBy: actor,
        });
      }
    }

    await writeAudit(ctx, {
      actor,
      action: "plan.reorder",
      targetType: "plan",
      targetId: "*",
      before: null,
      after: args.order,
      reason: args.reason,
    });
    return { ok: true };
  },
});
