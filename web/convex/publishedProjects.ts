import { query } from "./_generated/server";
import { v } from "convex/values";

/**
 * Paginated public discovery of published projects.
 * Used by `GET /api/cli/published` to power `codebase clone <handle>`.
 *
 * Filters:
 *   - author:  exact match on userId
 *   - tag:     project must include this tag in its tags array
 *   - q:       free-text substring match on title or description
 *
 * Returns newest-first; cursor is the standard Convex pagination opaque
 * string. Caller bounds the page size; the route handler caps at 100.
 */
export const listPublic = query({
  args: {
    author: v.optional(v.string()),
    tag: v.optional(v.string()),
    q: v.optional(v.string()),
    limit: v.number(),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, { author, tag, q, limit, cursor }) => {
    const page = await ctx.db
      .query("publishedProjects")
      .withIndex("by_published", (idx) => idx.eq("isPublished", true))
      .order("desc")
      .paginate({ cursor: cursor ?? null, numItems: limit });

    const needle = q ? q.toLowerCase() : null;
    const filtered = page.page.filter((p) => {
      if (author && p.userId !== author) return false;
      if (tag && !p.tags.includes(tag)) return false;
      if (needle) {
        const hay = `${p.title}\n${p.description}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    return {
      projects: filtered,
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});
