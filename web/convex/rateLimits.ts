/**
 * Q-50 — Convex-native token-bucket rate limiter.
 *
 * Adapted from the in-memory bucket in
 * `web/backend/middleware/rateLimit.js` but persisted to Convex so the
 * limit survives backend process restarts and works across horizontal
 * backend replicas. One row per (userId, scope) tuple.
 *
 * Call `check` from the backend *before* invoking a sensitive mutation.
 * Returns `{ allowed, remaining }`. When `allowed === false`, write a
 * 429 response rather than proceeding.
 */
import { query, internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { requireSelf } from "./authHelpers";

// Pure helper exported for unit tests (no Convex ctx required).
export function refill(
  currentTokens: number,
  capacity: number,
  refillPerWindow: number,
  windowMs: number,
  lastUpdated: number,
  now: number
): number {
  if (windowMs <= 0 || refillPerWindow <= 0) return currentTokens;
  const elapsed = Math.max(0, now - lastUpdated);
  const refilled = (elapsed / windowMs) * refillPerWindow;
  return Math.min(capacity, currentTokens + refilled);
}

export const check = internalMutation({
  args: {
    userId: v.string(),
    scope: v.string(),
    capacity: v.number(), // max tokens
    refillPerWindow: v.number(), // tokens added per window
    windowMs: v.number(), // refill window in ms
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    const existing = await ctx.db
      .query("rateLimits")
      .withIndex("by_user_scope", (q) =>
        q.eq("userId", args.userId).eq("scope", args.scope)
      )
      .unique();

    if (!existing) {
      // First hit — consume 1 token from a full bucket.
      await ctx.db.insert("rateLimits", {
        userId: args.userId,
        scope: args.scope,
        tokens: args.capacity - 1,
        updatedAt: now,
      });
      return { allowed: true, remaining: args.capacity - 1 };
    }

    const available = refill(
      existing.tokens,
      args.capacity,
      args.refillPerWindow,
      args.windowMs,
      existing.updatedAt,
      now
    );

    if (available < 1) {
      // Bucket empty — record an audit row so we can alarm on abuse.
      await ctx.db.patch(existing._id, { tokens: available, updatedAt: now });
      await ctx.db.insert("rateLimitAudits", {
        userId: args.userId,
        scope: args.scope,
        deniedAt: now,
        remaining: available,
      });
      // How long until 1 token is available again?
      const deficit = 1 - available;
      const retryAfterMs =
        args.refillPerWindow > 0
          ? Math.ceil((deficit / args.refillPerWindow) * args.windowMs)
          : args.windowMs;
      return { allowed: false, remaining: Math.max(0, available), retryAfterMs };
    }

    const nextTokens = available - 1;
    await ctx.db.patch(existing._id, {
      tokens: nextTokens,
      updatedAt: now,
    });
    return { allowed: true, remaining: nextTokens };
  },
});

export const getBucket = internalQuery({
  args: { userId: v.string(), scope: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("rateLimits")
      .withIndex("by_user_scope", (q) =>
        q.eq("userId", args.userId).eq("scope", args.scope)
      )
      .unique();
  },
});

function normalizeBucketUserId(userId: string): string {
  const trimmed = userId.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("u:") || trimmed.startsWith("ip:")) return trimmed;
  return `u:${trimmed}`;
}

// Denial audits are for spotting spikes; older than this they are noise.
const AUDIT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const pruneAudits = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db
      .query("rateLimitAudits")
      .withIndex("by_deniedAt", (q) => q.lt("deniedAt", Date.now() - AUDIT_RETENTION_MS))
      .take(2000);
    for (const row of old) await ctx.db.delete(row._id);
    return { deleted: old.length };
  },
});

export const usageSummary = query({
  args: {
    userId: v.string(),
    windowMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // Browser-reachable: usage + denial history is owner-only. The argument
    // survives as the bucket key, but may only name the caller.
    await requireSelf(ctx, args.userId);
    const bucketUserId = normalizeBucketUserId(args.userId);
    const windowMs = Math.max(args.windowMs ?? 24 * 60 * 60 * 1000, 60_000);
    const since = Date.now() - windowMs;

    // Index ranges on this account only — these used to read every bucket
    // and every denial ever recorded on each call.
    const bucketRows = await ctx.db
      .query("rateLimits")
      .withIndex("by_user_scope", (q) => q.eq("userId", bucketUserId))
      .take(500);
    const auditRows = await ctx.db
      .query("rateLimitAudits")
      .withIndex("by_user_deniedAt", (q) => q.eq("userId", bucketUserId).gte("deniedAt", since))
      .take(5000);

    const bucketsByScope = new Map(
      bucketRows.map((row) => [row.scope, row] as const)
    );
    const auditsByScope = new Map<
      string,
      { deniedCount: number; lastDeniedAt: number | null }
    >();

    for (const audit of auditRows) {
      const current = auditsByScope.get(audit.scope) ?? {
        deniedCount: 0,
        lastDeniedAt: null,
      };
      current.deniedCount += 1;
      current.lastDeniedAt = Math.max(current.lastDeniedAt ?? 0, audit.deniedAt);
      auditsByScope.set(audit.scope, current);
    }

    const scopes = Array.from(
      new Set([
        ...bucketRows.map((row) => row.scope),
        ...auditRows.map((row) => row.scope),
      ]),
    )
      .sort((left, right) => left.localeCompare(right))
      .map((scope) => {
        const bucket = bucketsByScope.get(scope) ?? null;
        const audit = auditsByScope.get(scope) ?? {
          deniedCount: 0,
          lastDeniedAt: null,
        };
        return {
          scope,
          availableTokens: bucket?.tokens ?? 0,
          updatedAt: bucket?.updatedAt ?? null,
          deniedCount: audit.deniedCount,
          lastDeniedAt: audit.lastDeniedAt,
        };
      });

    return {
      bucketUserId,
      windowMs,
      scopes,
      summary: {
        trackedScopes: scopes.length,
        scopesWithDenials: scopes.filter((scope) => scope.deniedCount > 0).length,
        deniedCount: auditRows.length,
      },
    };
  },
});
