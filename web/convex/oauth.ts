/**
 * Convex OAuth — Client, authorization code, and token management.
 *
 * Replaces: PG oauth_clients, oauth_codes, oauth_tokens tables + routes/oauth.js queries.
 * Handles the full PKCE flow for CLI authentication.
 */
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";

// ═══════════════════════════════════════════════════════════════════════
// OAuth Clients
// ═══════════════════════════════════════════════════════════════════════

// ─── Register an OAuth client ───────────────────────────────────────
export const createClient = internalMutation({
  args: {
    clientId: v.string(),
    name: v.string(),
    redirectUris: v.array(v.string()),
    scopes: v.array(v.string()),
    dynamic: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", args.clientId))
      .unique();

    if (existing) throw new Error(`Client already exists: ${args.clientId}`);

    return await ctx.db.insert("oauthClients", {
      clientId: args.clientId,
      name: args.name,
      redirectUris: args.redirectUris,
      scopes: args.scopes,
      createdAt: Date.now(),
      ...(args.dynamic ? { dynamic: true } : {}),
    });
  },
});

// ─── Set an existing client's scopes (idempotent grant) ─────────────
// internalMutation — backend/seed only. createClient throws when the client
// exists, so there was no way to grant a new scope (e.g. builds:write) to the
// long-lived CLI client without deleting it and invalidating issued tokens.
// This patches scopes in place. No-op (not an error) when the client is absent.
export const setClientScopes = internalMutation({
  args: { clientId: v.string(), scopes: v.array(v.string()) },
  handler: async (ctx, { clientId, scopes }) => {
    const existing = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
      .unique();
    if (!existing) return { updated: false, reason: "not-found" };
    await ctx.db.patch(existing._id, { scopes });
    return { updated: true, scopes };
  },
});

// ─── Get OAuth client ───────────────────────────────────────────────
export const getClient = internalQuery({
  args: { clientId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", args.clientId))
      .unique();
  },
});

// ─── List all OAuth clients ─────────────────────────────────────────
export const listClients = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("oauthClients").collect();
  },
});

// ─── Delete dynamic registrations that never connected ──────────────
// Anyone may register a connector client (RFC 7591, rate-limited per IP).
// One that has not completed an authorization — no grant, active or
// revoked — within a day was abandoned or never meant to be used, so the
// hourly cron deletes it. A connector that comes back later registers again.
export const ABANDONED_CLIENT_AGE_MS = 24 * 60 * 60 * 1000;
// Only registrations that crossed the line in the last month are examined.
// Clients that did connect stay forever, so scanning from the oldest would
// eventually fill every batch with them and never reach an abandoned one.
// Pass a longer lookbackMs once to clear an older backlog.
const PRUNE_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const PRUNE_BATCH = 500;

export const pruneAbandonedClients = internalMutation({
  args: { lookbackMs: v.optional(v.number()) },
  handler: async (ctx, { lookbackMs }) => {
    const cutoff = Date.now() - ABANDONED_CLIENT_AGE_MS;
    const floor = cutoff - (lookbackMs ?? PRUNE_LOOKBACK_MS);
    const candidates = await ctx.db
      .query("oauthClients")
      .withIndex("by_dynamic_createdAt", (q) =>
        q.eq("dynamic", true).gte("createdAt", floor).lt("createdAt", cutoff))
      .take(PRUNE_BATCH);
    let deleted = 0;
    for (const client of candidates) {
      const grant = await ctx.db
        .query("apiKeys")
        .withIndex("by_oauthClientId", (q) => q.eq("oauthClientId", client.clientId))
        .first();
      if (grant) continue;
      await ctx.db.delete(client._id);
      deleted++;
    }
    return { deleted };
  },
});

// ═══════════════════════════════════════════════════════════════════════
// Authorization Codes (60s TTL, single-use)
// ═══════════════════════════════════════════════════════════════════════

