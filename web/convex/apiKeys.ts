/**
 * API Keys — Convex mutations + queries (Q-79)
 *
 * Keys are stored as SHA-256 hashes. The raw key is never persisted.
 * Everything here is internal-only (code-9frh): a public `create` would
 * let any client mint a working key (they choose the hash) for any
 * victim userId, and a public `revoke` is a one-call key-killing DoS.
 * The authed /api/v1/api-keys routes are the only path in.
 */
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { revokeConnectorGrant } from "./oauth";

const budgetValidator = v.union(v.number(), v.null());

/** A key budget is a whole, non-negative number of credits, or null (no limit). */
function assertValidBudget(budgetCredits: number | null | undefined) {
  if (budgetCredits === null || budgetCredits === undefined) return;
  if (!Number.isInteger(budgetCredits) || budgetCredits < 0) {
    throw new Error("budgetCredits must be a non-negative whole number of credits");
  }
}

export const create = internalMutation({
  args: {
    userId: v.string(),
    keyHash: v.string(),
    prefix: v.string(),
    name: v.string(),
    scopes: v.array(v.string()),
    environment: v.union(v.literal("live"), v.literal("test")),
    expiresAt: v.union(v.number(), v.null()),
    createdAt: v.number(),
    budgetCredits: v.optional(budgetValidator),
    // Rotation carries usage over so a new secret is not a budget reset.
    creditsSpent: v.optional(v.number()),
    buildCount: v.optional(v.number()),
    // An OAuth connector grant (routes/mcpOauth.js), not an owner-made key.
    oauthClientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    assertValidBudget(args.budgetCredits);
    // Check for duplicate prefix
    const existing = await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", args.prefix))
      .first();
    if (existing) throw new Error("Key prefix collision — retry");

    return await ctx.db.insert("apiKeys", {
      ...args,
      budgetCredits: args.budgetCredits ?? null,
      creditsSpent: Math.max(0, args.creditsSpent ?? 0),
      buildCount: Math.max(0, args.buildCount ?? 0),
      lastUsedAt: null,
      revokedAt: null,
    });
  },
});

/**
 * The grant behind a connector's first code exchange. A user has at most one
 * active grant per OAuth client: approving the same client again (a
 * reconnect) reuses it with the newly chosen limit and scopes, so its spend
 * and build count carry over and Settings shows one connected app. Its
 * existing tokens stay valid — it is the same grant. Duplicates left by
 * earlier reconnects are folded into the newest and revoked with their tokens.
 */
export const upsertConnectorGrant = internalMutation({
  args: {
    userId: v.string(),
    keyHash: v.string(),
    prefix: v.string(),
    name: v.string(),
    scopes: v.array(v.string()),
    createdAt: v.number(),
    budgetCredits: budgetValidator,
    oauthClientId: v.string(),
  },
  handler: async (ctx, args) => {
    assertValidBudget(args.budgetCredits);
    const active = (await ctx.db
      .query("apiKeys")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect())
      .filter((row) => row.oauthClientId === args.oauthClientId && !row.revokedAt)
      .sort((a, b) => b.createdAt - a.createdAt);

    const [keep, ...duplicates] = active;
    if (keep) {
      let creditsSpent = keep.creditsSpent ?? 0;
      let buildCount = keep.buildCount ?? 0;
      for (const duplicate of duplicates) {
        creditsSpent += duplicate.creditsSpent ?? 0;
        buildCount += duplicate.buildCount ?? 0;
        await revokeConnectorGrant(ctx, args.oauthClientId, duplicate.prefix);
      }
      await ctx.db.patch(keep._id, {
        name: args.name,
        scopes: args.scopes,
        budgetCredits: args.budgetCredits,
        creditsSpent,
        buildCount,
      });
      return { prefix: keep.prefix, reused: true };
    }

    const collision = await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", args.prefix))
      .first();
    if (collision) throw new Error("Key prefix collision — retry");
    await ctx.db.insert("apiKeys", {
      ...args,
      environment: "live",
      expiresAt: null,
      creditsSpent: 0,
      buildCount: 0,
      lastUsedAt: null,
      revokedAt: null,
    });
    return { prefix: args.prefix, reused: false };
  },
});

