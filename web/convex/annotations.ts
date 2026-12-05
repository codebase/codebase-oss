/**
 * Q-55: Annotation CRUD — pinned comments on the preview.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

export const create = internalMutation({
  args: {
    sessionId: v.string(),
    projectId: v.optional(v.string()),
    createdBy: v.string(),
    displayName: v.string(),
    avatarColor: v.string(),
    x: v.number(),
    y: v.number(),
    page: v.string(),
    content: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("annotations", {
      ...args,
      status: "open",
      createdAt: Date.now(),
    });
  },
});

export const reply = internalMutation({
  args: {
    annotationId: v.id("annotations"),
    userId: v.string(),
    displayName: v.string(),
    avatarColor: v.string(),
    content: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("annotationReplies", {
      ...args,
      createdAt: Date.now(),
    });
  },
});

export const resolve = internalMutation({
  args: {
    annotationId: v.id("annotations"),
    resolvedBy: v.string(),
  },
  handler: async (ctx, { annotationId, resolvedBy }) => {
    await ctx.db.patch(annotationId, {
      status: "resolved",
      resolvedAt: Date.now(),
      resolvedBy,
    });
  },
});

export const listBySession = internalQuery({
  args: { sessionId: v.string(), includeResolved: v.optional(v.boolean()) },
  handler: async (ctx, { sessionId, includeResolved }) => {
    const all = await ctx.db.query("annotations").collect();
    return all
      .filter((a) => a.sessionId === sessionId && (includeResolved || a.status === "open"))
      .sort((a, b) => a.createdAt - b.createdAt);
  },
});

export const listReplies = internalQuery({
  args: { annotationId: v.id("annotations") },
  handler: async (ctx, { annotationId }) => {
    const all = await ctx.db.query("annotationReplies").collect();
    return all
      .filter((r) => r.annotationId === annotationId)
      .sort((a, b) => a.createdAt - b.createdAt);
  },
});
