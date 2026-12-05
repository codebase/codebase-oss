/**
 * Convex Projects — Lightweight project metadata.
 *
 * Files remain on disk/S3. This table tracks metadata only:
 * status, user ownership, linked session, timestamps.
 *
 * Each project gets a UUID for shareable URLs: /project/[uuid]
 * Visibility defaults to "private" — owner can toggle to "public".
 */
import { query, mutation, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { doActiveProjectCap, doBumpActiveProjectCount, doSetActiveProjectCount } from "./admin/levers";
import { callerExternalId, requireCallerExternalId } from "./authHelpers";

const TERMINAL_STATUSES = new Set(["ready", "completed", "error", "failed", "canceled", "archived"]);
const ACTIVE_STATUSES = ["created", "building"] as const;
const ACTIVE_PROJECT_STALE_MS = 60 * 60 * 1000;

function isCountedActiveProject(project: { status: string; updatedAt: number }, now: number): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(project.status)
    && project.updatedAt >= now - ACTIVE_PROJECT_STALE_MS;
}

async function reconcileActiveProjectCount(ctx: any, userId: string, now: number): Promise<number> {
  let active = 0;
  for (const status of ACTIVE_STATUSES) {
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_userId_status", (q: any) => q.eq("userId", userId).eq("status", status))
      .collect();
    active += projects.filter((project: { status: string; updatedAt: number }) =>
      isCountedActiveProject(project, now)).length;
  }
  await doSetActiveProjectCount(ctx, { userId, active });
  return active;
}

async function projectViewer(ctx: any, supplied?: string): Promise<string | null> {
  const caller = await callerExternalId(ctx);
  if (caller) return caller;
  return supplied?.startsWith("anon_") ? supplied : null;
}

function assertProjectOwner(
  project: { userId?: string | null },
  callerUserId: string | undefined,
  message: string,
) {
  if (!project.userId || project.userId !== callerUserId) {
    throw new Error(message);
  }
}

function canReadProject(project: { userId?: string; visibility?: string }, viewer: string | null): boolean {
  return project.visibility !== "private" || (!!viewer && project.userId === viewer);
}

// ─── Create a project ───────────────────────────────────────────────
export const create = internalMutation({
  args: {
    projectId: v.string(),
    uuid: v.string(), // crypto.randomUUID() from caller
    userId: v.string(),
    sessionId: v.string(),
    slug: v.string(), // kebab-case from prompt
    name: v.optional(v.string()),
    originalPrompt: v.optional(v.string()),
    model: v.optional(v.string()),
    provider: v.optional(v.string()),
    projectDir: v.string(),
    type: v.string(),
    visibility: v.optional(
      v.union(v.literal("private"), v.literal("unlisted"), v.literal("public"))
    ),
  },
  handler: async (ctx, args) => {
    // internalMutation: only the backend (admin key) can reach this, so the
    // supplied userId is trusted. Browser project creation goes through the
    // authed backend session route, never Convex directly.
    const caller = args.userId;
    const now = Date.now();
    const id = await ctx.db.insert("projects", {
      projectId: args.projectId,
      uuid: args.uuid,
      userId: caller,
      sessionId: args.sessionId,
      slug: args.slug,
      name: args.name,
      originalPrompt: args.originalPrompt,
      model: args.model,
      provider: args.provider,
      projectDir: args.projectDir,
      type: args.type,
      visibility: args.visibility ?? "private",
      status: "created",
      fileCount: 0,
      buildCount: 0,
      createdAt: now,
      updatedAt: now,
    });
    // Rebuild the denormalized counter from live project rows on every create.
    // This heals legacy drift from deleted projects, missing terminal updates,
    // and abandoned builds before the access gate reads the counter.
    await reconcileActiveProjectCount(ctx, caller, now);
    return id;
  },
});

// ─── Get project by projectId ───────────────────────────────────────
export const get = query({
  args: {
    projectId: v.string(),
    viewerUserId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();
    if (!project) return null;
    const viewer = await projectViewer(ctx, args.viewerUserId);
    return canReadProject(project, viewer) ? project : null;
  },
});

export const getInternal = internalQuery({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();
  },
});

// ─── Get project by UUID (public URL access) ────────────────────────
// Returns the project if public, or if the caller is the owner.
export const getByUuid = query({
  args: {
    uuid: v.string(),
    viewerUserId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_uuid", (q) => q.eq("uuid", args.uuid))
      .unique();

    if (!project) return null;

    const viewer = await projectViewer(ctx, args.viewerUserId);
    const isOwner = viewer === project.userId;

    // Private projects are only visible to the owner
    if (project.visibility === "private" && !isOwner) return null;

    if (isOwner) return { ...project, isOwner: true as const };
    // A non-owner (public/unlisted) sees what the viewer renders — never the
    // owner id, session, server path, private notes or git remote.
    return {
      ...publicProjectFields(project),
      previewState: project.previewState,
      activePreview: project.activePreview,
      // Withheld from non-owners; typed so callers keep one `sessionId?` shape.
      sessionId: undefined as string | undefined,
      isOwner: false as const,
    };
  },
});

