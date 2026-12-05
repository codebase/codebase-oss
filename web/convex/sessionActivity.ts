/**
 * Q-55: Session activity log — persistent timeline of who did what.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

// Both sides are backend-only: the websocket presence handler is the sole
// writer, and the timeline is not browser-reachable. Public exports let any
// caller forge an entry attributed to another user, or read any session's
// timeline by guessing a sessionId.
export const append = internalMutation({
  args: {
    sessionId: v.string(),
    userId: v.string(),
    displayName: v.string(),
    action: v.string(),
    detail: v.optional(v.string()),
    timestamp: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("sessionActivity", args);
  },
});

export const listBySession = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const all = await ctx.db.query("sessionActivity").collect();
    return all
      .filter((row) => row.sessionId === sessionId)
      .sort((a, b) => a.timestamp - b.timestamp);
  },
});
