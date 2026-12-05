/**
 * Convex Folders — Standalone folder module for project organization.
 *
 * Manages hierarchical folders (Drafts, History, user-created).
 * System folders (isSystem=true) cannot be deleted.
 */
import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { callerExternalId } from "./authHelpers";

/**
 * The folder owner for this request. Prefers the verified token subject so a
 * client can never act as another user by passing their id (C1-residual). A
 * tokenless anon caller may still own folders: those ids are unguessable
 * `anon_<uuid>` values minted client-side, mirroring projects.listByUser.
 */
async function folderOwner(
  ctx: Parameters<typeof callerExternalId>[0],
  supplied?: string,
): Promise<string | null> {
  const caller = await callerExternalId(ctx);
  if (caller) return caller;
  return supplied?.startsWith("anon_") ? supplied : null;
}

// ─── Create a folder ────────────────────────────────────────────────
export const create = mutation({
  args: {
    // Ignored for real users — ownership comes from the verified subject.
    name: v.string(),
    userId: v.string(),
    parentId: v.optional(v.string()),
    isSystem: v.optional(v.boolean()),
    sortOrder: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const owner = await folderOwner(ctx, args.userId);
    if (!owner) throw new Error("Authentication required to create a folder");
    // A parent must be one of the caller's own folders — never another
    // user's folder id or an arbitrary string.
    if (args.parentId !== undefined) {
      const parentDocId = ctx.db.normalizeId("folders", args.parentId);
      const parent = parentDocId ? await ctx.db.get(parentDocId) : null;
      if (!parent || parent.userId !== owner) throw new Error("Parent folder not found");
    }
    const now = Date.now();
    return await ctx.db.insert("folders", {
      name: args.name,
      userId: owner,
      parentId: args.parentId,
      // isSystem (undeletable Drafts/History) is server-assigned only; the
      // arg stays in the validator for old clients and is ignored.
      sortOrder: args.sortOrder ?? 0,
      createdAt: now,
      updatedAt: now,
    });
  },
});

// ─── List user's folders ────────────────────────────────────────────
export const list = query({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const owner = await folderOwner(ctx, args.userId);
    if (!owner) return [];
    return await ctx.db
      .query("folders")
      .withIndex("by_userId", (q) => q.eq("userId", owner))
      .collect();
  },
});

// ─── Get a single folder ────────────────────────────────────────────
export const get = query({
  args: {
    id: v.id("folders"),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const folder = await ctx.db.get(args.id);
    if (!folder) return null;
    const owner = await folderOwner(ctx, args.userId);
    return owner && folder.userId === owner ? folder : null;
  },
});

// ─── Rename a folder ────────────────────────────────────────────────
export const rename = mutation({
  args: {
    id: v.id("folders"),
    name: v.string(),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const folder = await ctx.db.get(args.id);
    if (!folder) throw new Error("Folder not found");
    if (folder.isSystem) throw new Error("Cannot rename system folders");
    const owner = await folderOwner(ctx, args.userId);
    if (!owner || folder.userId !== owner) {
      throw new Error("Only the folder owner can rename it");
    }

    await ctx.db.patch(args.id, {
      name: args.name,
      updatedAt: Date.now(),
    });
  },
});

// ─── Reorder a folder ───────────────────────────────────────────────
export const reorder = mutation({
  args: {
    id: v.id("folders"),
    sortOrder: v.number(),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const folder = await ctx.db.get(args.id);
    if (!folder) throw new Error("Folder not found");
    const owner = await folderOwner(ctx, args.userId);
    if (!owner || folder.userId !== owner) {
      throw new Error("Only the folder owner can reorder it");
    }

    await ctx.db.patch(args.id, {
      sortOrder: args.sortOrder,
      updatedAt: Date.now(),
    });
  },
});

// ─── Delete a folder ────────────────────────────────────────────────
// Moves projects to root and reparents child folders.
export const remove = mutation({
  args: {
    id: v.id("folders"),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const folder = await ctx.db.get(args.id);
    if (!folder) throw new Error("Folder not found");
    if (folder.isSystem) throw new Error("Cannot delete system folders");
    const owner = await folderOwner(ctx, args.userId);
    if (!owner || folder.userId !== owner) {
      throw new Error("Only the folder owner can delete it");
    }

    const folderId = args.id;

    // Move child folders to root (clear parentId)
    const childFolders = await ctx.db
      .query("folders")
      .withIndex("by_parentId", (q) => q.eq("parentId", folderId as string))
      .collect();

    for (const child of childFolders) {
      await ctx.db.patch(child._id, {
        parentId: undefined,
        updatedAt: Date.now(),
      });
    }

    // Move workspaces in this folder to root
    const workspaces = await ctx.db
      .query("workspaces")
      .withIndex("by_folderId", (q) => q.eq("folderId", folderId))
      .collect();

    for (const ws of workspaces) {
      await ctx.db.patch(ws._id, {
        folderId: undefined,
        updatedAt: Date.now(),
      });
    }

    await ctx.db.delete(folderId);
  },
});