/** Fields of a project anyone may read once it is public. */
function publicProjectFields(project: Doc<"projects">) {
  return {
    _id: project._id,
    _creationTime: project._creationTime,
    projectId: project.projectId,
    uuid: project.uuid,
    name: project.name,
    slug: project.slug,
    originalPrompt: project.originalPrompt,
    model: project.model,
    provider: project.provider,
    type: project.type,
    status: project.status,
    visibility: project.visibility,
    version: project.version,
    fileCount: project.fileCount,
    buildCount: project.buildCount,
    isTemplate: project.isTemplate,
    templateDescription: project.templateDescription,
    forkedFrom: project.forkedFrom,
    forkCount: project.forkCount,
    scaffoldId: project.scaffoldId,
    firstReadyAt: project.firstReadyAt,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

export const getByUuidInternal = internalQuery({
  args: { uuid: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("projects")
      .withIndex("by_uuid", (q) => q.eq("uuid", args.uuid))
      .unique();
  },
});

// ─── List projects by user (owner's dashboard) ─────────────────────
export const listByUser = query({
  args: {
    // Ignored for real users — the owner is the verified token subject (B3), so
    // a caller can't list someone else's projects. An anon caller (no token) may
    // still list their own `anon_` projects: those ids are unguessable UUIDs and
    // carry no sensitive data, and the sidebar needs them.
    userId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const caller = await callerExternalId(ctx);
    const owner = caller ?? (args.userId?.startsWith("anon_") ? args.userId : null);
    if (!owner) return [];
    return await ctx.db
      .query("projects")
      .withIndex("by_userId", (q) => q.eq("userId", owner))
      .order("desc")
      .take(args.limit ?? 50);
  },
});

// ─── List active projects by user (building/created status) ─────────
export const listActive = internalQuery({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const owner = args.userId;
    const all = await ctx.db
      .query("projects")
      .withIndex("by_userId", (q) => q.eq("userId", owner))
      .order("desc")
      .take(args.limit ?? 20);

    return all.filter(
      (p) => p.status === "created" || p.status === "building"
    );
  },
});

// ─── List public projects (gallery/explore) ─────────────────────────
export const listPublic = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("projects")
      .withIndex("by_visibility_updatedAt", (q) =>
        q.eq("visibility", "public")
      )
      .order("desc")
      .take(Math.min(Math.max(args.limit ?? 50, 1), 100));
    return rows.map(publicProjectFields);
  },
});

// ─── Get project by session ─────────────────────────────────────────
export const getBySession = query({
  args: {
    sessionId: v.string(),
    viewerUserId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .unique();
    if (!project) return null;
    const viewer = await projectViewer(ctx, args.viewerUserId);
    return canReadProject(project, viewer) ? project : null;
  },
});

export const getBySessionInternal = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("projects")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .unique();
  },
});

// ─── Update project status ──────────────────────────────────────────
export const updateStatus = internalMutation({
  args: {
    projectId: v.string(),
    status: v.string(),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) return;
    assertProjectOwner(project, args.userId, "Only the project owner can update status");
    const wasInFlight = !TERMINAL_STATUSES.has(project.status);
    const nowTerminal = TERMINAL_STATUSES.has(args.status);
    await ctx.db.patch(project._id, {
      status: args.status,
      updatedAt: Date.now(),
    });
    // Release the lever slot on the first transition from in-flight to a
    // terminal state. `clamped at 0` in the helper protects against
    // double-decrement if the status re-settles (ready → building → ready).
    if (wasInFlight && nowTerminal) {
      await doBumpActiveProjectCount(ctx, { userId: project.userId, delta: -1 });
    }
  },
});

// ─── Update project metadata ────────────────────────────────────────
export const update = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.optional(v.string()),
    name: v.optional(v.string()),
    type: v.optional(v.string()),
    status: v.optional(v.string()),
    model: v.optional(v.string()),
    provider: v.optional(v.string()),
    fileCount: v.optional(v.number()),
    buildCount: v.optional(v.number()),
    visibility: v.optional(
      v.union(v.literal("private"), v.literal("unlisted"), v.literal("public"))
    ),
    galleryListed: v.optional(v.boolean()),
    version: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) return;
    assertProjectOwner(project, args.userId, "Only the project owner can update metadata");

    const { projectId: _, userId: _u, ...updates } = args;
    const filtered = Object.fromEntries(
      Object.entries(updates).filter(([, v]) => v !== undefined)
    );

    await ctx.db.patch(project._id, {
      ...filtered,
      updatedAt: Date.now(),
    });
  },
});

// ─── Set visibility ─────────────────────────────────────────────────
export const setVisibility = mutation({
  args: {
    projectId: v.string(),
    // Ignored when a token is present (the verified subject wins); used only
    // for a tokenless anon caller. Ownership is enforced below regardless (B3).
    userId: v.optional(v.string()),
    visibility: v.union(v.literal("private"), v.literal("unlisted"), v.literal("public")),
  },
  handler: async (ctx, args) => {
    const caller = await requireCallerExternalId(ctx);
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) throw new Error(`Project not found: ${args.projectId}`);
    if (!project.userId || project.userId !== caller)
      throw new Error("Only the project owner can change visibility");

    await ctx.db.patch(project._id, {
      visibility: args.visibility,
      updatedAt: Date.now(),
    });
  },
});

// ─── Rename project (display name only) ─────────────────────────────
export const rename = internalMutation({
  args: {
    projectId: v.string(),
    name: v.string(),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) throw new Error(`Project not found: ${args.projectId}`);
    assertProjectOwner(project, args.userId, "Only the project owner can rename it");

    await ctx.db.patch(project._id, {
      name: args.name,
      updatedAt: Date.now(),
    });
  },
});

// ─── Move project to folder ─────────────────────────────────────────
export const move = internalMutation({
  args: {
    projectId: v.string(),
    folderId: v.optional(v.string()),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) throw new Error(`Project not found: ${args.projectId}`);
    assertProjectOwner(project, args.userId, "Only the project owner can move it");

    await ctx.db.patch(project._id, {
      folderId: args.folderId,
      updatedAt: Date.now(),
    });
  },
});

