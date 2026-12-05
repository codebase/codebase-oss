import { query, internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { callerExternalId } from "./authHelpers";
import type { QueryCtx } from "./_generated/server";

/**
 * The owner id to answer a read as: only ever the verified token caller. A
 * public query cannot tell an admin-key backend from an anonymous browser, so
 * without a token the supplied id is ignored and only public workspaces are
 * readable — otherwise anyone could read a private workspace by naming its
 * owner. (No backend caller reads workspaces through this query.)
 */
async function effectiveRequestingUserId(ctx: QueryCtx) {
  const externalId = await callerExternalId(ctx);
  if (!externalId) return undefined;
  const user =
    (await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique()) ??
    (await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", externalId))
      .unique());
  return user?._id;
}

// ─── Create a new workspace ──────────────────────────────────────────
export const create = internalMutation({
  args: {
    uuid: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    folderId: v.optional(v.id("folders")),
    userId: v.id("users"),
    visibility: v.union(v.literal("private"), v.literal("public")),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("workspaces", {
      uuid: args.uuid,
      name: args.name,
      description: args.description,
      folderId: args.folderId,
      userId: args.userId,
      visibility: args.visibility,
      createdAt: now,
      updatedAt: now,
    });
  },
});

// ─── Get workspace by UUID (with permission check) ──────────────────
export const getByUuid = query({
  args: {
    uuid: v.string(),
    requestingUserId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const workspace = await ctx.db
      .query("workspaces")
      .withIndex("by_uuid", (q) => q.eq("uuid", args.uuid))
      .unique();

    if (!workspace) return null;

    // args.requestingUserId is accepted for old clients but never trusted.
    const requestingUserId = await effectiveRequestingUserId(ctx);

    // Public workspaces are visible to everyone
    if (workspace.visibility === "public") {
      return { ...workspace, isOwner: workspace.userId === requestingUserId };
    }

    // Private workspaces only visible to owner
    if (workspace.userId !== requestingUserId) {
      return null; // Treat as not found for non-owners
    }

    return { ...workspace, isOwner: true };
  },
});

// ─── List user's workspaces (most recent first) ─────────────────────
export const listByUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("workspaces")
      .withIndex("by_userId_updatedAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(50);
  },
});

// ─── List workspaces in a folder ────────────────────────────────────
export const listByFolder = internalQuery({
  args: {
    folderId: v.id("folders"),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const workspaces = await ctx.db
      .query("workspaces")
      .withIndex("by_folderId", (q) => q.eq("folderId", args.folderId))
      .collect();

    // Only return workspaces owned by the user
    return workspaces.filter((w) => w.userId === args.userId);
  },
});

// ─── Update workspace ──────────────────────────────────────────────
export const update = internalMutation({
  args: {
    id: v.id("workspaces"),
    userId: v.optional(v.id("users")),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    folderId: v.optional(v.id("folders")),
    visibility: v.optional(v.union(v.literal("private"), v.literal("public"))),
    expressProjectId: v.optional(v.string()),
    expressSessionId: v.optional(v.string()),
    lastModel: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.userId) {
      const ws = await ctx.db.get(args.id);
      if (ws && ws.userId !== args.userId) {
        throw new Error("Only the workspace owner can update it");
      }
    }
    const { id, userId: _u, ...updates } = args;
    const filtered = Object.fromEntries(
      Object.entries(updates).filter(([, v]) => v !== undefined)
    );
    await ctx.db.patch(id, { ...filtered, updatedAt: Date.now() });
  },
});

// ─── Delete workspace ──────────────────────────────────────────────
export const remove = internalMutation({
  args: {
    id: v.id("workspaces"),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    if (args.userId) {
      const ws = await ctx.db.get(args.id);
      if (ws && ws.userId !== args.userId) {
        throw new Error("Only the workspace owner can delete it");
      }
    }
    await ctx.db.delete(args.id);
  },
});

// ─── Create folder ─────────────────────────────────────────────────
export const createFolder = internalMutation({
  args: {
    name: v.string(),
    parentId: v.optional(v.id("folders")),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("folders", {
      name: args.name,
      parentId: args.parentId,
      userId: args.userId,
      createdAt: now,
      updatedAt: now,
    });
  },
});

// ─── List user's folders ───────────────────────────────────────────
export const listFolders = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("folders")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();
  },
});

// ─── Rename folder ─────────────────────────────────────────────────
export const renameFolder = internalMutation({
  args: {
    id: v.id("folders"),
    name: v.string(),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    if (args.userId) {
      const folder = await ctx.db.get(args.id);
      if (folder && folder.userId !== args.userId) {
        throw new Error("Only the folder owner can rename it");
      }
    }
    await ctx.db.patch(args.id, { name: args.name, updatedAt: Date.now() });
  },
});

// ─── Delete folder ─────────────────────────────────────────────────
export const deleteFolder = internalMutation({
  args: {
    id: v.id("folders"),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    if (args.userId) {
      const folder = await ctx.db.get(args.id);
      if (folder && folder.userId !== args.userId) {
        throw new Error("Only the folder owner can delete it");
      }
    }
    // Move all workspaces in this folder to root (no folder)
    const workspaces = await ctx.db
      .query("workspaces")
      .withIndex("by_folderId", (q) => q.eq("folderId", args.id))
      .collect();

    for (const ws of workspaces) {
      await ctx.db.patch(ws._id, { folderId: undefined, updatedAt: Date.now() });
    }

    // Move child folders to root
    const children = await ctx.db
      .query("folders")
      .withIndex("by_parentId", (q) => q.eq("parentId", args.id))
      .collect();

    for (const child of children) {
      await ctx.db.patch(child._id, { parentId: undefined, updatedAt: Date.now() });
    }

    await ctx.db.delete(args.id);
  },
});
