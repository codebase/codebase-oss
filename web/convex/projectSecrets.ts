/**
 * Project Secrets — user-supplied env vars for generated apps.
 *
 * Convex never sees plaintext. The backend (Node runtime, with
 * SECRETS_MASTER_KEK in scope) encrypts values via
 * `web/lib/secrets/crypto.ts` BEFORE calling these mutations and
 * decrypts AFTER calling the internal getters.
 *
 * Boundary:
 *   • internal mutations / queries — server-only (called by backend
 *     routes with admin auth + ownership verified upstream) — handle
 *     ciphertext only.
 *   • internalQuery getForBuild — used by the build / preview sandbox
 *     when assembling docker --env flags. Returns ciphertext; the
 *     sandbox layer decrypts.
 *
 * See:
 *   • web/convex/schema.ts §projectKeys, §projectSecrets, §projectSecretEvents
 *   • web/lib/secrets/crypto.ts
 *   • web/convex/credentialVault.ts (sister table for platform-side credentials)
 */
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { assertOwnerByIndex } from "./authHelpers";

const scopeValidator = v.union(
  v.literal("preview"),
  v.literal("production"),
  v.literal("both"),
);

const KEY_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

function validateKeyName(name: string) {
  if (!KEY_NAME_RE.test(name)) {
    throw new Error(
      `Invalid env var name "${name}". Must match /^[A-Z][A-Z0-9_]*$/ — uppercase, digits, and underscores only.`,
    );
  }
  if (name.length > 64) throw new Error(`env var name too long (${name.length} > 64)`);
}

/* ─── projectKeys (the wrapped DEK per project) ─────────────────── */

/**
 * Look up the wrapped DEK for a project. The caller (backend route)
 * must verify ownership before calling. Returns null when the project
 * has no secrets yet.
 */
export const getProjectKey = internalQuery({
  args: { projectId: v.string(), callerUserId: v.string() },
  handler: async (ctx, { projectId, callerUserId }) => {
    const row = await ctx.db
      .query("projectKeys")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    if (!row) return null;
    if (row.userId !== callerUserId) {
      // Defense in depth — the backend should have ownership-checked
      // already, but never leak another user's wrapped DEK.
      return null;
    }
    return {
      wrappedDekCiphertext: row.wrappedDekCiphertext,
      wrappedDekIv: row.wrappedDekIv,
      wrappedDekTag: row.wrappedDekTag,
      kekVersion: row.kekVersion,
    };
  },
});
/**
 * List EVERY projectKeys row. Intended for the master-KEK rotation
 * script (web/scripts/rotate-secrets-master-kek.mjs) — admin-auth only.
 * Returns ciphertext, never plaintext. Pages internally; callers should
 * not assume a sorted order.
 *
 * For a project at the 100k+ scale this should be paginated; today we
 * fit in a single Convex collect() call. Revisit when we cross 10k.
 */
export const listAllProjectKeys = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("projectKeys").collect();
    return rows.map((r) => ({
      projectId: r.projectId,
      wrappedDekCiphertext: r.wrappedDekCiphertext,
      wrappedDekIv: r.wrappedDekIv,
      wrappedDekTag: r.wrappedDekTag,
      kekVersion: r.kekVersion,
    }));
  },
});

/**
 * Internal variant of getProjectKey — no callerUserId check, intended
 * for backend services with admin auth (sandbox spawners, rotation job).
 * The caller is responsible for verifying the request is legitimate
 * before invoking.
 */
export const getProjectKeyInternal = internalQuery({
  args: { projectId: v.string() },
  handler: async (ctx, { projectId }) => {
    const row = await ctx.db
      .query("projectKeys")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    if (!row) return null;
    return {
      wrappedDekCiphertext: row.wrappedDekCiphertext,
      wrappedDekIv: row.wrappedDekIv,
      wrappedDekTag: row.wrappedDekTag,
      kekVersion: row.kekVersion,
      userId: row.userId,
    };
  },
});

/**
 * Insert the wrapped DEK on first secret-set. No-op if a DEK already
 * exists — DEKs are immutable once created (rotation goes through
 * `rotateDek` which writes a new ciphertext for the same row).
 */