// ─── Set/unset project as template ────────────────────────────────────
// ─── Update git repository settings ───────────────────────────────────
export const updateGitRepo = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.optional(v.string()),
    gitRepoUrl: v.optional(v.string()),
    gitProvider: v.optional(v.string()),
    gitBranch: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) throw new Error(`Project not found: ${args.projectId}`);
    assertProjectOwner(project, args.userId, "Only the project owner can update git settings");

    const updates: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.gitRepoUrl !== undefined) updates.gitRepoUrl = args.gitRepoUrl || undefined;
    if (args.gitProvider !== undefined) updates.gitProvider = args.gitProvider || undefined;
    if (args.gitBranch !== undefined) updates.gitBranch = args.gitBranch || undefined;

    await ctx.db.patch(project._id, updates);
  },
});

// ─── Update git sync status ──────────────────────────────────────────
export const updateGitSyncStatus = internalMutation({
  args: {
    projectId: v.string(),
    status: v.string(),
    error: v.optional(v.string()),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) throw new Error(`Project not found: ${args.projectId}`);
    assertProjectOwner(project, args.userId, "Only the project owner can update git sync status");

    const updates: Record<string, unknown> = {
      gitSyncStatus: args.status,
      updatedAt: Date.now(),
    };
    if (args.status === 'success') {
      updates.gitLastSyncAt = Date.now();
      updates.gitSyncError = undefined;
    }
    if (args.error) {
      updates.gitSyncError = args.error;
    }

    await ctx.db.patch(project._id, updates);
  },
});

export const setTemplate = internalMutation({
  args: {
    projectId: v.string(),
    isTemplate: v.boolean(),
    templateDescription: v.optional(v.string()),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) throw new Error(`Project not found: ${args.projectId}`);
    assertProjectOwner(project, args.userId, "Only the project owner can manage template status");

    const updates: Record<string, unknown> = {
      isTemplate: args.isTemplate,
      updatedAt: Date.now(),
    };
    // When enabling template, also make the project public
    if (args.isTemplate) {
      updates.visibility = "public";
      if (args.templateDescription) {
        updates.templateDescription = args.templateDescription;
      }
    }
    await ctx.db.patch(project._id, updates);
  },
});

// ─── List projects marked as templates ────────────────────────────────
export const listTemplates = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const all = await ctx.db
      .query("projects")
      .withIndex("by_visibility_updatedAt", (q) => q.eq("visibility", "public"))
      .order("desc")
      .take(args.limit ?? 50);
    return all.filter((p) => p.isTemplate === true);
  },
});

// ─── Update project context (CONTEXT.md / RULES.md) ─────────────────
export const updateContext = internalMutation({
  args: {
    projectId: v.string(),
    contextMd: v.optional(v.string()),
    rulesMd: v.optional(v.string()),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) throw new Error(`Project not found: ${args.projectId}`);
    assertProjectOwner(project, args.userId, "Only the project owner can update context");

    const updates: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.contextMd !== undefined) updates.contextMd = args.contextMd;
    if (args.rulesMd !== undefined) updates.rulesMd = args.rulesMd;

    await ctx.db.patch(project._id, updates);
  },
});

// ─── List projects by folder ────────────────────────────────────────
export const listByFolder = internalQuery({
  args: {
    userId: v.string(),
    folderId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const all = await ctx.db
      .query("projects")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .order("desc")
      .collect();

    if (args.folderId === undefined) {
      // Root: projects with no folder
      return all.filter((p) => !p.folderId);
    }
    return all.filter((p) => p.folderId === args.folderId);
  },
});

// ─── Fork a project ────────────────────────────────────────────────
// Disabled. The browser fork copied the source's sessionId and projectDir, so
// getBySession(.unique()) threw for the source owner and both rows pointed at
// one directory; it also skipped the project cap. A fork needs files copied
// into a new directory, which only the backend can do (forkInternal). Kept
// with its old args so existing clients get a clear error, not a 404.
export const fork = mutation({
  args: {
    sourceProjectId: v.string(),
    userId: v.optional(v.string()),
  },
  handler: async () => {
    throw new Error(
      "Forking from project settings is unavailable. Publish the project and fork it from the gallery.",
    );
  },
});

// Backend-only fork: the caller has already copied the files into
// newProjectDir under a fresh session. Counts against the active-project cap.
export const forkInternal = internalMutation({
  args: {
    sourceProjectId: v.string(),
    userId: v.string(),
    newSessionId: v.string(),
    newProjectDir: v.string(),
  },
  handler: async (ctx, args) => {
    const caller = args.userId;
    const source = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.sourceProjectId))
      .unique();

    if (!source) throw new Error("Source project not found");

    // A private project owned by someone else must not be forkable — otherwise
    // fork exfiltrates its prompt/source. Only public/unlisted projects, or the
    // caller's own, may be forked (B3).
    const isOwner = source.userId === caller;
    const isPubliclyForkable =
      source.visibility === "public" || source.visibility === "unlisted";
    if (!isOwner && !isPubliclyForkable) {
      throw new Error("This project is private and cannot be forked");
    }
    if (args.newProjectDir === source.projectDir) {
      throw new Error("A fork needs its own project directory");
    }
    const sessionTaken = await ctx.db
      .query("projects")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.newSessionId))
      .first();
    if (sessionTaken) throw new Error("A fork needs its own session");

    const now = Date.now();
    const credits = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", caller))
      .unique();
    const cap = await doActiveProjectCap(ctx, credits?.planId ?? "free");
    if (typeof cap === "number" && cap >= 0) {
      const active = await reconcileActiveProjectCount(ctx, caller, now);
      if (active + 1 > cap) throw new Error(`active-project cap reached (${cap})`);
    }

    const newProjectId = now.toString(36);
    const newUuid = crypto.randomUUID();

    // Increment fork count on source
    await ctx.db.patch(source._id, {
      forkCount: (source.forkCount ?? 0) + 1,
      updatedAt: now,
    });

    const id = await ctx.db.insert("projects", {
      projectId: newProjectId,
      uuid: newUuid,
      userId: caller,
      sessionId: args.newSessionId,
      name: source.name ? `${source.name} (fork)` : undefined,
      slug: `${source.slug}-fork-${newProjectId}`,
      originalPrompt: source.originalPrompt,
      model: source.model,
      provider: source.provider,
      projectDir: args.newProjectDir,
      type: source.type,
      status: "created",
      visibility: "private",
      version: "1.0.0",
      forkedFrom: source.uuid,
      forkCount: 0,
      fileCount: source.fileCount,
      buildCount: 0,
      createdAt: now,
      updatedAt: now,
    });
    await reconcileActiveProjectCount(ctx, caller, now);
    return id;
  },
});

