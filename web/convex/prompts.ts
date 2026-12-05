import { query, mutation, internalAction, internalQuery, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";

// ─── Create a prompt ──────────────────────────────────────────────────
// Backend-only: the trusted prompts service is the sole writer. As a public
// mutation this let any caller author a prompt attributed to another user.
export const create = internalMutation({
  args: {
    userId: v.string(),
    title: v.string(),
    content: v.string(),
    description: v.optional(v.string()),
    tags: v.array(v.string()),
    visibility: v.union(v.literal("private"), v.literal("public")),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const id = await ctx.db.insert("prompts", {
      userId: args.userId,
      title: args.title,
      content: args.content,
      description: args.description,
      tags: args.tags,
      visibility: args.visibility,
      usageCount: 0,
      isFavorited: false,
      createdAt: now,
      updatedAt: now,
    });
    await insertPromptTags(ctx, id, args.userId, args.tags, now);
    return id;
  },
});

// ─── Update a prompt ──────────────────────────────────────────────────
export const update = internalMutation({
  args: {
    id: v.id("prompts"),
    userId: v.optional(v.string()),
    title: v.optional(v.string()),
    content: v.optional(v.string()),
    description: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    visibility: v.optional(v.union(v.literal("private"), v.literal("public"))),
  },
  handler: async (ctx, args) => {
    // internalMutation: not browser-reachable. The only caller is the authed
    // Express route (v1/prompts.js, requirePromptIdentity) which derives userId
    // from the session/API key, never from the request body — so the supplied
    // userId is a verified identity here, not a client claim (C1-residual).
    const existing = await ctx.db.get(args.id);
    if (!existing || !args.userId || existing.userId !== args.userId) {
      throw new Error("Only the prompt owner can update it");
    }
    const { id, userId: _u, ...fields } = args;
    const now = Date.now();
    const updates: Record<string, unknown> = { updatedAt: now };
    if (fields.title !== undefined) updates.title = fields.title;
    if (fields.content !== undefined) updates.content = fields.content;
    if (fields.description !== undefined) updates.description = fields.description;
    if (fields.tags !== undefined) updates.tags = fields.tags;
    if (fields.visibility !== undefined) updates.visibility = fields.visibility;
    await ctx.db.patch(id, updates);

    // Keep the tag side-index aligned when tags change.
    if (fields.tags !== undefined) {
      const owner = await ctx.db.get(id);
      if (owner) {
        await deletePromptTags(ctx, id);
        await insertPromptTags(ctx, id, owner.userId, fields.tags, now);
      }
    }
  },
});

// ─── Toggle favorite ──────────────────────────────────────────────────
export const toggleFavorite = internalMutation({
  args: {
    id: v.id("prompts"),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const prompt = await ctx.db.get(args.id);
    if (!prompt) return;
    if (!args.userId || prompt.userId !== args.userId) {
      throw new Error("Only the prompt owner can toggle favorite");
    }
    await ctx.db.patch(args.id, {
      isFavorited: !prompt.isFavorited,
      updatedAt: Date.now(),
    });
  },
});

// ─── Increment usage count ────────────────────────────────────────────
export const incrementUsage = internalMutation({
  args: { id: v.id("prompts") },
  handler: async (ctx, args) => {
    const prompt = await ctx.db.get(args.id);
    if (!prompt) return;
    await ctx.db.patch(args.id, {
      usageCount: prompt.usageCount + 1,
      updatedAt: Date.now(),
    });
  },
});

// ─── Increment edit count ─────────────────────────────────────────────
// Fired once per modal edit session (Phase 2.6 telemetry).
// High editCount / usageCount ratio signals a curated prompt users keep
// tweaking — a candidate for upstream catalog improvements.
export const incrementEditCount = internalMutation({
  args: { id: v.id("prompts") },
  handler: async (ctx, args) => {
    const prompt = await ctx.db.get(args.id);
    if (!prompt) return;
    await ctx.db.patch(args.id, {
      editCount: (prompt.editCount ?? 0) + 1,
    });
  },
});

// ─── Delete a prompt ──────────────────────────────────────────────────
export const remove = internalMutation({
  args: {
    id: v.id("prompts"),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const prompt = await ctx.db.get(args.id);
    if (!prompt || !args.userId || prompt.userId !== args.userId) {
      throw new Error("Only the prompt owner can delete it");
    }
    await deletePromptTags(ctx, args.id);
    await ctx.db.delete(args.id);
  },
});

// ─── List user's prompts ──────────────────────────────────────────────
export const listByUser = internalQuery({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("prompts")
      .withIndex("by_userId_updatedAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(args.limit ?? 100);
  },
});

// ─── List public prompts (community) ──────────────────────────────────
export const listPublic = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("prompts")
      .withIndex("by_visibility", (q) => q.eq("visibility", "public"))
      .order("desc")
      .take(args.limit ?? 50);
  },
});