export const ensureProjectKey = internalMutation({
  args: {
    projectId: v.string(),
    callerUserId: v.string(),
    wrappedDekCiphertext: v.string(),
    wrappedDekIv: v.string(),
    wrappedDekTag: v.string(),
    kekVersion: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("projectKeys")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();
    if (existing) {
      if (existing.userId !== args.callerUserId) {
        throw new Error("projectKey ownership violation");
      }
      return existing._id;
    }
    const now = Date.now();
    return await ctx.db.insert("projectKeys", {
      projectId: args.projectId,
      userId: args.callerUserId,
      wrappedDekCiphertext: args.wrappedDekCiphertext,
      wrappedDekIv: args.wrappedDekIv,
      wrappedDekTag: args.wrappedDekTag,
      kekVersion: args.kekVersion,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/**
 * Rotate the wrapped DEK ciphertext (used when re-wrapping after a
 * master KEK rotation, OR when generating a fresh DEK for a project).
 * The DEK value itself is the same — only the wrapping changed.
 */
export const rotateProjectKey = internalMutation({
  args: {
    projectId: v.string(),
    wrappedDekCiphertext: v.string(),
    wrappedDekIv: v.string(),
    wrappedDekTag: v.string(),
    kekVersion: v.number(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("projectKeys")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();
    if (!row) throw new Error("projectKey not found");
    await ctx.db.patch(row._id, {
      wrappedDekCiphertext: args.wrappedDekCiphertext,
      wrappedDekIv: args.wrappedDekIv,
      wrappedDekTag: args.wrappedDekTag,
      kekVersion: args.kekVersion,
      updatedAt: Date.now(),
    });
    await ctx.db.insert("projectSecretEvents", {
      projectId: args.projectId,
      userId: row.userId,
      keyName: "*",
      action: "rotate_dek",
      source: "rotation_job",
      timestamp: Date.now(),
    });
    return row._id;
  },
});

/* ─── projectSecrets (the encrypted values) ─────────────────────── */

/**
 * List a project's secrets — names + scopes + metadata only, never
 * any ciphertext or fingerprint. Used by the workspace UI.
 */
export const listForProject = internalQuery({
  args: { projectId: v.string(), callerUserId: v.string() },
  handler: async (ctx, { projectId, callerUserId }) => {
    const rows = await ctx.db
      .query("projectSecrets")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .collect();
    // Filter out anything not owned by caller (defense in depth).
    return rows
      .filter((r) => r.userId === callerUserId)
      .map((r) => ({
        keyName: r.keyName,
        scope: r.scope,
        hint: r.hint,
        valueFingerprint: r.valueFingerprint,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        lastUsedAt: r.lastUsedAt,
      }));
  },
});

/**
 * Set or update a secret. Caller passes ciphertext + IV + tag
 * pre-computed by the backend's crypto layer. Convex never touches
 * the plaintext value.
 */
export const setSecret = internalMutation({
  args: {
    projectId: v.string(),
    callerUserId: v.string(),
    keyName: v.string(),
    valueCiphertext: v.string(),
    valueIv: v.string(),
    valueTag: v.string(),
    valueFingerprint: v.string(),
    hint: v.optional(v.string()),
    scope: scopeValidator,
  },
  handler: async (ctx, args) => {
    validateKeyName(args.keyName);

    // Defense-in-depth ownership check against the parent project row.
    await assertOwnerByIndex(ctx, {
      table: "projects",
      index: "by_projectId",
      keyField: "projectId",
      keyValue: args.projectId,
      callerUserId: args.callerUserId,
    });

    const existing = await ctx.db
      .query("projectSecrets")
      .withIndex("by_projectId_keyName", (q) =>
        q.eq("projectId", args.projectId).eq("keyName", args.keyName),
      )
      .unique();

    const now = Date.now();
    const action: "set" | "update" = existing ? "update" : "set";

    if (existing) {
      await ctx.db.patch(existing._id, {
        valueCiphertext: args.valueCiphertext,
        valueIv: args.valueIv,
        valueTag: args.valueTag,
        valueFingerprint: args.valueFingerprint,
        hint: args.hint,
        scope: args.scope,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("projectSecrets", {
        projectId: args.projectId,
        userId: args.callerUserId,
        keyName: args.keyName,
        valueCiphertext: args.valueCiphertext,
        valueIv: args.valueIv,
        valueTag: args.valueTag,
        valueFingerprint: args.valueFingerprint,
        hint: args.hint,
        scope: args.scope,
        createdAt: now,
        updatedAt: now,
      });
    }

    await ctx.db.insert("projectSecretEvents", {
      projectId: args.projectId,
      userId: args.callerUserId,
      keyName: args.keyName,
      action,
      source: "workspace_ui",
      timestamp: now,
      actorUserId: args.callerUserId,
    });
  },
});

/**
 * Delete a secret by key name. Logged in projectSecretEvents.
 */
export const deleteSecret = internalMutation({
  args: {
    projectId: v.string(),
    callerUserId: v.string(),
    keyName: v.string(),
  },
  handler: async (ctx, args) => {
    await assertOwnerByIndex(ctx, {
      table: "projects",
      index: "by_projectId",
      keyField: "projectId",
      keyValue: args.projectId,
      callerUserId: args.callerUserId,
    });
    const row = await ctx.db
      .query("projectSecrets")
      .withIndex("by_projectId_keyName", (q) =>
        q.eq("projectId", args.projectId).eq("keyName", args.keyName),
      )
      .unique();
    if (!row) return;
    if (row.userId !== args.callerUserId) {
      throw new Error("ownership violation");
    }
    await ctx.db.delete(row._id);
    await ctx.db.insert("projectSecretEvents", {
      projectId: args.projectId,
      userId: args.callerUserId,
      keyName: args.keyName,
      action: "delete",
      source: "workspace_ui",
      timestamp: Date.now(),
      actorUserId: args.callerUserId,
    });
  },
});

/**
 * Fetch encrypted secrets for the build / preview sandbox to inject
 * as env vars. The backend resolves the wrapped DEK separately,
 * unwraps it locally, then decrypts each value before passing to
 * docker --env.
 *
 * Returns full ciphertext + metadata for the requested scope. The
 * caller (backend service, not user) MUST have already verified
 * the project belongs to the requesting session.
 */
export const getForBuild = internalQuery({
  args: {
    projectId: v.string(),
    scope: v.union(v.literal("preview"), v.literal("production")),
  },
  handler: async (ctx, { projectId, scope }) => {
    const rows = await ctx.db
      .query("projectSecrets")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .collect();
    return rows
      .filter((r) => r.scope === scope || r.scope === "both")
      .map((r) => ({
        keyName: r.keyName,
        valueCiphertext: r.valueCiphertext,
        valueIv: r.valueIv,
        valueTag: r.valueTag,
      }));
  },
});

/**
 * Record a "used by sandbox" event without exposing values. Called
 * by the build / preview sandbox after a successful inject so the
 * UI can show "last used 2 min ago" per secret.
 */
export const markUsedForBuild = internalMutation({
  args: {
    projectId: v.string(),
    keyNames: v.array(v.string()),
    source: v.union(v.literal("build_sandbox"), v.literal("preview_sandbox")),
  },
  handler: async (ctx, { projectId, keyNames, source }) => {
    const now = Date.now();
    const action = source === "build_sandbox" ? "decrypt_for_build" : "decrypt_for_preview";

    // Look up project to find owner for the event log
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    const userId = project?.userId ?? "system";

    for (const keyName of keyNames) {
      const row = await ctx.db
        .query("projectSecrets")
        .withIndex("by_projectId_keyName", (q) =>
          q.eq("projectId", projectId).eq("keyName", keyName),
        )
        .unique();
      if (row) {
        await ctx.db.patch(row._id, { lastUsedAt: now });
      }
      await ctx.db.insert("projectSecretEvents", {
        projectId,
        userId,
        keyName,
        action,
        source,
        timestamp: now,
      });
    }
  },
});

/**
 * Recent audit events for a project (most recent first). Used by the
 * workspace UI for a "secret activity" view. Ciphertext-free.
 */
export const recentEvents = internalQuery({
  args: { projectId: v.string(), callerUserId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { projectId, callerUserId, limit }) => {
    await assertOwnerByIndex(ctx, {
      table: "projects",
      index: "by_projectId",
      keyField: "projectId",
      keyValue: projectId,
      callerUserId,
    });
    const rows = await ctx.db
      .query("projectSecretEvents")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .order("desc")
      .take(Math.min(limit ?? 50, 200));
    return rows.map((r) => ({
      keyName: r.keyName,
      action: r.action,
      source: r.source,
      timestamp: r.timestamp,
    }));
  },
});