// ─── Update project settings (batch) ───────────────────────────────
export const updateSettings = mutation({
  args: {
    projectId: v.string(),
    // Ignored — ownership comes from the verified token identity (B3).
    userId: v.optional(v.string()),
    name: v.optional(v.string()),
    visibility: v.optional(v.union(v.literal("private"), v.literal("unlisted"), v.literal("public"))),
    galleryListed: v.optional(v.boolean()),
    version: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireCallerExternalId(ctx);
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) throw new Error("Project not found");
    if (!project.userId || project.userId !== caller) throw new Error("Not authorized");

    const { projectId: _, userId: __, ...updates } = args;
    const filtered = Object.fromEntries(
      Object.entries(updates).filter(([, v]) => v !== undefined)
    );

    // Gallery listing only allowed when public
    if (filtered.galleryListed && (filtered.visibility ?? project.visibility) !== "public") {
      filtered.galleryListed = false;
    }

    await ctx.db.patch(project._id, {
      ...filtered,
      updatedAt: Date.now(),
    });
  },
});

// ─── Delete project ─────────────────────────────────────────────────
export const remove = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project) return;
    assertProjectOwner(project, args.userId, "Only the project owner can delete it");
    await ctx.db.delete(project._id);
    if (isCountedActiveProject(project, Date.now())) {
      await doBumpActiveProjectCount(ctx, { userId: project.userId, delta: -1 });
    }
  },
});

// ─── List all projects (admin/migration) ────────────────────────────
// internalQuery — dumps every project row (all users). No frontend/backend
// caller; browser-reachable it was a full-table IDOR. Backend-only now.
export const listAll = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("projects").collect();
  },
});

// ─── Patch path fields (migration) ──────────────────────────────────
export const patchPaths = internalMutation({
  args: {
    projectId: v.string(),
    projectDir: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project || args.projectDir === undefined) return;

    await ctx.db.patch(project._id, {
      projectDir: args.projectDir,
      updatedAt: Date.now(),
    });
  },
});

// ─── Validator-as-Gate — preview state internal mutations ───────────
//
// Both mutations are `internalMutation`s — only the Express backend writes
// preview state via `ConvexHttpClient` + `setAdminAuth`. A public mutation
// would let any authenticated client forge preview state for arbitrary
// projects, which is unacceptable.
//
// Reference: .settings/feature-workspace-validatorAsAGate.md — Convex propagation contract

// Same discriminated union as the schema, expressed inline for the args
// validator. The schema field and this validator MUST stay in sync — if
// you change one, change both. See schema.ts for the canonical shape.
const lastReadyPreviewValidator = v.object({
  entry: v.string(),
  baseDir: v.string(),
  proxyMode: v.boolean(),
  proxyPort: v.optional(v.number()),
  buildId: v.string(),
  validatedAt: v.number(),
});

const previewStateValidator = v.union(
  v.object({
    status: v.literal("building"),
    buildId: v.string(),
    validatedAt: v.number(),
    lastReady: v.optional(lastReadyPreviewValidator),
  }),
  v.object({
    status: v.literal("ready"),
    entry: v.string(),
    baseDir: v.string(),
    proxyMode: v.boolean(),
    proxyPort: v.optional(v.number()),
    buildId: v.string(),
    validatedAt: v.number(),
  }),
  v.object({
    status: v.literal("failed"),
    error: v.object({
      reason: v.union(
        v.literal("missing-entry"),
        v.literal("protected-file-modified"),
        v.literal("dependency-install-failed"),
        v.literal("build-error"),
        v.literal("no-output"),
        v.literal("invalid-config"),
        v.literal("browser-runtime-error"),
        v.literal("browser-resource-error"),
        v.literal("browser-route-error"),
        v.literal("browser-link-error"),
        v.literal("browser-content-error"),
        v.literal("browser-intent-mismatch"),
        v.literal("browser-seo-error"),
        v.literal("browser-structure-error"),
        v.literal("browser-a11y-error"),
        v.literal("browser-jsonld-error"),
        v.literal("browser-contrast-error"),
        v.literal("browser-layout-quality-error"),
        v.literal("browser-smoke-failed"),
        v.literal("browser-navigation-failed"),
        v.literal("render-error"),
        v.literal("empty-body"),
        v.literal("unknown"),
      ),
      missing: v.optional(v.array(v.string())),
      protectedModified: v.optional(v.array(v.string())),
      buildLog: v.optional(v.string()),
      hint: v.string(),
    }),
    buildId: v.string(),
    validatedAt: v.number(),
    lastReady: v.optional(lastReadyPreviewValidator),
  }),
  v.object({
    status: v.literal("canceled"),
    reason: v.union(v.literal("user-cancelled"), v.literal("system-cancelled")),
    buildId: v.string(),
    validatedAt: v.number(),
    lastReady: v.optional(lastReadyPreviewValidator),
  }),
);

