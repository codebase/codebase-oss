/**
 * Q-55: Share token management — create, revoke, lookup.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

export const create = internalMutation({
  args: {
    tokenHash: v.string(),
    workspaceId: v.string(),
    sessionId: v.string(),
    createdBy: v.string(),
    role: v.union(v.literal("editor"), v.literal("suggest"), v.literal("viewer")),
    expiresAt: v.optional(v.number()),
    label: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("shareTokens", {
      tokenHash: args.tokenHash,
      workspaceId: args.workspaceId,
      sessionId: args.sessionId,
      createdBy: args.createdBy,
      role: args.role,
      ...(args.expiresAt ? { expiresAt: args.expiresAt } : {}),
      ...(args.label ? { label: args.label } : {}),
    });
  },
});

export const revoke = internalMutation({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }) => {
    const all = await ctx.db.query("shareTokens").collect();
    const token = all.find((t) => t.tokenHash === tokenHash);
    if (token) {
      await ctx.db.patch(token._id, { revokedAt: Date.now() });
    }
  },
});

export const listByWorkspace = internalQuery({
  args: { workspaceId: v.string() },
  handler: async (ctx, { workspaceId }) => {
    const all = await ctx.db.query("shareTokens").collect();
    return all.filter((t) => (t as any).workspaceId === workspaceId && !t.revokedAt);
  },
});
