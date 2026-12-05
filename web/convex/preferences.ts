import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

// ─── Get user preferences ──────────────────────────────────────────
export const get = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();
  },
});

// ─── Update a single preference ────────────────────────────────────
export const setTheme = internalMutation({
  args: {
    userId: v.id("users"),
    theme: v.union(v.literal("light"), v.literal("dark"), v.literal("system")),
  },
  handler: async (ctx, args) => {
    const prefs = await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    if (prefs) {
      await ctx.db.patch(prefs._id, { theme: args.theme, updatedAt: Date.now() });
    }
  },
});

export const setLanguage = internalMutation({
  args: {
    userId: v.id("users"),
    language: v.string(),
  },
  handler: async (ctx, args) => {
    const prefs = await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    if (prefs) {
      await ctx.db.patch(prefs._id, { language: args.language, updatedAt: Date.now() });
    }
  },
});

export const setChatPosition = internalMutation({
  args: {
    userId: v.id("users"),
    chatPosition: v.union(v.literal("left"), v.literal("right")),
  },
  handler: async (ctx, args) => {
    const prefs = await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    if (prefs) {
      await ctx.db.patch(prefs._id, { chatPosition: args.chatPosition, updatedAt: Date.now() });
    }
  },
});

export const setRtl = internalMutation({
  args: {
    userId: v.id("users"),
    rtl: v.boolean(),
  },
  handler: async (ctx, args) => {
    const prefs = await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    if (prefs) {
      await ctx.db.patch(prefs._id, { rtl: args.rtl, updatedAt: Date.now() });
    }
  },
});

export const setSidebarCollapsed = internalMutation({
  args: {
    userId: v.id("users"),
    sidebarCollapsed: v.boolean(),
  },
  handler: async (ctx, args) => {
    const prefs = await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();

    if (prefs) {
      await ctx.db.patch(prefs._id, { sidebarCollapsed: args.sidebarCollapsed, updatedAt: Date.now() });
    }
  },
});