// ─── Preview state decision logic (inlined) ─────────────────────────
//
// This logic is duplicated in `web/convex/previewStateLogic.ts`, which is
// the canonical version exercised by the unit test suite at
// `convex/tests/projects.previewState.test.ts`. The copy here exists
// because the backend `tsc` build pulls projects.ts into its program via
// the dist/convex symlink and chokes on relative imports from projects.ts
// that resolve outside its rootDir. See the Phase 1 deploy log for the
// exact TS6059 error. Until the backend tsc is reconfigured to not touch
// convex files at all, the logic lives in both places and the unit tests
// are the source of truth — any change here must also change
// previewStateLogic.ts and vice versa.

const BUILD_LOG_MAX_CHARS = 4000;

type PreviewFailureReason =
  | "missing-entry"
  | "protected-file-modified"
  | "dependency-install-failed"
  | "build-error"
  | "no-output"
  | "invalid-config"
  | "browser-runtime-error"
  | "browser-resource-error"
  | "browser-route-error"
  | "browser-link-error"
  | "browser-content-error"
  | "browser-intent-mismatch"
  | "browser-seo-error"
  | "browser-structure-error"
  | "browser-a11y-error"
  | "browser-jsonld-error"
  | "browser-contrast-error"
  | "browser-layout-quality-error"
  | "browser-smoke-failed"
  | "browser-navigation-failed"
  | "render-error"
  | "empty-body"
  | "unknown";

type LastReadyPreviewState = {
  entry: string;
  baseDir: string;
  proxyMode: boolean;
  proxyPort?: number;
  buildId: string;
  validatedAt: number;
};

type ActivePreviewShape = LastReadyPreviewState & {
  source: "baseline" | "last-green" | "current";
  updatedAt: number;
  lastHealthyAt?: number;
};

type PreviewStateShape =
  | { status: "building"; buildId: string; validatedAt: number; lastReady?: LastReadyPreviewState }
  | {
      status: "ready";
      entry: string;
      baseDir: string;
      proxyMode: boolean;
      proxyPort?: number;
      buildId: string;
      validatedAt: number;
    }
  | {
      status: "failed";
      error: {
        reason: PreviewFailureReason;
        missing?: string[];
        protectedModified?: string[];
        buildLog?: string;
        hint: string;
      };
      buildId: string;
      validatedAt: number;
      lastReady?: LastReadyPreviewState;
    }
  | {
      status: "canceled";
      reason: "user-cancelled" | "system-cancelled";
      buildId: string;
      validatedAt: number;
      lastReady?: LastReadyPreviewState;
    };

function _extractLastReady(previewState?: PreviewStateShape): LastReadyPreviewState | undefined {
  if (!previewState) return undefined;
  if (previewState.status === "ready") {
    const { status: _status, ...lastReady } = previewState;
    return lastReady;
  }
  return previewState.lastReady;
}

function _attachLastReady(previewState: PreviewStateShape, previousPreviewState?: PreviewStateShape): PreviewStateShape {
  if (previewState.status === "ready") return previewState;
  if (previewState.lastReady) return previewState;
  const lastReady = _extractLastReady(previousPreviewState);
  return lastReady ? { ...previewState, lastReady } : previewState;
}

function _activePreviewFromReady(previewState: PreviewStateShape, now: number): ActivePreviewShape | undefined {
  if (previewState.status !== "ready") return undefined;
  const { status: _status, ...lastReady } = previewState;
  return {
    ...lastReady,
    source: "current",
    updatedAt: now,
    lastHealthyAt: previewState.validatedAt,
  };
}

function _activePreviewFromLastReady(
  lastReady: LastReadyPreviewState | undefined,
  now: number,
): ActivePreviewShape | undefined {
  if (!lastReady) return undefined;
  return {
    ...lastReady,
    source: "last-green",
    updatedAt: now,
    lastHealthyAt: lastReady.validatedAt,
  };
}

function _deriveActivePreview(
  previewState: PreviewStateShape,
  previousPreviewState: PreviewStateShape | undefined,
  previousActivePreview: ActivePreviewShape | undefined,
  now: number,
): ActivePreviewShape | undefined {
  if (previewState.status === "ready") return _activePreviewFromReady(previewState, now);
  if (previousActivePreview) return previousActivePreview;
  return _activePreviewFromLastReady(
    _extractLastReady(previewState) ?? _extractLastReady(previousPreviewState),
    now,
  );
}

function _truncateBuildLog(previewState: PreviewStateShape): PreviewStateShape {
  if (previewState.status !== "failed") return previewState;
  if (!previewState.error.buildLog) return previewState;
  if (previewState.error.buildLog.length <= BUILD_LOG_MAX_CHARS) return previewState;
  return {
    ...previewState,
    error: {
      ...previewState.error,
      buildLog: previewState.error.buildLog.slice(-BUILD_LOG_MAX_CHARS),
    },
  };
}

function _deriveProjectStatus(
  previewStateStatus: PreviewStateShape["status"],
  currentProjectStatus: string,
): string {
  if (previewStateStatus === "building") return "building";
  if (previewStateStatus === "ready") return "completed";
  if (previewStateStatus === "failed") return "failed";
  if (previewStateStatus === "canceled") return "canceled";
  return currentProjectStatus;
}

/**
 * Called at the very top of `_runBuildTurnInner`, before the agent loop.
 * Establishes the build's identity for race protection AND flips the project
 * to 'building' state so all tabs see it reactively. Replaces the old
 * `wasRecentlyBuilding` timer hack in the frontend.
 */