// ─── Get single prompt ────────────────────────────────────────────────
export const get = internalQuery({
  args: { id: v.id("prompts") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

// ─── Get all unique tags for a user ───────────────────────────────────
// No live caller, and it returned tag names from another user's *private*
// prompts (no visibility filter), so it stays internal.
export const listTags = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const prompts = await ctx.db
      .query("prompts")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();
    const tagSet = new Set<string>();
    for (const p of prompts) {
      for (const t of p.tags) tagSet.add(t);
    }
    return Array.from(tagSet).sort();
  },
});

// ─── List shared/system prompts (first page, legacy compat) ───────────
// Returns first 200 prompts. Use listSharedPaginated for full access.
export const listShared = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("prompts")
      .withIndex("by_userId", (q) => q.eq("userId", "system"))
      .order("desc")
      .take(200);
  },
});

// ─── Search/browse shared prompts (paginated) ─────────────────────────
// Server-side search + tag filter so the client only ever holds the
// current page. When `query` is set, uses the search index on title;
// otherwise falls back to reverse-chronological by userId.
//
// Tag filter is applied after the indexed read — a page may return
// fewer items than requested when tag doesn't match, but the paginator
// will ask for more.
export const searchShared = query({
  args: {
    query: v.optional(v.string()),
    tag: v.optional(v.string()),
    paginationOpts: v.any(),
  },
  handler: async (ctx, args) => {
    const q = (args.query ?? "").trim();
    const result = q
      ? await ctx.db
          .query("prompts")
          .withSearchIndex("search_title", (s) =>
            s.search("title", q).eq("userId", "system"),
          )
          .paginate(args.paginationOpts)
      : await ctx.db
          .query("prompts")
          .withIndex("by_userId", (i) => i.eq("userId", "system"))
          .order("desc")
          .paginate(args.paginationOpts);

    if (args.tag) {
      const t = args.tag.toLowerCase();
      return {
        ...result,
        page: result.page.filter((p) =>
          p.tags.some((pt) => pt.toLowerCase() === t),
        ),
      };
    }
    return result;
  },
});

// ─── Paginated shared prompts (for usePaginatedQuery) ─────────────────
// Works with Convex's built-in usePaginatedQuery on the client.
export const listSharedPaginated = query({
  args: {
    tag: v.optional(v.string()),
    paginationOpts: v.any(),
  },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("prompts")
      .withIndex("by_userId", (q) => q.eq("userId", "system"))
      .order("desc")
      .paginate(args.paginationOpts);

    if (args.tag) {
      const t = args.tag.toLowerCase();
      return {
        ...result,
        page: result.page.filter((p) =>
          p.tags.some((pt) => pt.toLowerCase() === t),
        ),
      };
    }

    return result;
  },
});

// ─── Count shared prompts ────────────────────────────────────────────
// Uses a small .take() to avoid 15s syscall timeout on self-hosted Convex.
// The paginated query loads the real total client-side.
export const countShared = query({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db
      .query("prompts")
      .withIndex("by_userId", (q) => q.eq("userId", "system"))
      .take(500);
    return all.length;
  },
});