// ─── Create an authorization code ───────────────────────────────────
export const createCode = internalMutation({
  args: {
    code: v.string(),
    clientId: v.string(),
    userId: v.string(),
    codeChallenge: v.string(),
    redirectUri: v.string(),
    scopes: v.array(v.string()),
    resource: v.optional(v.string()),
    budgetCredits: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("oauthCodes", {
      code: args.code,
      clientId: args.clientId,
      userId: args.userId,
      codeChallenge: args.codeChallenge,
      redirectUri: args.redirectUri,
      scopes: args.scopes,
      expiresAt: Date.now() + 60 * 1000, // 60 seconds
      used: false,
      ...(args.resource ? { resource: args.resource } : {}),
      ...(args.budgetCredits !== undefined ? { budgetCredits: args.budgetCredits } : {}),
    });
  },
});

// ─── Consume an authorization code (single-use, atomic) ─────────────
export const consumeCode = internalMutation({
  args: { code: v.string(), clientId: v.string() },
  handler: async (ctx, args) => {
    const codeRecord = await ctx.db
      .query("oauthCodes")
      .withIndex("by_code", (q) => q.eq("code", args.code))
      .unique();

    // A grant belongs to the client it was issued to. Checked before the
    // single-use patch so a wrong-client probe cannot burn a valid code.
    if (!codeRecord || codeRecord.clientId !== args.clientId) return null;
    if (codeRecord.used) return null;
    if (codeRecord.expiresAt < Date.now()) return null;

    // Mark as used atomically
    await ctx.db.patch(codeRecord._id, { used: true });

    return {
      clientId: codeRecord.clientId,
      userId: codeRecord.userId,
      codeChallenge: codeRecord.codeChallenge,
      redirectUri: codeRecord.redirectUri,
      scopes: codeRecord.scopes,
      resource: codeRecord.resource ?? null,
      budgetCredits: codeRecord.budgetCredits ?? null,
    };
  },
});

// ═══════════════════════════════════════════════════════════════════════
// Refresh Tokens (30d TTL, revocable, rotatable)
// ═══════════════════════════════════════════════════════════════════════

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The stored row for a presented refresh token: by hash, else (legacy rows
 * written before hashing) by the plaintext value.
 */
async function findRefreshToken(ctx: QueryCtx, refreshToken: string) {
  const hash = await sha256Hex(refreshToken);
  const hashed = await ctx.db
    .query("oauthTokens")
    .withIndex("by_refreshTokenHash", (q) => q.eq("refreshTokenHash", hash))
    .unique();
  if (hashed) return { token: hashed, hash };
  const legacy = await ctx.db
    .query("oauthTokens")
    .withIndex("by_refreshToken", (q) => q.eq("refreshToken", refreshToken))
    .unique();
  return { token: legacy, hash };
}

// Rotated tokens are kept this long after rotation so a replay of a stale
// copy is still recognised as reuse (and revokes the grant) instead of
// looking like an unknown token.
const ROTATED_TOKEN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

// ─── Create a refresh token ─────────────────────────────────────────
export const createToken = internalMutation({
  args: {
    userId: v.string(),
    clientId: v.string(),
    refreshToken: v.string(),
    scopes: v.array(v.string()),
    grantPrefix: v.optional(v.string()),
    resource: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("oauthTokens", {
      userId: args.userId,
      clientId: args.clientId,
      refreshTokenHash: await sha256Hex(args.refreshToken),
      scopes: args.scopes,
      expiresAt: now + 30 * 24 * 60 * 60 * 1000, // 30 days
      revoked: false,
      lastUsedAt: now,
      createdAt: now,
      ...(args.grantPrefix ? { grantPrefix: args.grantPrefix } : {}),
      ...(args.resource ? { resource: args.resource } : {}),
    });
  },
});

// ─── Inspect a refresh token for server-side revocation checks ──────
export const getRefreshTokenMetadata = internalQuery({
  args: { refreshToken: v.string() },
  handler: async (ctx, args) => {
    const { token } = await findRefreshToken(ctx, args.refreshToken);

    if (!token) return null;
    return {
      userId: token.userId,
      clientId: token.clientId,
      revoked: token.revoked,
      expiresAt: token.expiresAt,
    };
  },
});

/**
 * Revoke a connector grant: its apiKeys row (every access token is checked
 * against it on each request) and every refresh token issued under it.
 */
