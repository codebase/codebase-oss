/**
 * Deploy connections + deployment history — Convex layer.
 *
 * Writes are `internalMutation` so only the backend (holding the
 * encryption key) can persist OAuth tokens. Reads are public queries.
 *
 * Reference: .settings/features/feature-one-click-deploy.md
 */
import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import { requireCallerExternalId } from "./authHelpers";

const providerValidator = v.union(
  v.literal("vercel"),
  v.literal("netlify"),
  v.literal("digitalocean"),
  v.literal("github-pages"),
);

const deploymentProviderValidator = v.union(
  v.literal("vercel"),
  v.literal("netlify"),
  v.literal("codebase"),
  v.literal("digitalocean"),
  v.literal("github-pages"),
);

const deploymentStatusValidator = v.union(
  v.literal("pending"),
  v.literal("building"),
  v.literal("ready"),
  v.literal("error"),
);

// ─── Connection storage ─────────────────────────────────────────────

/**
 * Upsert an OAuth connection for a user+provider. De-duplicates so a
 * second authorization from the same account rotates the token in place
 * rather than creating a parallel row.
 */
export const upsertConnection = internalMutation({
  args: {
    userId: v.string(),
    provider: providerValidator,
    accessToken: v.string(),
    refreshToken: v.optional(v.string()),
    teamId: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("deployConnections")
      .withIndex("by_userId_provider", (q) =>
        q.eq("userId", args.userId).eq("provider", args.provider),
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        accessToken: args.accessToken,
        refreshToken: args.refreshToken,
        teamId: args.teamId,
        expiresAt: args.expiresAt,
        connectedAt: now,
      });
      return existing._id;
    }

    return await ctx.db.insert("deployConnections", {
      userId: args.userId,
      provider: args.provider,
      accessToken: args.accessToken,
      refreshToken: args.refreshToken,
      teamId: args.teamId,
      expiresAt: args.expiresAt,
      connectedAt: now,
    });
  },
});

/**
 * Fetch a stored connection for backend use. Returns null when the user
 * has not authorized the provider. Callers decrypt the accessToken via
 * backend/lib/tokenCrypto before hitting the provider API.
 */
export const getConnection = internalQuery({
  args: {
    userId: v.string(),
    provider: providerValidator,
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("deployConnections")
      .withIndex("by_userId_provider", (q) =>
        q.eq("userId", args.userId).eq("provider", args.provider),
      )
      .unique();
  },
});

/**
 * List the providers a user has connected. Frontend reads this to show
 * the ✓ badge next to already-connected providers in the Deploy dropdown.
 * Does NOT return tokens.
 */
export const listConnections = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireCallerExternalId(ctx);
    const rows = await ctx.db
      .query("deployConnections")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    return rows.map((row) => ({
      provider: row.provider,
      teamId: row.teamId,
      connectedAt: row.connectedAt,
      expiresAt: row.expiresAt,
    }));
  },
});

// ─── Deployment history ─────────────────────────────────────────────

/**
 * Record a fresh deployment attempt. Always inserts — each click of the
 * Deploy button produces a new history row regardless of outcome.
 * Third-party providers record `pending` and poll; a Codebase publish is
 * recorded `building` and finished by updateDeploymentStatus from its
 * background job (a rollback is recorded already finished).
 */
export const recordDeployment = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.string(),
    provider: deploymentProviderValidator,
    deployId: v.string(),
    providerSiteId: v.optional(v.string()),
    status: v.optional(deploymentStatusValidator),
    url: v.optional(v.string()),
    error: v.optional(v.string()),
    cdnPrefix: v.optional(v.string()),
    fileCount: v.optional(v.number()),
    totalBytes: v.optional(v.number()),
    rolledBackFrom: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const status = args.status ?? "pending";
    return await ctx.db.insert("deployments", {
      projectId: args.projectId,
      userId: args.userId,
      provider: args.provider,
      status,
      deployId: args.deployId,
      providerSiteId: args.providerSiteId,
      url: args.url,
      error: args.error,
      cdnPrefix: args.cdnPrefix,
      fileCount: args.fileCount,
      totalBytes: args.totalBytes,
      rolledBackFrom: args.rolledBackFrom,
      errorCode: args.errorCode,
      detail: args.detail,
      createdAt: now,
      ...(status === "ready" || status === "error" ? { completedAt: now } : {}),
    });
  },
});

/** The artifact the project's automatic hostname serves, or null. */
async function liveCodebasePrefix(ctx: QueryCtx, projectId: string): Promise<string | null> {
  const domains = await ctx.db
    .query("projectDomains")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .collect();
  const auto = domains.find((d) => d.type === "auto");
  if (!auto || auto.suspendedAt || !auto.cdnPrefix) return null;
  return auto.cdnPrefix;
}

/**
 * Flag the newest ready Codebase row whose artifact the site serves. A
 * rollback row shares its prefix with the deploy it restored; only the newer
 * of the two is live.
 */
function markLive<T extends Doc<"deployments">>(rows: T[], prefix: string | null): Array<T & { live: boolean }> {
  let found = false;
  return rows.map((row) => {
    const live = !found && !!prefix && row.provider === "codebase" && row.status === "ready" && row.cdnPrefix === prefix;
    if (live) found = true;
    return { ...row, live };
  });
}

