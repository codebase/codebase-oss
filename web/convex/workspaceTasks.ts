/**
 * Q-55: Workspace task board — Do/Doing/Done/Discard.
 *
 * Internal-only: nothing in the app calls these yet, and as public functions
 * they took a bare sessionId/taskId with no caller check (anyone could list,
 * reassign or close another session's tasks). A browser surface must go
 * through a backend route that has verified session ownership.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

const STATUS = v.union(v.literal("todo"), v.literal("doing"), v.literal("done"), v.literal("discarded"));

export const create = internalMutation({
  args: {
    sessionId: v.string(),
    projectId: v.optional(v.string()),
    createdBy: v.string(),
    displayName: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    annotationId: v.optional(v.id("annotations")),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("workspaceTasks", {
      ...args,
      status: "todo",
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateStatus = internalMutation({
  args: {
    taskId: v.id("workspaceTasks"),
    status: STATUS,
  },
  handler: async (ctx, { taskId, status }) => {
    await ctx.db.patch(taskId, { status, updatedAt: Date.now() });
  },
});

export const assign = internalMutation({
  args: {
    taskId: v.id("workspaceTasks"),
    assignee: v.string(),
    assigneeDisplayName: v.string(),
  },
  handler: async (ctx, { taskId, assignee, assigneeDisplayName }) => {
    await ctx.db.patch(taskId, { assignee, assigneeDisplayName, updatedAt: Date.now() });
  },
});

export const listBySession = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const tasks = await ctx.db
      .query("workspaceTasks")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .take(500);
    return tasks.sort((a, b) => a.createdAt - b.createdAt);
  },
});