export const setLatestBuildId = internalMutation({
  args: {
    projectId: v.string(),
    buildId: v.string(),
  },
  handler: async (ctx, { projectId, buildId }) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    if (!project) return; // silent no-op if project doesn't exist
    const now = Date.now();
    const lastReady = _extractLastReady(project.previewState as PreviewStateShape | undefined);
    const activePreview = (project.activePreview as ActivePreviewShape | undefined)
      ?? _activePreviewFromLastReady(lastReady, now);
    await ctx.db.patch(project._id, {
      latestBuildId: buildId,
      previewState: {
        status: "building" as const,
        buildId,
        validatedAt: now,
        ...(lastReady ? { lastReady } : {}),
      },
      status: "building",
      updatedAt: now,
      ...(activePreview ? { activePreview } : {}),
    });
    if (project.userId) {
      await reconcileActiveProjectCount(ctx, project.userId, now);
    }
  },
});

/**
 * Called after the validator runs. Writes the validator's result with:
 *   - Race protection via latestBuildId comparison (discard stale writes)
 *   - buildLog truncation at 4000 chars (defense in depth)
 *   - Atomic sync of projects.status with previewState.status
 *
 * All three happen in a single Convex transaction, so concurrent writes for
 * the same project cannot interleave and the legacy `projects.status` field
 * cannot drift from `previewState.status`.
 */
export const setPreviewState = internalMutation({
  args: {
    projectId: v.string(),
    previewState: previewStateValidator,
  },
  handler: async (ctx, { projectId, previewState }) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    if (!project) return; // silent no-op if project doesn't exist

    // Race protection: discard writes from builds that are no longer current.
    if (project.latestBuildId && previewState.buildId !== project.latestBuildId) {
      return; // stale write — silently discard
    }

    const withLastReady = _attachLastReady(
      previewState as PreviewStateShape,
      project.previewState as PreviewStateShape | undefined,
    );
    const sanitized = _truncateBuildLog(withLastReady);
    const projectStatus = _deriveProjectStatus(sanitized.status, project.status);

    const now = Date.now();
    const isFirstReady = sanitized.status === "ready" && !project.firstReadyAt;
    const activePreview = _deriveActivePreview(
      sanitized,
      project.previewState as PreviewStateShape | undefined,
      project.activePreview as ActivePreviewShape | undefined,
      now,
    );
    const wasCountedActive = isCountedActiveProject(project, now);
    const nowTerminal = TERMINAL_STATUSES.has(projectStatus);
    await ctx.db.patch(project._id, {
      previewState: sanitized,
      status: projectStatus,
      updatedAt: now,
      ...(activePreview ? { activePreview } : {}),
      ...(isFirstReady ? { firstReadyAt: now } : {}),
    });
    if (wasCountedActive && nowTerminal && project.userId) {
      await doBumpActiveProjectCount(ctx, { userId: project.userId, delta: -1 });
    }

    // Q-19: attribute hosting activation to referrer on first ready
    if (isFirstReady && project.userId) {
      const owner = await ctx.db
        .query("users")
        .withIndex("by_externalId", (q) => q.eq("externalId", project.userId))
        .first();
      if (owner?.invitedByUserId) {
        await ctx.scheduler.runAfter(0, internal.referrals.attributeHostingActivation, {
          refereeId: owner._id,
          projectId: project.projectId,
        });
      }
    }
  },
});

/**
 * Called from `projectService.scaffoldProject()` right after the scaffold
 * template is copied to disk. Writes the scaffoldId to the projects table
 * so the validator can look it up on every build to know which scaffold
 * invariants to enforce.
 *
 * Silent no-op if the project row doesn't exist — the scaffold clone
 * happens at build-start, and in rare cases the project row may not be
 * in Convex yet (e.g., anonymous sessions or mid-migration). The
 * filesystem metadata is the fallback in that case.
 */
/**
 * Fail-stuck-builds sweeper. Runs on a 5-minute cron from `crons.ts`.
 * Scans projects whose previewState is still `building` more than
 * STUCK_BUILD_MS ago and writes a `failed` state so the UI stops
 * showing the spinner forever when a build-process crash or Convex
 * outage leaves the state machine mid-flight.
 *
 * Validator-as-gate §4 step 10.
 */
const STUCK_BUILD_MS = 20 * 60 * 1000; // 20 minutes

export const failStuckBuilds = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - STUCK_BUILD_MS;
    // The set of projects currently `building` is small (bounded by
    // concurrent active builds, not total rows), so a filter scan over
    // the `status` index is cheaper than materializing the whole table.
    const building = await ctx.db
      .query("projects")
      .withIndex("by_status", (q) => q.eq("status", "building"))
      .collect();

    let failed = 0;
    for (const project of building) {
      const ps = project.previewState;
      if (!ps || ps.status !== "building") continue;
      if (ps.validatedAt > cutoff) continue;
      const now = Date.now();
      const activePreview = (project.activePreview as ActivePreviewShape | undefined)
        ?? _activePreviewFromLastReady(ps.lastReady as LastReadyPreviewState | undefined, now);
      await ctx.db.patch(project._id, {
        previewState: {
          status: "failed",
          error: {
            reason: "unknown",
            hint: "Build timed out. Try rebuilding.",
          },
          buildId: ps.buildId,
          validatedAt: now,
          ...(ps.lastReady ? { lastReady: ps.lastReady } : {}),
        },
        ...(activePreview ? { activePreview } : {}),
        status: "failed",
        updatedAt: now,
      });
      failed++;
    }
    return { failed };
  },
});

