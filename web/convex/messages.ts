/**
 * Convex Messages — Conversation history persistence.
 *
 * Replaces: CONVERSATION.md disk-based persistence.
 */
import {
  internalMutation,
  internalQuery,
  internalAction,
} from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { decompressMessages } from "./compressHistory";

async function latestSessionBySessionId(ctx: any, sessionId: string) {
  const rows = await ctx.db
    .query("sessions")
    .withIndex("by_sessionId", (q: any) => q.eq("sessionId", sessionId))
    .collect();
  if (rows.length === 0) return null;
  rows.sort((a: any, b: any) => {
    const aActivity = a.lastActivity ?? 0;
    const bActivity = b.lastActivity ?? 0;
    if (aActivity !== bActivity) return bActivity - aActivity;
    return (b._creationTime ?? 0) - (a._creationTime ?? 0);
  });
  return rows[0];
}

// ─── Append a message to a session ──────────────────────────────────
export const append = internalMutation({
  args: {
    sessionId: v.string(),
    role: v.string(),
    content: v.optional(v.string()),
    toolCalls: v.optional(v.any()),
    toolCallId: v.optional(v.string()),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("messages", {
      sessionId: args.sessionId,
      role: args.role,
      content: args.content,
      toolCalls: args.toolCalls,
      toolCallId: args.toolCallId,
      name: args.name,
      timestamp: Date.now(),
    });
  },
});

// ─── Append multiple messages in batch ──────────────────────────────
export const appendBatch = internalMutation({
  args: {
    messages: v.array(
      v.object({
        sessionId: v.string(),
        role: v.string(),
        content: v.optional(v.string()),
        toolCalls: v.optional(v.any()),
        toolCallId: v.optional(v.string()),
        name: v.optional(v.string()),
        timestamp: v.optional(v.number()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const ids = [];
    const now = Date.now();
    for (const msg of args.messages) {
      const id = await ctx.db.insert("messages", {
        sessionId: msg.sessionId,
        role: msg.role,
        content: msg.content,
        toolCalls: msg.toolCalls,
        toolCallId: msg.toolCallId,
        name: msg.name,
        timestamp: msg.timestamp ?? now,
      });
      ids.push(id);
    }
    return ids;
  },
});

// Internal query: fetch live rows + session so the hydration action can
// grab the compressed blob ID.
export const _getLiveWithBlobPointer = internalQuery({
  args: { sessionId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const q = ctx.db
      .query("messages")
      .withIndex("by_sessionId_timestamp", (q) =>
        q.eq("sessionId", args.sessionId)
      )
      .order("asc");
    const live = args.limit ? await q.take(args.limit) : await q.collect();

    const session = await latestSessionBySessionId(ctx, args.sessionId);

    return {
      live,
      compressedHistoryId: session?.compressedHistoryId,
    };
  },
});

// ─── Action: hydrate full history (live + compressed blob) ──────────
// Used by the agent loop on session resume. Returns the same row shape as
// `getBySessionId`, with historical rows tagged `_historical: true` so
// cheap UIs can filter them out.
export const getBySessionIdWithHistory = internalAction({
  args: { sessionId: v.string(), limit: v.optional(v.number()) },
  // Explicit any return type breaks a self-referential inference chain:
  // ctx.runQuery(internal.messages._getLiveWithBlobPointer) resolves to
  // any via the generated api stub, which makes `live` any, which makes
  // the handler return type any, which makes the mutation declaration
  // any — and tsc strict mode refuses that unless we annotate.
  handler: async (ctx, args): Promise<any> => {
    const { live, compressedHistoryId }: { live: any[]; compressedHistoryId: any } =
      await ctx.runQuery(internal.messages._getLiveWithBlobPointer, {
        sessionId: args.sessionId,
        limit: args.limit,
      });

    if (!compressedHistoryId) return live;

    try {
      const existingBlob = await ctx.storage.get(compressedHistoryId);
      if (!existingBlob) return live;
      // decompressMessages is @ts-expect-error'd above because backend tsc can't
      // resolve compressHistory.ts through its rootDir. Type it as any[] so
      // the downstream map callback doesn't trigger an implicit-any cascade.
      const historical: any[] = await decompressMessages(new Response(existingBlob));
      return [
        ...historical.map((m: any) => ({ ...m, _historical: true })),
        ...live,
      ];
    } catch (err) {
      console.warn("messages.getBySessionIdWithHistory.unreadable", {
        sessionId: args.sessionId,
        error: (err as Error)?.message,
      });
      return live;
    }
  },
});

// ─── Get messages paginated (newest first for chat history) ─────────
export const getBySessionIdPaginated = internalQuery({
  args: {
    sessionId: v.string(),
    limit: v.number(),
    cursor: v.optional(v.number()), // timestamp cursor
  },
  handler: async (ctx, args) => {
    const allMessages = await ctx.db
      .query("messages")
      .withIndex("by_sessionId_timestamp", (q) =>
        q.eq("sessionId", args.sessionId)
      )
      .order("desc")
      .collect();

    // Filter by cursor if provided (messages older than cursor)
    const filtered = args.cursor
      ? allMessages.filter((m) => m.timestamp < args.cursor!)
      : allMessages;

    const page = filtered.slice(0, args.limit);
    const lastMsg = page[page.length - 1];
    const nextCursor = lastMsg ? lastMsg.timestamp : null;

    return {
      messages: page.reverse(), // Return in chronological order
      nextCursor,
      hasMore: filtered.length > args.limit,
    };
  },
});

// ─── Delete all messages for a session ──────────────────────────────
export const deleteBySessionId = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .collect();

    for (const msg of messages) {
      await ctx.db.delete(msg._id);
    }

    return messages.length;
  },
});

// ─── Count messages for a session ───────────────────────────────────
export const countBySessionId = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .collect();
    return messages.length;
  },
});