export const getByHash = internalQuery({
  args: { keyHash: v.string() },
  handler: async (ctx, { keyHash }) => {
    return await ctx.db
      .query("apiKeys")
      .withIndex("by_hash", (q) => q.eq("keyHash", keyHash))
      .first();
  },
});

/** A grant's live row, looked up from the prefix its access tokens carry. */
export const getByPrefix = internalQuery({
  args: { prefix: v.string() },
  handler: async (ctx, { prefix }) => {
    return await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", prefix))
      .first();
  },
});

export const listByUser = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    return await ctx.db
      .query("apiKeys")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
  },
});

const TOUCH_DEBOUNCE_MS = 60_000;

export const touch = internalMutation({
  args: { keyHash: v.string() },
  handler: async (ctx, { keyHash }) => {
    const key = await ctx.db
      .query("apiKeys")
      .withIndex("by_hash", (q) => q.eq("keyHash", keyHash))
      .first();
    // Every authenticated request calls this; a write per request made hot
    // keys contend on one document. Minute resolution is all "last used"
    // needs.
    const now = Date.now();
    if (key && (key.lastUsedAt ?? 0) < now - TOUCH_DEBOUNCE_MS) {
      await ctx.db.patch(key._id, { lastUsedAt: now });
    }
  },
});

export const revoke = internalMutation({
  args: { userId: v.string(), prefix: v.string() },
  handler: async (ctx, { userId, prefix }) => {
    const key = await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", prefix))
      .first();
    if (!key || key.userId !== userId) return null;
    await ctx.db.patch(key._id, { revokedAt: Date.now() });
    return { revoked: true };
  },
});

/**
 * Replace a key's secret: the new row is built from the old row as it is
 * now and the old key is revoked in the same transaction. Rotation used to be
 * read → create → revoke across three calls, so spend recorded in between was
 * dropped from the new key's budget and two concurrent rotations minted two
 * live keys.
 */
export const rotate = internalMutation({
  args: {
    userId: v.string(),
    oldPrefix: v.string(),
    newPrefix: v.string(),
    newKeyHash: v.string(),
  },
  handler: async (ctx, args) => {
    const old = await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", args.oldPrefix))
      .first();
    if (!old || old.userId !== args.userId || old.revokedAt) {
      return { ok: false as const, reason: "not_found" as const };
    }
    if (old.oauthClientId) return { ok: false as const, reason: "connector_grant" as const };
    const clash = await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", args.newPrefix))
      .first();
    if (clash) throw new Error("Key prefix collision — retry");

    const now = Date.now();
    await ctx.db.insert("apiKeys", {
      userId: old.userId,
      keyHash: args.newKeyHash,
      prefix: args.newPrefix,
      name: old.name,
      scopes: old.scopes,
      environment: old.environment,
      expiresAt: old.expiresAt ?? null,
      createdAt: now,
      // Same agent, new secret: keep its limit and what it has spent.
      budgetCredits: old.budgetCredits ?? null,
      creditsSpent: old.creditsSpent ?? 0,
      buildCount: old.buildCount ?? 0,
      lastUsedAt: null,
      revokedAt: null,
    });
    await ctx.db.patch(old._id, { revokedAt: now });
    return { ok: true as const };
  },
});

/** Owner sets, changes, or clears (null) a live key's spending limit. */
export const setBudget = internalMutation({
  args: { userId: v.string(), prefix: v.string(), budgetCredits: budgetValidator },
  handler: async (ctx, { userId, prefix, budgetCredits }) => {
    assertValidBudget(budgetCredits);
    const key = await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", prefix))
      .first();
    if (!key || key.userId !== userId || key.revokedAt) return null;
    await ctx.db.patch(key._id, { budgetCredits });
    return { budgetCredits, creditsSpent: key.creditsSpent ?? 0 };
  },
});

/** Count a build accepted on this key (spend is attributed by debitCredits). */
export const recordBuild = internalMutation({
  args: { prefix: v.string() },
  handler: async (ctx, { prefix }) => {
    const key = await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", prefix))
      .first();
    if (!key) return null;
    const buildCount = (key.buildCount ?? 0) + 1;
    await ctx.db.patch(key._id, { buildCount, lastBuildAt: Date.now() });
    return { buildCount };
  },
});