export async function revokeConnectorGrant(ctx: MutationCtx, clientId: string, grantPrefix: string) {
  const now = Date.now();
  const grant = await ctx.db
    .query("apiKeys")
    .withIndex("by_prefix", (q) => q.eq("prefix", grantPrefix))
    .first();
  if (grant && grant.oauthClientId === clientId && !grant.revokedAt) {
    await ctx.db.patch(grant._id, { revokedAt: now });
  }
  const tokens = await ctx.db
    .query("oauthTokens")
    .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
    .collect();
  for (const row of tokens) {
    if (row.grantPrefix === grantPrefix && !row.revoked) {
      await ctx.db.patch(row._id, { revoked: true });
    }
  }
}

// ─── Validate and consume a refresh token (rotate) ──────────────────
export const consumeRefreshToken = internalMutation({
  args: { refreshToken: v.string(), clientId: v.string() },
  handler: async (ctx, args) => {
    const { token, hash } = await findRefreshToken(ctx, args.refreshToken);

    // The refresh grant has no PKCE, so this is the only thing stopping one
    // client from redeeming another's token and rotating it to itself.
    if (!token || token.clientId !== args.clientId) return null;
    // A connector token that was already rotated is being replayed: either
    // the client or an attacker holds a stale copy, and there is no telling
    // which. Revoke the whole grant so neither keeps access (RFC 9700).
    if (token.rotatedAt !== undefined && token.grantPrefix) {
      await revokeConnectorGrant(ctx, token.clientId, token.grantPrefix);
      return { reused: true as const };
    }
    if (token.revoked) return null;
    if (token.expiresAt < Date.now()) return null;

    // Revoke old token (caller will create new one). A legacy plaintext row
    // is re-keyed by hash here, so its replay is still found after rotation.
    const now = Date.now();
    await ctx.db.patch(token._id, {
      revoked: true,
      lastUsedAt: now,
      rotatedAt: now,
      refreshTokenHash: hash,
      refreshToken: undefined,
    });

    return {
      userId: token.userId,
      clientId: token.clientId,
      scopes: token.scopes,
      grantPrefix: token.grantPrefix ?? null,
      resource: token.resource ?? null,
    };
  },
});

// ─── Revoke a specific token ────────────────────────────────────────
export const revokeToken = internalMutation({
  args: { refreshToken: v.string() },
  handler: async (ctx, args) => {
    const { token } = await findRefreshToken(ctx, args.refreshToken);

    if (token) {
      await ctx.db.patch(token._id, { revoked: true });
    }
  },
});

// ─── Revoke all tokens for a user ───────────────────────────────────
export const revokeAllUserTokens = internalMutation({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const tokens = await ctx.db
      .query("oauthTokens")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();

    for (const token of tokens) {
      if (!token.revoked) {
        await ctx.db.patch(token._id, { revoked: true });
      }
    }

    return tokens.length;
  },
});

// ═══════════════════════════════════════════════════════════════════════
// Device Authorization Grant — RFC 8628 (headless CLI login)
// ═══════════════════════════════════════════════════════════════════════

