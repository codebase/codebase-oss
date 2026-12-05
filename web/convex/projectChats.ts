/**
 * Convex Project Chats — Multi-chat per project.
 *
 * Each chat is a conversation thread within a project, linked to a git branch.
 * Enables the project → chats tree structure visible on /projects page.
 *
 * Internal-only: every function takes a bare chatId/projectId/sessionId with
 * no caller check, so as public functions they let anyone with the Convex URL
 * read, rename, archive or delete any user's chats. Only the backend, which
 * has already resolved the owning session, calls them.
 */
import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";

// ─── Create a chat under a project ──────────────────────────────────
export const create = internalMutation({
  args: {
    projectId: v.string(),
    chatId: v.string(),
    sessionId: v.string(),
    title: v.string(),
    gitBranch: v.string(),
    model: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("projectChats", {
      projectId: args.projectId,
      chatId: args.chatId,
      sessionId: args.sessionId,
      title: args.title,
      gitBranch: args.gitBranch,
      model: args.model,
      messageCount: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
  },
});

// ─── List chats for a project (most recent first) ───────────────────
export const list = internalQuery({
  args: {
    projectId: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("projectChats")
      .withIndex("by_projectId_updatedAt", (q) =>
        q.eq("projectId", args.projectId)
      )
      .order("desc")
      .collect();
  },
});

// ─── Get a single chat by chatId ────────────────────────────────────
export const get = internalQuery({
  args: { chatId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("projectChats")
      .withIndex("by_chatId", (q) => q.eq("chatId", args.chatId))
      .unique();
  },
});

// ─── Get a chat by sessionId ────────────────────────────────────────
export const getBySession = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("projectChats")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .unique();
  },
});

// ─── Archive a chat ─────────────────────────────────────────────────
export const archive = internalMutation({
  args: { chatId: v.string() },
  handler: async (ctx, args) => {
    const chat = await ctx.db
      .query("projectChats")
      .withIndex("by_chatId", (q) => q.eq("chatId", args.chatId))
      .unique();

    if (!chat) throw new Error(`Chat not found: ${args.chatId}`);

    await ctx.db.patch(chat._id, {
      status: "archived",
      updatedAt: Date.now(),
    });
  },
});

// ─── Update message count ───────────────────────────────────────────
export const updateMessageCount = internalMutation({
  args: {
    chatId: v.string(),
    messageCount: v.number(),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db
      .query("projectChats")
      .withIndex("by_chatId", (q) => q.eq("chatId", args.chatId))
      .unique();

    if (!chat) throw new Error(`Chat not found: ${args.chatId}`);

    await ctx.db.patch(chat._id, {
      messageCount: args.messageCount,
      updatedAt: Date.now(),
    });
  },
});

// ─── Rename a chat ──────────────────────────────────────────────────
export const rename = internalMutation({
  args: {
    chatId: v.string(),
    title: v.string(),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db
      .query("projectChats")
      .withIndex("by_chatId", (q) => q.eq("chatId", args.chatId))
      .unique();

    if (!chat) throw new Error(`Chat not found: ${args.chatId}`);

    await ctx.db.patch(chat._id, {
      title: args.title,
      updatedAt: Date.now(),
    });
  },
});

// ─── Delete a chat ──────────────────────────────────────────────────
export const remove = internalMutation({
  args: { chatId: v.string() },
  handler: async (ctx, args) => {
    const chat = await ctx.db
      .query("projectChats")
      .withIndex("by_chatId", (q) => q.eq("chatId", args.chatId))
      .unique();

    if (chat) {
      await ctx.db.delete(chat._id);
    }
  },
});
