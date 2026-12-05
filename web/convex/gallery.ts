/**
 * Convex Gallery — Published project management.
 *
 * Replaces: PG published_projects table + services/galleryService.js.
 */
import { query, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";

// ─── Publish a project ──────────────────────────────────────────────
export const publish = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.string(),
    title: v.string(),
    description: v.string(),
    originalPrompt: v.string(),
    tags: v.array(v.string()),
    model: v.optional(v.string()),
    provider: v.optional(v.string()),
    sourceProjectDir: v.string(),
    snapshotDir: v.string(),
    // Q-48 trust signals (optional so older callers keep working)
    securityBadge: v.optional(v.string()),
    sastClean: v.optional(v.boolean()),
    scaffoldId: v.optional(v.string()),
    publisherVerified: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    // Check if already published
    const existing = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    const now = Date.now();

    if (existing) {
      if (existing.userId !== args.userId) {
        throw new Error(
          "Only the original publisher can re-publish this project",
        );
      }
      // Re-publish (update metadata + refreshed trust signals)
      await ctx.db.patch(existing._id, {
        title: args.title,
        description: args.description,
        tags: args.tags,
        isPublished: true,
        publishedAt: now,
        unpublishedAt: undefined,
        securityBadge: args.securityBadge,
        sastClean: args.sastClean,
        scaffoldId: args.scaffoldId,
        publisherVerified: args.publisherVerified,
      });
      return existing._id;
    }

    return await ctx.db.insert("publishedProjects", {
      ...args,
      isPublished: true,
      publishedAt: now,
      viewCount: 0,
      forkCount: 0,
    });
  },
});

// ─── Unpublish a project ────────────────────────────────────────────
export const unpublish = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) return;
    if (project.userId !== args.userId) {
      throw new Error("Only the publisher can unpublish this project");
    }
    await ctx.db.patch(project._id, {
      isPublished: false,
      unpublishedAt: Date.now(),
    });
  },
});

// Filtering/sorting works over this many most-recent published projects;
// the list used to .collect() the whole gallery on every (reactive) read.
const GALLERY_SCAN_LIMIT = 1000;
const GALLERY_MAX_PAGE = 100;

/** The card fields a browser may see — never server paths or the owner id. */
function publicCard(p: Doc<"publishedProjects">) {
  return {
    _id: p._id,
    projectId: p.projectId,
    title: p.title,
    description: p.description,
    tags: p.tags,
    model: p.model,
    provider: p.provider,
    publishedAt: p.publishedAt,
    viewCount: p.viewCount,
    forkCount: p.forkCount,
    securityBadge: p.securityBadge,
    sastClean: p.sastClean,
    scaffoldId: p.scaffoldId,
    publisherVerified: p.publisherVerified,
  };
}

// ─── List published projects (paginated, sortable) ─────────────────
export const list = query({
  args: {
    limit: v.optional(v.number()),
    tag: v.optional(v.string()),
    search: v.optional(v.string()),
    sort: v.optional(v.string()), // "recent" | "views" | "forks"
  },
  handler: async (ctx, args) => {
    let projects = await ctx.db
      .query("publishedProjects")
      .withIndex("by_published", (q) => q.eq("isPublished", true))
      .order("desc")
      .take(GALLERY_SCAN_LIMIT);

    // Filter by tag if provided
    if (args.tag) {
      projects = projects.filter((p) =>
        p.tags.some((t) => t.toLowerCase() === args.tag!.toLowerCase())
      );
    }

    // Filter by search term
    if (args.search) {
      const searchLower = args.search.toLowerCase();
      projects = projects.filter(
        (p) =>
          p.title.toLowerCase().includes(searchLower) ||
          p.description.toLowerCase().includes(searchLower) ||
          p.originalPrompt.toLowerCase().includes(searchLower)
      );
    }

    // Sort
    const sort = args.sort || "recent";
    if (sort === "views") {
      projects.sort((a, b) => b.viewCount - a.viewCount);
    } else if (sort === "forks") {
      projects.sort((a, b) => b.forkCount - a.forkCount);
    }
    // "recent" is default (already ordered by publishedAt desc)

    const limit = Math.min(Math.max(args.limit ?? 50, 1), GALLERY_MAX_PAGE);
    return projects.slice(0, limit).map(publicCard);
  },
});

// ─── Get a published project by ID ──────────────────────────────────
export const get = query({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();
    return project?.isPublished ? project : null;
  },
});

// ─── Get published projects by user ─────────────────────────────────
export const listByUser = query({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const projects = await ctx.db
      .query("publishedProjects")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .order("desc")
      .collect();
    return projects.filter((project) => project.isPublished);
  },
});

// ─── Increment view count ───────────────────────────────────────────
export const incrementViewCount = internalMutation({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (project?.isPublished) {
      await ctx.db.patch(project._id, {
        viewCount: project.viewCount + 1,
      });
    }
  },
});

// ─── Increment fork count ───────────────────────────────────────────
export const incrementForkCount = internalMutation({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (project?.isPublished) {
      await ctx.db.patch(project._id, {
        forkCount: project.forkCount + 1,
      });
    }
  },
});

// ─── Check publish status ───────────────────────────────────────────
export const getPublishStatus = query({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) return { isPublished: false };

    return {
      isPublished: project.isPublished,
      publishedAt: project.publishedAt,
      viewCount: project.viewCount,
      forkCount: project.forkCount,
    };
  },
});

// ─── List all gallery entries (admin/migration) ─────────────────────
// internalQuery — dumps every published project row. Has no frontend caller;
// exposing it publicly let any browser client enumerate the whole table.
export const listAll = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("publishedProjects").collect();
  },
});

// ─── Patch path fields (migration) ──────────────────────────────────
export const patchPaths = internalMutation({
  args: {
    projectId: v.string(),
    sourceProjectDir: v.optional(v.string()),
    snapshotDir: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) return;

    const updates: Record<string, string> = {};
    if (args.sourceProjectDir !== undefined) updates.sourceProjectDir = args.sourceProjectDir;
    if (args.snapshotDir !== undefined) updates.snapshotDir = args.snapshotDir;

    if (Object.keys(updates).length > 0) {
      await ctx.db.patch(project._id, updates);
    }
  },
});