// The project type is derived from the scaffold's manifest by the backend
// (web/backend/services/scaffoldRegistry.js) and handed over here; Convex
// holds no scaffold table of its own. The build validator branches on `type`
// (built-frontend / nextjs / static / node-backend / fullstack); when
// `scaffoldId` and `type` disagree the validator runs the wrong branch — e.g.
// a Next.js project mistyped as built-frontend fails looking for a
// dist/index.html that Next.js never produces.
export const setScaffoldId = internalMutation({
  args: {
    projectId: v.string(),
    // Accept any scaffold id; the build pipeline validates and falls back to
    // scaffold-vanilla for anything unknown, so new scaffolds (Base Apps, etc.)
    // never need a Convex edit.
    scaffoldId: v.string(),
    // The scaffold's project type from its manifest. Older backends omit it;
    // the row then keeps whatever type it had.
    type: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, scaffoldId, type: derivedType }) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    if (!project) return; // silent no-op if project doesn't exist
    const type = derivedType ?? project.type;
    await ctx.db.patch(project._id, {
      scaffoldId,
      type,
      updatedAt: Date.now(),
    });
  },
});

// Store (or clear, with `association` omitted) the owner's signed Farcaster
// account association for the published site. The backend validates the
// signature parts and the domain before calling; this only enforces
// ownership and persists the three base64url strings the manifest serves.
export const setFarcasterAccountAssociation = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.string(),
    association: v.optional(v.object({
      header: v.string(),
      payload: v.string(),
      signature: v.string(),
    })),
  },
  handler: async (ctx, { projectId, userId, association }) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    if (!project) throw new Error("Project not found");
    assertProjectOwner(project, userId, "Only the project owner can sign its Farcaster manifest");
    await ctx.db.patch(project._id, {
      farcasterAccountAssociation: association,
      updatedAt: Date.now(),
    });
    return { signed: Boolean(association) };
  },
});

// Base builder codes look like `bc_` plus at least six letters or digits
// (base.dev → Settings → Builder Codes). The backend validates the same way
// before calling; the mutation re-checks so a bad value can never be stored.
const BUILDER_CODE_RE = /^bc_[A-Za-z0-9]{6,}$/;
const BUILDER_CODE_MAX_LENGTH = 80;

// Store (or clear, with `builderCode` omitted) the owner's Base builder code.
// Publishing reads it and injects NEXT_PUBLIC_BUILDER_CODE into the
// production build so the app's transactions carry the owner's attribution.
export const setBuilderCode = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.string(),
    builderCode: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, userId, builderCode }) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    if (!project) throw new Error("Project not found");
    assertProjectOwner(project, userId, "Only the project owner can set its builder code");
    if (builderCode !== undefined
      && (builderCode.length > BUILDER_CODE_MAX_LENGTH || !BUILDER_CODE_RE.test(builderCode))) {
      throw new Error("A builder code is bc_ followed by at least six letters or digits");
    }
    await ctx.db.patch(project._id, {
      builderCode,
      updatedAt: Date.now(),
    });
    return { builderCode: builderCode ?? null };
  },
});

// Backfill: realign `type` to match `scaffoldId` for every project where
// they currently disagree, and propagate the corrected type to any
// `sessions` row pointing at that project. One-shot fix for projects /
// sessions created before setScaffoldId started writing the derived
// type. Internal-only. The scaffold → type table comes from the caller
// (every manifest's projectType, e.g. via web/scripts/generate-scaffold-catalog.mjs
// output) because Convex holds no scaffold knowledge of its own.
export const backfillTypeFromScaffold = internalMutation({
  args: { typeByScaffold: v.record(v.string(), v.string()) },
  handler: async (ctx, { typeByScaffold }) => {
    const all = await ctx.db.query("projects").collect();
    const updated: Array<{ projectId: string; from: string; to: string }> = [];
    // Build a projectId → expected-type map for the session sweep below.
    const expectedByProjectId = new Map<string, string>();
    for (const project of all) {
      const scaffoldId = project.scaffoldId;
      if (!scaffoldId) continue;
      const expected = typeByScaffold[scaffoldId];
      if (!expected) continue;
      expectedByProjectId.set(project.projectId, expected);
      if (project.type !== expected) {
        await ctx.db.patch(project._id, {
          type: expected,
          updatedAt: Date.now(),
        });
        updated.push({
          projectId: project.projectId,
          from: project.type ?? "(unset)",
          to: expected,
        });
      }
    }
    // Realign every session whose projectType disagrees with its
    // project's expected type. Sessions hold a snapshot of projectType
    // at creation; without this they re-hydrate with the stale value
    // when the agent loads them from Convex. Sessions table has no
    // by_projectId index, so we sweep — fine for a one-shot backfill.
    let sessionsUpdated = 0;
    const allSessions = await ctx.db.query("sessions").collect();
    for (const session of allSessions) {
      const expected = expectedByProjectId.get(session.projectId);
      if (!expected) continue;
      if (session.projectType === expected) continue;
      await ctx.db.patch(session._id, { projectType: expected });
      sessionsUpdated++;
    }
    return { projectsUpdated: updated.length, sessionsUpdated, updated };
  },
});

// ─── Admin: list project + session IDs for one user ─────────────────
// Used by the wipe script to drive a per-project loop. Cheap (no row
// payloads loaded) so it stays under Convex's 16 MB read cap even when
// the user has many projects.
export const adminListUserProjectIds = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();
    return {
      projects: projects.map((p) => ({ _id: p._id, projectId: p.projectId, uuid: p.uuid, name: p.name ?? p.slug })),
      sessionIds: sessions.map((s) => s.sessionId),
      sessionDocIds: sessions.map((s) => s._id),
    };
  },
});

// ─── Admin: wipe ONE project's by_projectId cascade rows (capped) ────
export const adminWipeOneProject = internalMutation({
  args: {
    projectId: v.string(),
    perTableLimit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.perTableLimit ?? 500;
    const stats: Record<string, number> = {};

    const tables = [
      "projectChats",
      "publishedProjects",
      "communityUpvotes",
      "deployments",
      "projectDomains",
    ] as const;
    for (const table of tables) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
        .take(limit);
      stats[table] = rows.length;
      for (const r of rows) await ctx.db.delete(r._id);
    }

    return stats;
  },
});

