/**
 * Credential Vault — Q-24b Secrets at Rest
 *
 * Wires secretsCipher (AES-256-GCM) into the Convex credential_vault
 * write/read boundary. Follows the deploy.ts pattern:
 *
 *  - internalMutation  → only backend (with WORKSPACE_SECRETS_KEY) can write
 *  - query             → returns metadata only, never plaintext or ciphertext
 *  - internalMutation  → audit log append
 *
 * Decryption happens in the backend service layer (Node), not in Convex
 * actions, because secretsCipher needs the WORKSPACE_SECRETS_KEY env var.
 *
 * Reference: .settings/features/feature-workspace-encrypt.md
 *            .settings/platform/integrations.md §Credential Vault
 */
import { internalMutation, internalQuery, query } from "./_generated/server";
import { v } from "convex/values";

const credentialTypeValidator = v.union(
  v.literal("api_key"),
  v.literal("oauth_token"),
  v.literal("connection_string"),
  v.literal("keypair"),
);

const scopeValidator = v.union(v.literal("user"), v.literal("project"));

// ─── Write boundary ────────────────────────────────────────────────────

/**
 * Store an already-encrypted credential. The backend encrypts via
 * secretsCipher before calling this mutation — Convex never sees plaintext.
 */
export const store = internalMutation({
  args: {
    userId: v.string(),
    integrationSlug: v.string(),
    credentialType: credentialTypeValidator,
    ciphertext: v.string(),
    iv: v.string(),
    authTag: v.string(),
    keyVersion: v.number(),
    label: v.string(),
    scope: scopeValidator,
    projectIds: v.array(v.string()),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    // Upsert: if a credential already exists for this user+integration,
    // rotate in place rather than creating a duplicate row.
    const existing = await ctx.db
      .query("credentialVault")
      .withIndex("by_userId_integrationSlug", (q) =>
        q.eq("userId", args.userId).eq("integrationSlug", args.integrationSlug),
      )
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        credentialType: args.credentialType,
        ciphertext: args.ciphertext,
        iv: args.iv,
        authTag: args.authTag,
        keyVersion: args.keyVersion,
        label: args.label,
        scope: args.scope,
        projectIds: args.projectIds,
        expiresAt: args.expiresAt,
        lastRotatedAt: now,
        updatedAt: now,
      });

      await ctx.db.insert("credentialAuditLog", {
        userId: args.userId,
        credentialId: existing._id,
        action: "rotated",
        timestamp: now,
      });

      return existing._id;
    }

    const id = await ctx.db.insert("credentialVault", {
      userId: args.userId,
      integrationSlug: args.integrationSlug,
      credentialType: args.credentialType,
      ciphertext: args.ciphertext,
      iv: args.iv,
      authTag: args.authTag,
      keyVersion: args.keyVersion,
      label: args.label,
      scope: args.scope,
      projectIds: args.projectIds,
      expiresAt: args.expiresAt,
      lastRotatedAt: now,
      lastAccessedAt: now,
      accessCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("credentialAuditLog", {
      userId: args.userId,
      credentialId: id,
      action: "created",
      timestamp: now,
    });

    return id;
  },
});

/**
 * Fetch encrypted components for backend-side decryption. Only called
 * by the backend service layer — never exposed to the client.
 */
export const getEncrypted = internalMutation({
  args: {
    userId: v.string(),
    integrationSlug: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("credentialVault")
      .withIndex("by_userId_integrationSlug", (q) =>
        q.eq("userId", args.userId).eq("integrationSlug", args.integrationSlug),
      )
      .first();

    if (!row) return null;

    const now = Date.now();
    await ctx.db.patch(row._id, {
      lastAccessedAt: now,
      accessCount: row.accessCount + 1,
    });

    await ctx.db.insert("credentialAuditLog", {
      userId: args.userId,
      credentialId: row._id,
      action: "accessed",
      timestamp: now,
    });

    return {
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.authTag,
      keyVersion: row.keyVersion,
    };
  },
});

// ─── Read boundary (metadata only) ────────────────────────────────────

/**
 * List credentials for a user. Returns metadata only — no ciphertext,
 * no plaintext. Frontend uses this to render the integrations panel.
 */
// internal: only the backend should list a user's credentials. The
// previous public-query path let anyone with the Convex URL enumerate
// any user's credential metadata (integration slugs, labels, expiry).
export const list = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("credentialVault")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();

    return rows.map((row) => ({
      _id: row._id,
      integrationSlug: row.integrationSlug,
      credentialType: row.credentialType,
      label: row.label,
      scope: row.scope,
      projectIds: row.projectIds,
      expiresAt: row.expiresAt,
      lastRotatedAt: row.lastRotatedAt,
      lastAccessedAt: row.lastAccessedAt,
      accessCount: row.accessCount,
      createdAt: row.createdAt,
    }));
  },
});

// ─── Delete ────────────────────────────────────────────────────────────

/**
 * Revoke and delete a credential. Appends an audit log entry before
 * removing the row so the deletion is traceable.
 */
export const remove = internalMutation({
  args: {
    credentialId: v.id("credentialVault"),
    userId: v.string(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.credentialId);
    if (!row || row.userId !== args.userId) return null;

    await ctx.db.insert("credentialAuditLog", {
      userId: args.userId,
      credentialId: args.credentialId,
      action: "deleted",
      metadata: args.reason ? { reason: args.reason } : undefined,
      timestamp: Date.now(),
    });

    await ctx.db.delete(args.credentialId);
    return args.credentialId;
  },
});

// ─── Audit ─────────────────────────────────────────────────────────────

/**
 * Fetch recent audit log entries for a credential.
 */
export const auditLog = internalQuery({
  args: {
    credentialId: v.id("credentialVault"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("credentialAuditLog")
      .withIndex("by_credentialId", (q) => q.eq("credentialId", args.credentialId))
      .order("desc")
      .take(args.limit ?? 50);
  },
});
