/**
 * Q-55: Human-to-human peer chat within a workspace session.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

export const send = internalMutation({
  args: {
    sessionId: v.string(),
    userId: v.string(),
    displayName: v.string(),
    avatarColor: v.string(),
    content: v.string(),
    timestamp: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("peerMessages", args);
  },
});

export const listBySession = internalQuery({
  args: {
    sessionId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { sessionId, limit }) => {
    const all = await ctx.db.query("peerMessages").collect();
    const filtered = all
      .filter((row) => row.sessionId === sessionId)
      .sort((a, b) => a.timestamp - b.timestamp);
    return limit ? filtered.slice(0, limit) : filtered;
  },
});
