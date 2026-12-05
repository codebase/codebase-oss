/**
 * Admin moderation API — takedown for content the platform hosts publicly.
 *
 * We serve user-authored HTML from `publishedProjects` (via `projectDomains`)
 * and a public prompt library from `prompts` where `visibility === "public"`.
 * Before this module the only way to remove either was a developer with
 * database access, which is not an "expeditious removal" path.
 *
 * Takedown flips the Convex flag the public list reads and suspends every
 * domain row of the project, which the wildcard edge (routes/publishedSites)
 * answers with 410. Purging the CDN snapshot is a delivery concern and is not
 * silently claimed here.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./auth";
import { writeAudit } from "./audit";

/** See the note on SEARCH_SCAN in admin/access.ts — same contract. */
const SEARCH_SCAN = 2000;

function matches(haystack: Array<string | null | undefined>, needle: string): boolean {
  return haystack.some((value) => (value ?? "").toLowerCase().includes(needle));
}

/** One indexed pass per distinct externalId, then a Map join. */
async function emailsByExternalId(ctx: any, ids: string[]) {
  const out = new Map<string, string | null>();
  for (const externalId of new Set(ids)) {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q: any) => q.eq("externalId", externalId))
      .unique();
    out.set(externalId, user?.email ?? null);
  }
  return out;
}

// ─── Published sites ──────────────────────────────────────────────────
export const publishedQueue = query({
  args: {
    callerExternalId: v.optional(v.string()),
    published: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 200, 500);
    const isPublished = args.published ?? true;

    const rows = await ctx.db
      .query("publishedProjects")
      .withIndex("by_published", (q) => q.eq("isPublished", isPublished))
      .order("desc")
      .take(limit);

    const emails = await emailsByExternalId(ctx, rows.map((r) => r.userId));

    // Hostnames are how an operator actually verifies "is this the thing the
    // complaint is about", so resolve them alongside the row.
    const decorated = [];
    for (const r of rows) {
      const domains = await ctx.db
        .query("projectDomains")
        .withIndex("by_projectId", (q) => q.eq("projectId", r.projectId))
        .take(5);
      decorated.push({
        _id: String(r._id),
        projectId: r.projectId,
        userId: r.userId,
        email: emails.get(r.userId) ?? null,
        title: r.title,
        description: r.description,
        tags: r.tags,
        isPublished: r.isPublished,
        publishedAt: r.publishedAt,
        unpublishedAt: r.unpublishedAt ?? null,
        viewCount: r.viewCount,
        forkCount: r.forkCount,
        securityBadge: r.securityBadge ?? "unknown",
        sastClean: r.sastClean ?? null,
        publisherVerified: r.publisherVerified ?? false,
        hostnames: domains.map((d) => d.hostname),
      });
    }

    return { rows: decorated, truncated: rows.length >= limit };
  },
});

async function setPublished(
  ctx: any,
  opts: { id: any; publish: boolean; reason: string; actor: string },
) {
  const row = await ctx.db.get(opts.id);
  if (!row) throw new Error("admin: published project not found");

  // Idempotent — already in the requested state writes no second audit row.
  if (row.isPublished === opts.publish) {
    return { ok: true, changed: false };
  }

  const now = Date.now();
  await ctx.db.patch(row._id, {
    isPublished: opts.publish,
    ...(opts.publish ? { publishedAt: now } : { unpublishedAt: now }),
  });

  // Same transaction as the flag: the edge reads the domain row per request,
  // so the hosted site stops (or resumes) with this commit.
  const domains = await ctx.db
    .query("projectDomains")
    .withIndex("by_projectId", (q: any) => q.eq("projectId", row.projectId))
    .collect();
  for (const domain of domains) {
    await ctx.db.patch(domain._id, {
      suspendedAt: opts.publish ? undefined : now,
      updatedAt: now,
    });
  }

  await writeAudit(ctx, {
    actor: opts.actor,
    action: opts.publish ? "moderation.site.restore" : "moderation.site.takedown",
    targetType: "publishedProject",
    targetId: String(row._id),
    before: { isPublished: row.isPublished, title: row.title },
    after: { isPublished: opts.publish, projectId: row.projectId, domainsSuspended: opts.publish ? 0 : domains.length },
    reason: opts.reason,
  });
  return { ok: true, changed: true };
}

export const takedown = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    publishedId: v.id("publishedProjects"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");
    return await setPublished(ctx, {
      id: args.publishedId,
      publish: false,
      reason,
      actor,
    });
  },
});

export const restore = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    publishedId: v.id("publishedProjects"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");
    return await setPublished(ctx, {
      id: args.publishedId,
      publish: true,
      reason,
      actor,
    });
  },
});

// ─── Public prompts ───────────────────────────────────────────────────
export const publicPrompts = query({
  args: {
    callerExternalId: v.optional(v.string()),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const needle = (args.search ?? "").trim().toLowerCase();
    const scan = needle ? SEARCH_SCAN : Math.min(args.limit ?? 200, 500);

    const raw = await ctx.db
      .query("prompts")
      .withIndex("by_visibility", (q) => q.eq("visibility", "public"))
      .order("desc")
      .take(scan);

    const emails = await emailsByExternalId(ctx, raw.map((r) => r.userId));
    const rows = needle
      ? raw.filter((r) =>
          // Body included: moderation searches are usually for the offending
          // phrase, not the title someone gave it.
          matches([r.title, r.content, r.userId, emails.get(r.userId), ...r.tags], needle),
        )
      : raw;

    return {
      searched: !!needle,
      searchScanned: raw.length,
      searchBound: scan,
      rows: rows.map((r) => ({
        _id: String(r._id),
        userId: r.userId,
        email: emails.get(r.userId) ?? null,
        title: r.title,
        // Enough to judge the prompt without pulling an unbounded blob into
        // the operator's browser.
        excerpt: r.content.slice(0, 400),
        contentLength: r.content.length,
        tags: r.tags,
        usageCount: r.usageCount,
        updatedAt: r.updatedAt,
      })),
      truncated: raw.length >= scan,
    };
  },
});

export const unshare = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    promptId: v.id("prompts"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const prompt = await ctx.db.get(args.promptId);
    if (!prompt) throw new Error("admin: prompt not found");
    if (prompt.visibility === "private") return { ok: true, changed: false };

    await ctx.db.patch(prompt._id, {
      visibility: "private" as const,
      updatedAt: Date.now(),
    });

    // The tag side-index is what powers public browsing; leaving its rows
    // behind would keep the prompt discoverable by tag after unsharing.
    const tagRows = await ctx.db
      .query("promptTags")
      .withIndex("by_promptId", (q) => q.eq("promptId", prompt._id))
      .take(100);
    for (const row of tagRows) {
      if (row.scope === "system") await ctx.db.delete(row._id);
    }

    await writeAudit(ctx, {
      actor,
      action: "moderation.prompt.unshare",
      targetType: "prompt",
      targetId: String(prompt._id),
      before: { visibility: "public", title: prompt.title },
      after: { visibility: "private", tagRowsRemoved: tagRows.length },
      reason,
    });
    return { ok: true, changed: true };
  },
});
