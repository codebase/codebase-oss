/**
 * Admin access API — platform-side revocation of anything that grants API
 * access on a user's behalf: personal API keys, OAuth clients and their
 * refresh tokens, and workspace share links.
 *
 * Before this module, revoking a leaked key required its owner to do it, or
 * an engineer with database access. Incident response cannot depend on
 * either.
 *
 * Secret material never leaves Convex. `apiKeys.keyHash`, `oauthTokens
 * .refreshToken` and `shareTokens.tokenHash` are omitted from every return
 * shape here — an operator needs to identify and kill a credential, not read
 * it, and a panel that could read it would be a better target than the
 * credential store.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireFounder } from "./auth";
import { writeAudit } from "./audit";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How far back a search reads before giving up. Larger than the default page
 * bound because filtering client-side over one page is how a search answers
 * "no such key" for a key that exists — a wrong answer, not a partial one.
 * Callers must report `searchScanned` so the empty state can distinguish
 * "no such record" from "not in the rows I read".
 */
const SEARCH_SCAN = 2000;

function matches(haystack: Array<string | null | undefined>, needle: string): boolean {
  return haystack.some((value) => (value ?? "").toLowerCase().includes(needle));
}

/** A redirect URI that matches more than one origin is a real misconfiguration. */
export function isWildcardRedirect(uri: string): boolean {
  return uri.includes("*") || uri.trim() === "";
}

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

// ─── API keys ─────────────────────────────────────────────────────────
export const apiKeys = query({
  args: {
    callerExternalId: v.optional(v.string()),
    includeRevoked: v.optional(v.boolean()),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const needle = (args.search ?? "").trim().toLowerCase();
    // A search reads deeper than a browse — the point is to find the row, and
    // a match sitting outside the first page is the case that used to report
    // "no keys match".
    const scan = needle ? SEARCH_SCAN : Math.min(args.limit ?? 300, 500);

    const raw = await ctx.db
      .query("apiKeys")
      .withIndex("by_createdAt")
      .order("desc")
      .take(scan);

    const visible = args.includeRevoked ? raw : raw.filter((k) => !k.revokedAt);
    // Decorate before matching so a search on an owner's email works; the
    // email lives on `users`, not on the key.
    const emails = await emailsByUserId(ctx, visible.map((k) => k.userId));
    const rows = needle
      ? visible.filter((k) =>
          matches([k.name, k.prefix, k.userId, emails.get(k.userId)], needle),
        )
      : visible;

    let active = 0;
    let stale = 0;
    let expiringSoon = 0;
    for (const k of rows) {
      if (k.revokedAt) continue;
      active += 1;
      const lastUse = k.lastUsedAt ?? k.createdAt;
      if (now - lastUse > 90 * DAY_MS) stale += 1;
      if (k.expiresAt && k.expiresAt > now && k.expiresAt - now < 7 * DAY_MS) expiringSoon += 1;
    }

    return {
      stats: { active, stale, expiringSoon },
      truncated: raw.length >= scan,
      // What the search actually covered, so "no results" can be qualified
      // rather than stated as fact.
      searched: !!needle,
      searchScanned: raw.length,
      searchBound: scan,
      rows: rows.map((k) => ({
        _id: String(k._id),
        userId: k.userId,
        email: emails.get(k.userId) ?? null,
        name: k.name,
        prefix: k.prefix,
        scopes: k.scopes,
        environment: k.environment,
        createdAt: k.createdAt,
        lastUsedAt: k.lastUsedAt ?? null,
        expiresAt: k.expiresAt ?? null,
        revokedAt: k.revokedAt ?? null,
      })),
    };
  },
});

export const revokeApiKey = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    keyId: v.id("apiKeys"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const key = await ctx.db.get(args.keyId);
    if (!key) throw new Error("admin: api key not found");
    if (key.revokedAt) return { ok: true, changed: false };

    const revokedAt = Date.now();
    await ctx.db.patch(key._id, { revokedAt });

    await writeAudit(ctx, {
      actor,
      action: "access.apiKey.revoke",
      targetType: "apiKey",
      targetId: String(key._id),
      // The prefix identifies the key in logs without being the credential.
      before: { revokedAt: null, prefix: key.prefix, owner: key.userId },
      after: { revokedAt, scopes: key.scopes },
      reason,
    });
    return { ok: true, changed: true };
  },
});

