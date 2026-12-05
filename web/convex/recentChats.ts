import { query, mutation } from "./_generated/server";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { OwnershipError, requireCallerExternalId } from "./authHelpers";

const MAX_RECENT_CHATS = 25;

async function requireRecentChatsUserId(
  ctx: QueryCtx | MutationCtx,
  suppliedUserId: Id<"users">,
) {
  const externalId = await requireCallerExternalId(ctx);
  const user =
    (await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique()) ??
    (await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", externalId))
      .unique());

  if (!user) {
    throw new Error("recentChats: caller not found");
  }
  if (user._id !== suppliedUserId) {
    throw new OwnershipError(
      "caller identity does not match the supplied user id",
    );
  }
  return user._id;
}

// ─── Upsert a recent chat entry ────────────────────────────────────
export const upsert = mutation({
  args: {
    userId: v.id("users"),
    workspaceUuid: v.string(),
    chatId: v.string(),
    title: v.string(),
    lastMessage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireRecentChatsUserId(ctx, args.userId);
    const existing = await ctx.db
      .query("recentChats")
      .withIndex("by_userId_chatId", (q) =>
        q.eq("userId", userId).eq("chatId", args.chatId)
      )
      .unique();

    const now = Date.now();

    if (existing) {
      await ctx.db.patch(existing._id, {
        title: args.title,
        lastMessage: args.lastMessage,
        workspaceUuid: args.workspaceUuid,
        updatedAt: now,
      });
      return existing._id;
    }

    const id = await ctx.db.insert("recentChats", {
      userId,
      workspaceUuid: args.workspaceUuid,
      chatId: args.chatId,
      title: args.title,
      lastMessage: args.lastMessage,
      updatedAt: now,
    });

    // Prune old entries beyond MAX_RECENT_CHATS
    const all = await ctx.db
      .query("recentChats")
      .withIndex("by_userId_updatedAt", (q) => q.eq("userId", userId))
      .order("desc")
      .collect();

    if (all.length > MAX_RECENT_CHATS) {
      const toDelete = all.slice(MAX_RECENT_CHATS);
      for (const entry of toDelete) {
        await ctx.db.delete(entry._id);
      }
    }

    return id;
  },
});

// ─── List recent chats (most recent first) ─────────────────────────
export const list = query({
  args: {
    userId: v.id("users"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireRecentChatsUserId(ctx, args.userId);
    return await ctx.db
      .query("recentChats")
      .withIndex("by_userId_updatedAt", (q) => q.eq("userId", userId))
      .order("desc")
      .take(args.limit ?? 15);
  },
});

// ─── Remove a recent chat entry ────────────────────────────────────
export const remove = mutation({
  args: {
    userId: v.id("users"),
    chatId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireRecentChatsUserId(ctx, args.userId);
    const existing = await ctx.db
      .query("recentChats")
      .withIndex("by_userId_chatId", (q) =>
        q.eq("userId", userId).eq("chatId", args.chatId)
      )
      .unique();

    if (existing) {
      await ctx.db.delete(existing._id);
    }
  },
});