// ─── Create a device + user code pair (status: pending) ─────────────
export const createDeviceCode = internalMutation({
  args: {
    deviceCode: v.string(),
    userCode: v.string(),
    clientId: v.string(),
    scopes: v.array(v.string()),
    expiresInSec: v.number(),
    interval: v.number(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("oauthDeviceCodes", {
      deviceCode: args.deviceCode,
      userCode: args.userCode,
      clientId: args.clientId,
      scopes: args.scopes,
      status: "pending",
      expiresAt: Date.now() + args.expiresInSec * 1000,
      interval: args.interval,
      used: false,
    });
  },
});

// ─── Look up a pending request by user code (for the approval page) ──
// Returns only display-safe fields; never the deviceCode secret.
export const getDeviceByUserCode = internalQuery({
  args: { userCode: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("oauthDeviceCodes")
      .withIndex("by_userCode", (q) => q.eq("userCode", args.userCode))
      .unique();
    if (!row) return null;
    return {
      clientId: row.clientId,
      scopes: row.scopes,
      status: row.status,
      expired: row.expiresAt < Date.now(),
    };
  },
});

// ─── Approve or deny a device request by user code ──────────────────
// userId is the approving user's external id (from a verified session).
export const decideDeviceCode = internalMutation({
  args: {
    userCode: v.string(),
    userId: v.string(),
    approve: v.boolean(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("oauthDeviceCodes")
      .withIndex("by_userCode", (q) => q.eq("userCode", args.userCode))
      .unique();
    if (!row) return { ok: false, reason: "not_found" };
    if (row.expiresAt < Date.now()) return { ok: false, reason: "expired" };
    if (row.status !== "pending") return { ok: false, reason: "already_decided" };

    await ctx.db.patch(row._id, {
      status: args.approve ? "approved" : "denied",
      userId: args.approve ? args.userId : undefined,
    });
    return { ok: true, clientId: row.clientId };
  },
});

// ─── Poll a device code (called by the token endpoint) ──────────────
// Enforces the RFC 8628 polling interval (slow_down) and single-use.
// On approval, atomically marks `used` and returns the grant material.
export const pollDeviceCode = internalMutation({
  args: { deviceCode: v.string(), clientId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("oauthDeviceCodes")
      .withIndex("by_deviceCode", (q) => q.eq("deviceCode", args.deviceCode))
      .unique();

    if (!row || row.clientId !== args.clientId) return { status: "invalid" };

    const now = Date.now();
    if (row.expiresAt < now) return { status: "expired" };

    // Rate-limit polls: if the device polls faster than the advertised
    // interval, tell it to slow down without advancing other state.
    if (row.lastPolledAt && now - row.lastPolledAt < row.interval * 1000) {
      return { status: "slow_down" };
    }

    if (row.status === "denied") return { status: "denied" };

    if (row.status === "approved") {
      if (row.used) return { status: "expired" }; // already exchanged
      await ctx.db.patch(row._id, { used: true });
      return { status: "approved", userId: row.userId, scopes: row.scopes };
    }

    // Still pending — record the poll time for slow_down accounting.
    await ctx.db.patch(row._id, { lastPolledAt: now });
    return { status: "pending" };
  },
});

// ═══════════════════════════════════════════════════════════════════════
// Cleanup (called by cron)
// ═══════════════════════════════════════════════════════════════════════

// ─── Clean up expired codes and revoked tokens ──────────────────────
// Both tables now have a by_expiresAt index so cleanup scans only the
// already-expired rows instead of the entire table. At 16k+ rows the
// old .collect() approach hit Convex's read budget and silently
// stopped purging; expired rows accumulated.
export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let codesDeleted = 0;
    let tokensDeleted = 0;

    // Delete expired codes via by_expiresAt index. A separate pass picks
    // up `used` codes that haven't yet expired (rare; codes are
    // single-use with a 60s TTL so most used codes are already in the
    // expired set by the next cron tick).
    const expiredCodes = await ctx.db
      .query("oauthCodes")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .collect();
    for (const code of expiredCodes) {
      await ctx.db.delete(code._id);
      codesDeleted++;
    }

    // Delete expired tokens via by_expiresAt index — except a recently
    // rotated one, which is the evidence reuse detection needs.
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const rotatedRecently = (token: { rotatedAt?: number }) =>
      token.rotatedAt !== undefined && token.rotatedAt > now - ROTATED_TOKEN_RETENTION_MS;
    const expiredTokens = await ctx.db
      .query("oauthTokens")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .collect();
    for (const token of expiredTokens) {
      if (rotatedRecently(token)) continue;
      await ctx.db.delete(token._id);
      tokensDeleted++;
    }
    // Revoked-but-still-unexpired tokens older than 7 days. Bounded by the
    // index rather than scanning every token ever issued.
    const revokedOldEnough = await ctx.db
      .query("oauthTokens")
      .withIndex("by_revoked_createdAt", (q) =>
        q.eq("revoked", true).lt("createdAt", sevenDaysAgo)
      )
      .collect();
    for (const token of revokedOldEnough) {
      if (rotatedRecently(token)) continue;
      await ctx.db.delete(token._id);
      tokensDeleted++;
    }

    // Delete expired device-authorization requests via by_expiresAt.
    let deviceCodesDeleted = 0;
    const expiredDeviceCodes = await ctx.db
      .query("oauthDeviceCodes")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .collect();
    for (const dc of expiredDeviceCodes) {
      await ctx.db.delete(dc._id);
      deviceCodesDeleted++;
    }

    return { codesDeleted, tokensDeleted, deviceCodesDeleted };
  },
});