/**
 * Find the most recent deployment row for a (projectId, provider) pair
 * that carries a providerSiteId. Used by the Netlify adapter to reuse
 * an existing site instead of creating a new one on every deploy.
 */
export const latestSiteId = internalQuery({
  args: {
    projectId: v.string(),
    provider: deploymentProviderValidator,
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("deployments")
      .withIndex("by_projectId_createdAt", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .take(50);
    for (const row of rows) {
      if (row.provider === args.provider && row.providerSiteId) {
        return row.providerSiteId;
      }
    }
    return null;
  },
});

/**
 * Transition a deployment row through the status lifecycle. Silently
 * no-ops when the row is gone (project deleted mid-deploy) — the caller
 * should not surface an error for that race. With `expectStatus` the patch
 * applies only while the row still has that status, so marking a stale
 * publish interrupted never overwrites one that just finished.
 */
export const updateDeploymentStatus = internalMutation({
  args: {
    deployId: v.string(),
    status: deploymentStatusValidator,
    url: v.optional(v.string()),
    error: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    detail: v.optional(v.string()),
    cdnPrefix: v.optional(v.string()),
    fileCount: v.optional(v.number()),
    totalBytes: v.optional(v.number()),
    expectStatus: v.optional(deploymentStatusValidator),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("deployments")
      .withIndex("by_deployId", (q) => q.eq("deployId", args.deployId))
      .first();
    if (!row) return null;
    if (args.expectStatus !== undefined && row.status !== args.expectStatus) return null;

    const patch: Record<string, unknown> = { status: args.status };
    for (const key of ["url", "error", "errorCode", "detail", "cdnPrefix", "fileCount", "totalBytes"] as const) {
      if (args[key] !== undefined) patch[key] = args[key];
    }
    if (args.status === "ready" || args.status === "error") {
      patch.completedAt = Date.now();
    }
    await ctx.db.patch(row._id, patch);
    return row._id;
  },
});

/**
 * Look up a single deployment row by its provider-assigned deployId.
 * Returns the ownership fields (userId, projectId, provider) the backend
 * authorizes with, plus the status and artifact a status poll or rollback
 * reads. Callers get null when the row doesn't exist so they can 404 cleanly.
 */
export const getDeploymentByDeployId = internalQuery({
  args: { deployId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("deployments")
      .withIndex("by_deployId", (q) => q.eq("deployId", args.deployId))
      .first();
    if (!row) return null;
    return {
      userId: row.userId,
      projectId: row.projectId,
      provider: row.provider,
      providerSiteId: row.providerSiteId,
      deployId: row.deployId,
      status: row.status,
      url: row.url,
      error: row.error,
      cdnPrefix: row.cdnPrefix,
      fileCount: row.fileCount,
      totalBytes: row.totalBytes,
      rolledBackFrom: row.rolledBackFrom,
      errorCode: row.errorCode,
      detail: row.detail,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
    };
  },
});

/**
 * Per-project deployment history, most recent first. Backs the
 * Deployments tab in the workspace right panel.
 */
export const listDeployments = internalQuery({
  args: {
    projectId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("deployments")
      .withIndex("by_projectId_createdAt", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .take(args.limit ?? 20);
    return markLive(rows, await liveCodebasePrefix(ctx, args.projectId));
  },
});

/**
 * A Codebase publish still `building` this long after it started lost its
 * background job (a backend restart). Matches the backend's default
 * CODEBASE_PUBLISH_STALE_MS (services/codebaseDeployStatus.js).
 */
const CODEBASE_PUBLISH_STALE_MS = 20 * 60 * 1000;

function isStaleCodebasePublish(row: Doc<"deployments">, now: number): boolean {
  return row.provider === "codebase"
    && (row.status === "building" || row.status === "pending")
    && now - row.createdAt > CODEBASE_PUBLISH_STALE_MS;
}

/** Client history is owner-scoped; the backend's unrestricted query stays internal. */
export const listMyDeployments = query({
  args: { projectId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const userId = await requireCallerExternalId(ctx);
    const limit = args.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new Error("limit must be an integer between 1 and 50");
    }
    const project = await ctx.db.query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId)).unique();
    if (!project || project.userId !== userId) return [];
    const rows = await ctx.db.query("deployments")
      .withIndex("by_projectId_createdAt", (q) => q.eq("projectId", args.projectId))
      .order("desc").take(limit);
    const marked = markLive(rows, await liveCodebasePrefix(ctx, args.projectId));
    const now = Date.now();
    return marked.filter((row) => row.userId === userId).map((row) => {
      const stale = isStaleCodebasePublish(row, now);
      const errorCode = stale ? "interrupted" : row.errorCode;
      return {
        _id: row._id,
        deployId: row.deployId,
        provider: row.provider,
        status: stale ? "error" as const : row.status,
        url: row.url,
        error: stale ? "The publish stopped before it finished. Publish again." : row.error,
        ...(errorCode ? { errorCode } : {}),
        createdAt: row.createdAt,
        completedAt: row.completedAt,
        live: row.live,
        ...(row.rolledBackFrom ? { rolledBackFrom: row.rolledBackFrom } : {}),
      };
    });
  },
});