// ─── Admin: wipe a single batch of one session-scoped table ──────────
// Each call processes at most `limit` rows from one table — the caller
// loops until `more: false`. Required because Convex caps single-call
// reads at 16 MB and individual messages can be 300 KB+.
export const adminWipeOneSessionTable = internalMutation({
  args: {
    sessionId: v.string(),
    table: v.union(
      v.literal("messages"),
      v.literal("annotations"),
      v.literal("workspaceTasks"),
      v.literal("sessionBuildLogs"),
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 10;
    const indexName =
      args.table === "messages" || args.table === "sessionBuildLogs"
        ? "by_sessionId"
        : "by_session";

    const rows = await ctx.db
      .query(args.table)
      // Dynamic table + computed index name: the (table, index) pairing is
      // correct at runtime but inexpressible across the table union in TS.
      .withIndex(indexName as never, (q: any) => q.eq("sessionId", args.sessionId))
      .take(limit);
    for (const r of rows) await ctx.db.delete(r._id);
    return { deleted: rows.length, more: rows.length === limit };
  },
});

// ─── Admin: delete one Convex doc by _id ────────────────────────────
// Used for final project + session row deletion after their cascades
// drain. Cheap, single-doc, well under the read cap.
export const adminDeleteDoc = internalMutation({
  args: {
    id: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.id as Id<"projects">);
    return { deleted: true };
  },
});

// ─── Admin: purge one non-previewable project and its private records ──────
// This is intentionally internal-only. The backend maintenance runner calls it
// only after writing an immutable manifest and removing the corresponding
// projectfs/S3 source tree.
export const adminPurgeNonPreviewable = internalMutation({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();
    if (!project) return { purged: false, reason: "not_found" };

    const previewStatus = project.previewState?.status ?? "missing";
    if (previewStatus !== "failed" && previewStatus !== "missing") {
      return { purged: false, reason: `preview_${previewStatus}` };
    }

    const stats: Record<string, number> = {};
    const deleteRows = async (table: string, index: string, field: string, value: string) => {
      const rows = await (ctx.db.query(table as any) as any)
        .withIndex(index as any, (q: any) => q.eq(field, value))
        .collect();
      stats[table] = (stats[table] || 0) + rows.length;
      for (const row of rows) await ctx.db.delete(row._id);
      return rows;
    };

    const chats = await deleteRows("projectChats", "by_projectId", "projectId", args.projectId);
    const sessionIds = new Set<string>([project.sessionId]);
    for (const chat of chats) {
      if (typeof chat.sessionId === "string" && chat.sessionId) sessionIds.add(chat.sessionId);
    }

    for (const [table, index] of [
      ["publishedProjects", "by_projectId"],
      ["publishedAnalyticsEvents", "by_project_time"],
      ["communityUpvotes", "by_projectId"],
      ["deployments", "by_projectId"],
      ["projectDomains", "by_projectId"],
      ["projectKeys", "by_projectId"],
      ["projectSecrets", "by_projectId"],
      ["projectSecretEvents", "by_projectId"],
    ] as const) {
      await deleteRows(table, index, "projectId", args.projectId);
    }

    for (const sessionId of sessionIds) {
      const annotations = await deleteRows("annotations", "by_session", "sessionId", sessionId);
      for (const annotation of annotations) {
        const replies = await (ctx.db.query("annotationReplies") as any)
          .withIndex("by_annotation", (q: any) => q.eq("annotationId", annotation._id))
          .collect();
        stats.annotationReplies = (stats.annotationReplies || 0) + replies.length;
        for (const reply of replies) await ctx.db.delete(reply._id);
      }
      for (const [table, index] of [
        ["messages", "by_sessionId"],
        ["workspaceTasks", "by_session"],
        ["sessionBuildLogs", "by_sessionId"],
        ["sessionToolExecutions", "by_sessionId"],
        ["sessionChatMessages", "by_sessionId"],
        ["sessionActivity", "by_session"],
        ["peerMessages", "by_session"],
      ] as const) {
        await deleteRows(table, index, "sessionId", sessionId);
      }
      await deleteRows("sessions", "by_sessionId", "sessionId", sessionId);
    }

    await ctx.db.delete(project._id);
    stats.projects = 1;
    if (isCountedActiveProject(project, Date.now())) {
      await doBumpActiveProjectCount(ctx, { userId: project.userId, delta: -1 });
    }

    return {
      purged: true,
      projectId: project.projectId,
      sessionIds: [...sessionIds],
      stats,
    };
  },
});

// ─── Claim an anonymous project after sign-in (product audit B2) ─────────
// The conversion moment used to destroy the work: signing in returned the
// user to a fresh workspace and nothing could reattach the anonymous
// project. The browser still holds the anonymous id, so the authenticated
// connection presents it and ownership moves — only from an anonymous owner
// that matches, only to a real account, only once.
export const claimAnonymous = internalMutation({
  args: { projectId: v.string(), anonUserId: v.string(), newUserId: v.string() },
  handler: async (ctx, args) => {
    if (!args.anonUserId.startsWith("anon_")) return { claimed: false, reason: "not-anonymous" };
    if (!args.newUserId || args.newUserId === "anonymous" || args.newUserId.startsWith("anon_")) {
      return { claimed: false, reason: "invalid-owner" };
    }
    const row = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();
    if (!row) return { claimed: false, reason: "not-found" };
    if (row.userId === args.newUserId) return { claimed: true, reason: "already-owned" };
    if (row.userId !== args.anonUserId) return { claimed: false, reason: "owner-mismatch" };
    await ctx.db.patch(row._id, { userId: args.newUserId, updatedAt: Date.now() });
    return { claimed: true };
  },
});
