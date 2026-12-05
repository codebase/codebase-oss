import { query, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { requireSelf } from "./authHelpers";

// ─── Add a favorite ────────────────────────────────────────────────
export const add = internalMutation({
  args: {
    userId: v.string(),
    targetType: v.union(v.literal("workspace"), v.literal("chat"), v.literal("project")),
    targetId: v.string(),
    label: v.string(),
  },
  handler: async (ctx, args) => {
    // Prevent duplicates
    const existing = await ctx.db
      .query("favorites")
      .withIndex("by_userId_targetId", (q) =>
        q.eq("userId", args.userId).eq("targetId", args.targetId)
      )
      .unique();

    if (existing) return existing._id;

    return await ctx.db.insert("favorites", {
      userId: args.userId,
      targetType: args.targetType,
      targetId: args.targetId,
      label: args.label,
      createdAt: Date.now(),
    });
  },
});

// ─── Remove a favorite ─────────────────────────────────────────────
export const remove = internalMutation({
  args: {
    userId: v.string(),
    targetId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("favorites")
      .withIndex("by_userId_targetId", (q) =>
        q.eq("userId", args.userId).eq("targetId", args.targetId)
      )
      .unique();

    if (existing) {
      await ctx.db.delete(existing._id);
    }
  },
});

// ─── List user's favorites ─────────────────────────────────────────
export const list = query({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    // Browser-reachable: the argument is only an index key, never identity.
    await requireSelf(ctx, args.userId);
    return await ctx.db
      .query("favorites")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();
  },
});

// ─── Check if a target is favorited ────────────────────────────────
export const isFavorited = internalQuery({
  args: {
    userId: v.string(),
    targetId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("favorites")
      .withIndex("by_userId_targetId", (q) =>
        q.eq("userId", args.userId).eq("targetId", args.targetId)
      )
      .unique();
    return !!existing;
  },
});
