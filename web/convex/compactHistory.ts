/**
 * Compact old rows from the `messages` table into an LZ4-compressed blob
 * stored in Convex file storage. The newest LIVE_WINDOW messages stay live
 * in the table; everything older is merged into a per-session blob whose id
 * is held on the `sessions` row.
 *
 * The top-level entry points are **actions**, not mutations, because
 * `ctx.storage.store()` is only available in actions. Actions coordinate:
 *   1. a query   (load live rows + session + previous blob id)
 *   2. the blob  (fetch + decompress + merge + re-compress + store)
 *   3. a mutation (patch session, delete live rows, drop old blob)
 *
 * See `.settings/features/feature-message-compression.md` for the full design.
 */
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { compressMessages, decompressMessages } from "./compressHistory";
import type { Id } from "./_generated/dataModel";

const LIVE_WINDOW = 50; // keep newest N messages live
const COMPACT_THRESHOLD = 200; // only compact if total > this
const STALE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const BATCH_CAP = 50; // max sessions per cron tick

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

// ─── Internal helpers (queries + mutations used by the action) ──────

export const _loadCompactionPlan = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const all = await ctx.db
      .query("messages")
      .withIndex("by_sessionId_timestamp", (q) => q.eq("sessionId", sessionId))
      .order("asc")
      .collect();

    const session = await latestSessionBySessionId(ctx, sessionId);

    return { messages: all, session };
  },
});

export const _applyCompaction = internalMutation({
  args: {
    sessionDocId: v.id("sessions"),
    newBlobId: v.id("_storage"),
    count: v.number(),
    cutoffTs: v.number(),
    toDeleteIds: v.array(v.id("messages")),
    previousBlobId: v.optional(v.id("_storage")),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.sessionDocId, {
      compressedHistoryId: args.newBlobId,
      compressedHistoryCount: args.count,
      compressedHistoryCutoff: args.cutoffTs,
    });
    for (const id of args.toDeleteIds) {
      await ctx.db.delete(id);
    }
    if (args.previousBlobId) {
      try {
        await ctx.storage.delete(args.previousBlobId);
      } catch {
        // best-effort
      }
    }
  },
});

export const _listStaleSessions = internalQuery({
  args: {},
  handler: async (ctx) => {
    const stale = await ctx.db
      .query("sessions")
      .filter((q) => q.lt(q.field("lastActivity"), Date.now() - STALE_MS))
      .take(BATCH_CAP);
    return stale.map((s) => s.sessionId);
  },
});

// ─── Action: compact a single session ───────────────────────────────

type CompactResult =
  | { skipped: true; reason: string; total?: number }
  | { compacted: number; totalInBlob: number; cutoffTs: number };

export const compactSession = internalAction({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }): Promise<CompactResult> => {
    const { messages: all, session } = await ctx.runQuery(
      internal.compactHistory._loadCompactionPlan,
      { sessionId },
    );

    if (!session) {
      return { skipped: true, reason: "no_session" };
    }
    if (all.length < COMPACT_THRESHOLD) {
      return { skipped: true, reason: "below_threshold", total: all.length };
    }

    const cutoffIdx = all.length - LIVE_WINDOW;
    const toCompress = all.slice(0, cutoffIdx);
    if (toCompress.length === 0) {
      return { skipped: true, reason: "nothing_to_compress" };
    }
    const cutoffTs = toCompress[toCompress.length - 1]!.timestamp;

    // Strip Convex-only fields from the rows we're about to serialize.
    let merged = toCompress.map(({ _id, _creationTime, ...m }) => m);

    // Merge with any existing blob, oldest-first.
    const previousBlobId: Id<"_storage"> | undefined =
      session.compressedHistoryId;
    if (previousBlobId) {
      try {
        // Prefer `ctx.storage.get()` — it returns the blob directly without
        // an HTTP round-trip. `getUrl()` + fetch() is only needed from
        // environments that can't reach the storage syscall (e.g. clients).
        const existingBlob = await ctx.storage.get(previousBlobId);
        if (existingBlob) {
          const existing = await decompressMessages(
            new Response(existingBlob),
          );
          merged = [...existing, ...merged];
        }
      } catch (err) {
        console.warn("history.compact.existing_blob_unreadable", {
          sessionId,
          error: (err as Error)?.message,
        });
      }
    }

    const compressed = await compressMessages(merged);
    const newBlobId = await ctx.storage.store(
      new Blob([compressed as BlobPart]),
    );

    await ctx.runMutation(internal.compactHistory._applyCompaction, {
      sessionDocId: session._id,
      newBlobId,
      count: merged.length,
      cutoffTs,
      toDeleteIds: toCompress.map((m) => m._id),
      previousBlobId,
    });

    return {
      compacted: toCompress.length,
      totalInBlob: merged.length,
      cutoffTs,
    };
  },
});

// ─── Action: compact every stale session (daily cron entry) ─────────

export const compactAllStaleSessions = internalAction({
  args: {},
  handler: async (ctx) => {
    const sessionIds: string[] = await ctx.runQuery(
      internal.compactHistory._listStaleSessions,
      {},
    );

    let sessionsProcessed = 0;
    let messagesCompacted = 0;
    for (const sessionId of sessionIds) {
      const result: CompactResult = await ctx.runAction(
        internal.compactHistory.compactSession,
        { sessionId },
      );
      sessionsProcessed += 1;
      if ("compacted" in result) messagesCompacted += result.compacted;
    }

    return { sessionsProcessed, messagesCompacted };
  },
});
