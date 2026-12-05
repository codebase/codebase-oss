/**
 * Admin secrets API — metadata only, by construction.
 *
 * Two stores hold customer secrets: `credentialVault` (integration
 * credentials, AES-256-GCM under WORKSPACE_SECRETS_KEY) and `projectSecrets`
 * (per-project env vars, encrypted with a project DEK wrapped by
 * SECRETS_MASTER_KEK). Convex holds only ciphertext in both cases; the keys
 * live in the backend service layer.
 *
 * This module deliberately cannot leak either. `ciphertext`, `iv`, `authTag`,
 * `valueCiphertext`, `valueIv`, `valueTag` and the wrapped DEK fields are
 * never in a return shape here. `valueFingerprint` is safe by design — the
 * schema documents it as display-only and non-reversible.
 *
 * If someone later asks for "just let admins peek", the answer is a rotation
 * flow, not a decrypt endpoint. An admin panel that can read customer secrets
 * is a more attractive target than the secret store it reads from.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireFounder } from "./auth";
import { writeAudit } from "./audit";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Past this, a credential has outlived any sensible rotation policy. */
export const STALE_ROTATION_DAYS = 180;

async function emailsByUserId(ctx: any, ids: string[]) {
  const out = new Map<string, string | null>();
  for (const userId of new Set(ids)) {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q: any) => q.eq("externalId", userId))
      .unique();
    out.set(userId, user?.email ?? null);
  }
  return out;
}

// ─── Credential vault (metadata) ──────────────────────────────────────
export const vault = query({
  args: {
    callerExternalId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 300, 500);
    const now = Date.now();

    const rows = await ctx.db
      .query("credentialVault")
      .withIndex("by_updatedAt")
      .order("desc")
      .take(limit);

    const emails = await emailsByUserId(ctx, rows.map((r) => r.userId));

    const stats = {
      total: rows.length,
      expiringSoon: rows.filter(
        (r) => r.expiresAt && r.expiresAt > now && r.expiresAt - now < 30 * DAY_MS,
      ).length,
      expired: rows.filter((r) => r.expiresAt && r.expiresAt <= now).length,
      staleRotation: rows.filter((r) => now - r.lastRotatedAt > STALE_ROTATION_DAYS * DAY_MS)
        .length,
      accessed24h: rows.filter((r) => now - r.lastAccessedAt < DAY_MS).length,
    };

    return {
      stats,
      staleRotationDays: STALE_ROTATION_DAYS,
      truncated: rows.length >= limit,
      // Every field below is metadata. Ciphertext, IV and auth tag are absent
      // deliberately — see the module header.
      rows: rows.map((r) => ({
        _id: String(r._id),
        userId: r.userId,
        email: emails.get(r.userId) ?? null,
        integrationSlug: r.integrationSlug,
        credentialType: r.credentialType,
        label: r.label,
        scope: r.scope,
        projectCount: r.projectIds.length,
        keyVersion: r.keyVersion,
        expiresAt: r.expiresAt ?? null,
        lastRotatedAt: r.lastRotatedAt,
        lastAccessedAt: r.lastAccessedAt,
        accessCount: r.accessCount,
        createdAt: r.createdAt,
      })),
    };
  },
});

// ─── Project env secrets (counts + fingerprints only) ─────────────────
export const projectSecrets = query({
  args: {
    callerExternalId: v.optional(v.string()),
    projectId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 300, 500);

    const rows = args.projectId
      ? await ctx.db
          .query("projectSecrets")
          .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId!))
          .take(limit)
      : await ctx.db.query("projectSecrets").order("desc").take(limit);

    const emails = await emailsByUserId(ctx, rows.map((r) => r.userId));

    // Roll up per project — an operator cares about "which project holds
    // production secrets", not about scrolling a flat list of env var names.
    const byProject = new Map<
      string,
      { projectId: string; userId: string; email: string | null; count: number; production: number; lastUpdatedAt: number }
    >();
    for (const r of rows) {
      const agg =
        byProject.get(r.projectId) ??
        {
          projectId: r.projectId,
          userId: r.userId,
          email: emails.get(r.userId) ?? null,
          count: 0,
          production: 0,
          lastUpdatedAt: 0,
        };
      agg.count += 1;
      if (r.scope === "production" || r.scope === "both") agg.production += 1;
      agg.lastUpdatedAt = Math.max(agg.lastUpdatedAt, r.updatedAt);
      byProject.set(r.projectId, agg);
    }

    return {
      truncated: rows.length >= limit,
      projects: [...byProject.values()].sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt),
      // `valueFingerprint` is documented in the schema as display-only and
      // non-reversible; it is the one value-derived field that is safe here.
      rows: rows.map((r) => ({
        _id: String(r._id),
        projectId: r.projectId,
        userId: r.userId,
        email: emails.get(r.userId) ?? null,
        keyName: r.keyName,
        fingerprint: r.valueFingerprint,
        hint: r.hint ?? null,
        scope: r.scope,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        lastUsedAt: r.lastUsedAt ?? null,
      })),
    };
  },
});

// ─── Credential access audit feed ─────────────────────────────────────
export const credentialAudit = query({
  args: {
    callerExternalId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 200, 500);

    const rows = await ctx.db
      .query("credentialAuditLog")
      .withIndex("by_timestamp")
      .order("desc")
      .take(limit);

    const emails = await emailsByUserId(ctx, rows.map((r) => r.userId));

    return {
      truncated: rows.length >= limit,
      rows: rows.map((r) => ({
        _id: String(r._id),
        userId: r.userId,
        email: emails.get(r.userId) ?? null,
        credentialId: String(r.credentialId),
        action: r.action,
        projectId: r.metadata?.projectId ?? null,
        reason: r.metadata?.reason ?? null,
        timestamp: r.timestamp,
      })),
    };
  },
});

// ─── Revoke a vault credential ────────────────────────────────────────
// Deletes the row, which destroys the only copy of that ciphertext. Founder
// gated for that reason, and it writes to both audit trails: the credential
// log the owner can see, and the admin log an incident review reads.
export const revokeCredential = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    credentialId: v.id("credentialVault"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const credential = await ctx.db.get(args.credentialId);
    if (!credential) return { ok: true, changed: false };

    await ctx.db.insert("credentialAuditLog", {
      userId: credential.userId,
      credentialId: credential._id,
      action: "revoked" as const,
      metadata: { reason: `admin revoke: ${reason}` },
      timestamp: Date.now(),
    });

    await ctx.db.delete(credential._id);

    await writeAudit(ctx, {
      actor,
      action: "secrets.credential.revoke",
      targetType: "credentialVault",
      targetId: String(credential._id),
      before: {
        owner: credential.userId,
        integrationSlug: credential.integrationSlug,
        credentialType: credential.credentialType,
        label: credential.label,
        keyVersion: credential.keyVersion,
        accessCount: credential.accessCount,
      },
      after: null,
      reason,
    });
    return { ok: true, changed: true };
  },
});
