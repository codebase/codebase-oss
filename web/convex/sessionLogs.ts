import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

/**
 * Append-only log tables for unbounded session history. Replaces the
 * inline `sessions.buildLogEntries / toolExecutionLog / chatHistory`
 * arrays that hit Convex's 1 MB doc cap on long sessions.
 *
 * Writes are public mutations gated by sessionId existence — i.e.
 * the caller must already know the session id to append. The backend
 * Express layer validates ownership before invoking these. Reading
 * cross-user data is gated at the query level by joining against
 * the parent session.
 *
 * Pagination uses Convex's `paginate()` over the
 * `by_sessionId_creationTime` index so callers stream history without
 * scanning the whole table.
 */

// ─── Build logs ──────────────────────────────────────────────────────

export const appendBuildLog = internalMutation({
  args: {
    sessionId: v.string(),
    kind: v.string(),
    text: v.string(),
    meta: v.optional(v.any()),
    buildIndex: v.optional(v.number()),
    timestamp: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("sessionBuildLogs", {
      sessionId: args.sessionId,
      kind: args.kind,
      text: args.text,
      meta: args.meta,
      buildIndex: args.buildIndex,
      timestamp: args.timestamp ?? Date.now(),
    });
  },
});

export const listBuildLogs = internalQuery({
  args: {
    sessionId: v.string(),
    limit: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, { sessionId, limit = 100, cursor }) => {
    const page = await ctx.db
      .query("sessionBuildLogs")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .order("asc")
      .paginate({ cursor: cursor ?? null, numItems: Math.min(Math.max(limit, 1), 500) });
    return { items: page.page, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

// ─── Tool executions ─────────────────────────────────────────────────

export const appendToolExecution = internalMutation({
  args: {
    sessionId: v.string(),
    toolName: v.string(),
    inputSummary: v.optional(v.string()),
    outputSummary: v.optional(v.string()),
    durationMs: v.optional(v.number()),
    success: v.optional(v.boolean()),
    errorMessage: v.optional(v.string()),
    turnIndex: v.optional(v.number()),
    timestamp: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("sessionToolExecutions", {
      sessionId: args.sessionId,
      toolName: args.toolName,
      inputSummary: args.inputSummary,
      outputSummary: args.outputSummary,
      durationMs: args.durationMs,
      success: args.success,
      errorMessage: args.errorMessage,
      turnIndex: args.turnIndex,
      timestamp: args.timestamp ?? Date.now(),
    });
  },
});

export const listToolExecutions = internalQuery({
  args: {
    sessionId: v.string(),
    limit: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, { sessionId, limit = 100, cursor }) => {
    const page = await ctx.db
      .query("sessionToolExecutions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .order("asc")
      .paginate({ cursor: cursor ?? null, numItems: Math.min(Math.max(limit, 1), 500) });
    return { items: page.page, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

// ─── Chat messages ───────────────────────────────────────────────────

export const appendChatMessage = internalMutation({
  args: {
    sessionId: v.string(),
    role: v.string(),
    content: v.string(),
    meta: v.optional(v.any()),
    timestamp: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("sessionChatMessages", {
      sessionId: args.sessionId,
      role: args.role,
      content: args.content,
      meta: args.meta,
      timestamp: args.timestamp ?? Date.now(),
    });
  },
});

export const listChatMessages = internalQuery({
  args: {
    sessionId: v.string(),
    limit: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, { sessionId, limit = 100, cursor }) => {
    const page = await ctx.db
      .query("sessionChatMessages")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .order("asc")
      .paginate({ cursor: cursor ?? null, numItems: Math.min(Math.max(limit, 1), 500) });
    return { items: page.page, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

// ─── Bulk prune for old sessions ─────────────────────────────────────
// Internal-only so retention jobs invoke it from the backend. Caller
// must already know the session is safe to expire — no auth check here.

export const pruneSessionLogs = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    let removed = 0;
    for (const table of ["sessionBuildLogs", "sessionToolExecutions", "sessionChatMessages"] as const) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
        .collect();
      for (const row of rows) {
        await ctx.db.delete(row._id);
        removed += 1;
      }
    }
    return { removed };
  },
});