// ─── Get all unique tags for shared prompts ───────────────────────────
// Samples the first 500 prompts for tags — the seed script uses a fixed set
// of tags so a small sample captures all categories.
export const listSharedTags = query({
  args: {},
  handler: async (ctx) => {
    const prompts = await ctx.db
      .query("prompts")
      .withIndex("by_userId", (q) => q.eq("userId", "system"))
      .take(500);
    const tagSet = new Set<string>();
    for (const p of prompts) {
      for (const t of p.tags) tagSet.add(t);
    }
    return Array.from(tagSet).sort();
  },
});

// ─── Suggestion chip prompts (small sample, not full scan) ────────────
export const listSharedSample = query({
  args: { count: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(args.count ?? 20, 50);
    const prompts = await ctx.db
      .query("prompts")
      .withIndex("by_userId", (q) => q.eq("userId", "system"))
      .order("desc")
      .take(limit);
    return prompts.map((p) => ({
      _id: p._id,
      title: p.title,
      content: p.content.length > 500 ? p.content.slice(0, 500) : p.content,
    }));
  },
});

// ─── Seed shared prompt library ───────────────────────────────────────
// Upserts system prompts by title. Safe to run multiple times.
export const seed = internalMutation({
  args: {
    prompts: v.array(
      v.object({
        title: v.string(),
        content: v.string(),
        description: v.string(),
        tags: v.array(v.string()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    let created = 0;
    let updated = 0;

    for (const prompt of args.prompts) {
      // Check if system prompt with this title already exists (indexed lookup)
      const existing = await ctx.db
        .query("prompts")
        .withIndex("by_userId_title", (q) =>
          q.eq("userId", "system").eq("title", prompt.title)
        )
        .unique();

      if (existing) {
        // Update content if changed
        if (existing.content !== prompt.content || existing.description !== prompt.description) {
          await ctx.db.patch(existing._id, {
            content: prompt.content,
            description: prompt.description,
            tags: prompt.tags,
            updatedAt: now,
          });
          updated++;
        }
      } else {
        const newId = await ctx.db.insert("prompts", {
          userId: "system",
          title: prompt.title,
          content: prompt.content,
          description: prompt.description,
          tags: prompt.tags,
          visibility: "public",
          usageCount: 0,
          isFavorited: false,
          createdAt: now,
          updatedAt: now,
        });
        await insertPromptTags(ctx, newId, "system", prompt.tags, now);
        created++;
      }
    }

    return { created, updated, total: args.prompts.length };
  },
});

// ─── Bulk insert shared prompts (no dedup, for initial 10K seed) ──────
// Use this when seeding from scratch or adding net-new prompts.
// Much faster than `seed` because it skips the duplicate check.
export const seedBulkInsert = internalMutation({
  args: {
    prompts: v.array(
      v.object({
        title: v.string(),
        content: v.string(),
        description: v.string(),
        tags: v.array(v.string()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    for (const prompt of args.prompts) {
      const id = await ctx.db.insert("prompts", {
        userId: "system",
        title: prompt.title,
        content: prompt.content,
        description: prompt.description,
        tags: prompt.tags,
        visibility: "public",
        usageCount: 0,
        isFavorited: false,
        createdAt: now,
        updatedAt: now,
      });
      await insertPromptTags(ctx, id, "system", prompt.tags, now);
    }
    return { created: args.prompts.length };
  },
});

// ─── Save a shared prompt to user's library ───────────────────────────
export const saveToLibrary = internalMutation({
  args: {
    userId: v.string(),
    sourcePromptId: v.id("prompts"),
  },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourcePromptId);
    // Only a shared (public) prompt, or the caller's own, may be copied. A
    // private prompt answers "not found" so its existence is not revealed.
    if (!source || (source.visibility !== "public" && source.userId !== args.userId)) {
      throw new Error("Prompt not found");
    }

    // Prevent duplicates: check if user already saved a prompt with the same title & content
    const existing = await ctx.db
      .query("prompts")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();
    const alreadySaved = existing.some(
      (p) => p.title === source.title && p.content === source.content
    );
    if (alreadySaved) {
      throw new Error("This prompt is already in your library");
    }

    const now = Date.now();
    const id = await ctx.db.insert("prompts", {
      userId: args.userId,
      title: source.title,
      content: source.content,
      description: source.description,
      tags: source.tags,
      visibility: "private",
      usageCount: 0,
      isFavorited: false,
      createdAt: now,
      updatedAt: now,
    });
    await insertPromptTags(ctx, id, args.userId, source.tags ?? [], now);
    return id;
  },
});

// ─── Shared library aggregated stats ──────────────────────────────────
// `searchShared` only ever returns the current page, so the client can't
// derive an accurate total prompt count or per-tag count from it. We keep
// a single `sharedPromptStats` row updated by `recomputeSharedStats` and
// surface it via `listSharedStats` for the community page sidebar/header.

export const _listSystemPromptTagsBatch = internalQuery({
  args: { paginationOpts: v.any() },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("prompts")
      .withIndex("by_userId", (q) => q.eq("userId", "system"))
      .order("desc")
      .paginate(args.paginationOpts);
    return {
      tagsPage: result.page.map((p) => p.tags),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

export const _writeSharedPromptStats = internalMutation({
  args: {
    counts: v.array(v.object({ tag: v.string(), count: v.number() })),
    totalPrompts: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("sharedPromptStats")
      .withIndex("by_kind", (q) => q.eq("kind", "v1"))
      .unique();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        counts: args.counts,
        totalPrompts: args.totalPrompts,
        computedAt: now,
      });
    } else {
      await ctx.db.insert("sharedPromptStats", {
        kind: "v1",
        counts: args.counts,
        totalPrompts: args.totalPrompts,
        computedAt: now,
      });
    }
  },
});

// Run after seeding: `npx convex run prompts:recomputeSharedStats`.
// Pages internal queries instead of one .collect() so we stay under the
// per-query byte budget on libraries with thousands of prompts.
export const recomputeSharedStats = internalAction({
  args: {},
  handler: async (ctx): Promise<{ totalPrompts: number; tagCount: number }> => {
    const counts = new Map<string, number>();
    let total = 0;
    let cursor: string | null = null;
    while (true) {
      const result: {
        tagsPage: string[][];
        isDone: boolean;
        continueCursor: string;
      } = await ctx.runQuery(internal.prompts._listSystemPromptTagsBatch, {
        paginationOpts: { numItems: 500, cursor },
      });
      for (const tags of result.tagsPage) {
        total++;
        for (const t of tags) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      if (result.isDone) break;
      cursor = result.continueCursor;
    }
    const sorted = [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count);
    await ctx.runMutation(internal.prompts._writeSharedPromptStats, {
      counts: sorted,
      totalPrompts: total,
    });
    return { totalPrompts: total, tagCount: sorted.length };
  },
});

export const listSharedStats = query({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("sharedPromptStats")
      .withIndex("by_kind", (q) => q.eq("kind", "v1"))
      .unique();
    if (!row) return null;
    return {
      counts: row.counts,
      totalPrompts: row.totalPrompts,
      computedAt: row.computedAt,
    };
  },
});

// ─── Tag side-index plumbing ─────────────────────────────────────────────
//
// Convex can't index an array column, so tag-filtered browsing was doing
// paginate-then-filter, which left popular tags returning empty page 1 on
// 11k+ row corpora. The `promptTags` side table flattens
// (tag, scope, promptId) so a tag query becomes an indexed lookup + a
// per-row `ctx.db.get`. Stays in sync via the maintenance helpers below.

function scopeFor(userId: string): string {
  // "system" scope is the curated public catalog; everything else lives
  // in the per-user scope keyed by externalId.
  return userId === "system" ? "system" : `user::${userId}`;
}

async function insertPromptTags(
  ctx: { db: { insert: (table: "promptTags", row: { tag: string; scope: string; promptId: import("./_generated/dataModel").Id<"prompts">; createdAt: number }) => Promise<unknown> } },
  promptId: import("./_generated/dataModel").Id<"prompts">,
  userId: string,
  tags: string[],
  createdAt: number,
) {
  const scope = scopeFor(userId);
  // De-dup case-insensitively but preserve the first-seen casing for display.
  const seen = new Set<string>();
  for (const raw of tags) {
    const t = String(raw ?? "").trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    await ctx.db.insert("promptTags", { tag: key, scope, promptId, createdAt });
  }
}

async function deletePromptTags(
  ctx: { db: import("./_generated/server").MutationCtx["db"] },
  promptId: import("./_generated/dataModel").Id<"prompts">,
) {
  const rows = await ctx.db
    .query("promptTags")
    .withIndex("by_promptId", (q) => q.eq("promptId", promptId))
    .collect();
  for (const row of rows) {
    await ctx.db.delete(row._id);
  }
}

// ─── Indexed tag-filtered browse ─────────────────────────────────────────
// Uses the `promptTags` side table so the tag filter is an O(log n) range
// scan instead of a full-table-with-page-filter walk.
export const listSharedByTagPaginated = query({
  args: {
    tag: v.string(),
    paginationOpts: v.any(),
  },
  handler: async (ctx, args) => {
    const t = String(args.tag ?? "").trim().toLowerCase();
    if (!t) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const result = await ctx.db
      .query("promptTags")
      .withIndex("by_tag_scope_createdAt", (q) =>
        q.eq("tag", t).eq("scope", "system"),
      )
      .order("desc")
      .paginate(args.paginationOpts);

    // Resolve the joined prompts row-by-row. The page is bounded by
    // paginationOpts.numItems so the loop stays under the per-query budget.
    const rows = await Promise.all(
      result.page.map(async (link) => {
        const prompt = await ctx.db.get(link.promptId);
        return prompt;
      }),
    );
    const page = rows.filter((p): p is NonNullable<typeof p> => p !== null);

    return {
      page,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

// ─── Backfill promptTags from existing prompts ───────────────────────────
// One-shot for the schema rollout: walks the prompts corpus in paginated
// batches and writes one promptTags row per (prompt, tag). Idempotent —
// deletes prior tag rows for each prompt before writing fresh ones, so
// re-running after the seed corpus changes is safe.
//
// Run via: npx convex run prompts:backfillPromptTags '{}'
// Or page through manually with --batch-size + cursor.
export const _backfillPromptTagsBatch = internalMutation({
  args: { paginationOpts: v.any() },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("prompts")
      .paginate(args.paginationOpts);
    let written = 0;
    for (const prompt of result.page) {
      await deletePromptTags(ctx, prompt._id);
      await insertPromptTags(
        ctx,
        prompt._id,
        prompt.userId,
        prompt.tags ?? [],
        prompt.createdAt ?? prompt._creationTime,
      );
      written += (prompt.tags ?? []).length;
    }
    return {
      processed: result.page.length,
      tagsWritten: written,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

export const backfillPromptTags = internalAction({
  args: { batchSize: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ prompts: number; tags: number }> => {
    const batchSize = Math.min(Math.max(args.batchSize ?? 200, 50), 1000);
    let cursor: string | null = null;
    let prompts = 0;
    let tags = 0;
    while (true) {
      const result: {
        processed: number;
        tagsWritten: number;
        isDone: boolean;
        continueCursor: string;
      } = await ctx.runMutation(internal.prompts._backfillPromptTagsBatch, {
        paginationOpts: { numItems: batchSize, cursor },
      });
      prompts += result.processed;
      tags += result.tagsWritten;
      if (result.isDone) break;
      cursor = result.continueCursor;
    }
    return { prompts, tags };
  },
});