// ─── OAuth clients ────────────────────────────────────────────────────
export const oauthClients = query({
  args: { callerExternalId: v.optional(v.string()) },
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const clients = await ctx.db.query("oauthClients").order("desc").take(200);

    const rows = [];
    for (const c of clients) {
      const tokens = await ctx.db
        .query("oauthTokens")
        .withIndex("by_clientId", (q) => q.eq("clientId", c.clientId))
        .take(500);
      rows.push({
        _id: String(c._id),
        clientId: c.clientId,
        name: c.name,
        scopes: c.scopes,
        redirectUris: c.redirectUris,
        wildcardRedirect: c.redirectUris.some(isWildcardRedirect),
        createdAt: c.createdAt,
        activeTokens: tokens.filter((t) => !t.revoked && t.expiresAt > now).length,
        totalTokens: tokens.length,
        distinctUsers: new Set(tokens.filter((t) => !t.revoked).map((t) => t.userId)).size,
      });
    }
    return { rows, misconfigured: rows.filter((r) => r.wildcardRedirect).length };
  },
});

export const revokeOauthClientTokens = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    clientId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    // Founder-gated: this signs out every user of that integration at once.
    await requireFounder(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const tokens = await ctx.db
      .query("oauthTokens")
      .withIndex("by_clientId", (q) => q.eq("clientId", args.clientId))
      .take(1000);

    // Flag rather than delete — same mechanism as `oauth.revokeAllUserTokens`,
    // and it keeps the row as evidence of what was cut off and when.
    const live = tokens.filter((t) => !t.revoked);
    for (const t of live) await ctx.db.patch(t._id, { revoked: true });

    await writeAudit(ctx, {
      actor,
      action: "access.oauthClient.revokeTokens",
      targetType: "oauthClient",
      targetId: args.clientId,
      before: {
        liveTokens: live.length,
        distinctUsers: new Set(live.map((t) => t.userId)).size,
      },
      after: { liveTokens: 0, totalTokens: tokens.length },
      reason,
    });
    return { ok: true, revoked: live.length };
  },
});

// ─── Workspace share links ────────────────────────────────────────────
export const shareTokens = query({
  args: {
    callerExternalId: v.optional(v.string()),
    includeRevoked: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 300, 500);
    const now = Date.now();

    const raw = await ctx.db.query("shareTokens").order("desc").take(limit);
    const rows = args.includeRevoked ? raw : raw.filter((t) => !t.revokedAt);
    const emails = await emailsByUserId(ctx, rows.map((t) => t.createdBy));

    return {
      truncated: raw.length >= limit,
      stats: {
        active: rows.filter((t) => !t.revokedAt && (!t.expiresAt || t.expiresAt > now)).length,
        neverExpires: rows.filter((t) => !t.revokedAt && !t.expiresAt).length,
        editors: rows.filter((t) => !t.revokedAt && t.role === "editor").length,
      },
      rows: rows.map((t) => ({
        _id: String(t._id),
        workspaceId: t.workspaceId,
        sessionId: t.sessionId,
        createdBy: t.createdBy,
        email: emails.get(t.createdBy) ?? null,
        role: t.role,
        label: t.label ?? null,
        expiresAt: t.expiresAt ?? null,
        revokedAt: t.revokedAt ?? null,
        expired: !!t.expiresAt && t.expiresAt <= now,
      })),
    };
  },
});

export const revokeShareToken = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    tokenId: v.id("shareTokens"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const token = await ctx.db.get(args.tokenId);
    if (!token) throw new Error("admin: share token not found");
    if (token.revokedAt) return { ok: true, changed: false };

    const revokedAt = Date.now();
    await ctx.db.patch(token._id, { revokedAt });

    await writeAudit(ctx, {
      actor,
      action: "access.shareToken.revoke",
      targetType: "shareToken",
      targetId: String(token._id),
      before: { revokedAt: null, role: token.role, workspaceId: token.workspaceId },
      after: { revokedAt },
      reason,
    });
    return { ok: true, changed: true };
  },
});
