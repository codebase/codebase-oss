/**
 * Convex Anonymous Turns — Free-build tracking for unauthenticated users.
 *
 * Replaces: PG anonymous_turns table + services/freeTurnService.js.
 * Convex ACID mutation = atomic debit without PG row-level locks.
 *
 * ─── Free-first-build semantics ─────────────────────────────────────
 * Each anon identifier gets ONE complete build end-to-end before sign-in
 * is required: "have you finished your first build yet?" The old per-turn
 * anonymous quota (10 turns) was a second currency and is gone (audit §4);
 * `turnsUsed` remains on the row only because existing rows carry it.
 *
 *   canStartBuild   — called once at build-start; returns allowed+reason
 *   markBuildCompleted — called on the `done` event of a successful build
 *   markBuildFailed    — increments failedBuildAttempts (cap 3); a failed
 *                        build does NOT consume the free slot.
 *
 * ─── Internal-only (launch T0.2) ──────────────────────────────────────
 * Every function here is internalMutation/internalQuery. They were public,
 * and the identifier is a caller-supplied argument, so anyone with the
 * Convex URL could reset their own free-build gate (`resetTurnCounters`) or
 * lock a victim out (`markBuildFailed` x3). Only the backend, which derives
 * the identifier from the verified connection, may call them.
 */
import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";

const MAX_FAILED_ATTEMPTS = 3;

// How long a buildInProgressAt marker blocks new build-starts before it's
// considered orphaned. Chosen to comfortably cover the longest legitimate
// scaffold+build roundtrip (a few minutes) while still letting a genuinely
// crashed build's marker clear on its own. Markers older than this are
// treated as stale and overwritten.
const BUILD_IN_FLIGHT_TTL_MS = 10 * 60 * 1000; // 10 minutes

// ─── Build-level gate: can this anon start a build right now? ──────
// `ipDayIdentifier` + `ipDayLimit` bound how many NEW anonymous identities one
// network may spend a free build on per UTC day. The per-identity key is a
// server-signed cookie, but a cookie can be thrown away; without this cap a
// script that discards it before each build still got unlimited builds. The
// counter row reuses this table (turnsUsed = identities admitted that day).
// Retries by an identity that already has a row never count again.
export const canStartBuild = internalMutation({
  args: {
    identifier: v.string(),
    ipDayIdentifier: v.optional(v.string()),
    ipDayLimit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("anonymousTurns")
      .withIndex("by_identifier", (q) => q.eq("identifier", args.identifier))
      .unique();

    const now = Date.now();

    if (!existing) {
      if (args.ipDayIdentifier) {
        const ipDayIdentifier = args.ipDayIdentifier;
        const limit = Math.max(0, Math.floor(args.ipDayLimit ?? 2));
        const ipDay = await ctx.db
          .query("anonymousTurns")
          .withIndex("by_identifier", (q) => q.eq("identifier", ipDayIdentifier))
          .unique();
        const admitted = ipDay?.turnsUsed ?? 0;
        if (admitted >= limit) {
          return { allowed: false, reason: "ip-daily-cap" as const };
        }
        if (ipDay) {
          await ctx.db.patch(ipDay._id, { turnsUsed: admitted + 1, lastUsed: now });
        } else {
          await ctx.db.insert("anonymousTurns", {
            identifier: ipDayIdentifier,
            turnsUsed: 1,
            firstUsed: now,
            lastUsed: now,
          });
        }
      }
      // First visit — create the row with the in-flight marker set so a
      // racing second request on the same identifier sees it and bounces.
      await ctx.db.insert("anonymousTurns", {
        identifier: args.identifier,
        turnsUsed: 0,
        firstUsed: now,
        lastUsed: now,
        buildInProgressAt: now,
      });
      return { allowed: true, reason: "first-build" as const };
    }

    // Already completed their free build — gate.
    if (existing.firstBuildCompletedAt) {
      return {
        allowed: false,
        reason: "first-build-consumed" as const,
      };
    }

    // Had too many failed attempts — gate.
    if ((existing.failedBuildAttempts ?? 0) >= MAX_FAILED_ATTEMPTS) {
      return {
        allowed: false,
        reason: "too-many-failures" as const,
      };
    }

    // Concurrent-tab gate. Convex mutations are serializable, so if two
    // build-start requests arrive at once only one commits its patch
    // first; the second sees the marker and refuses. Old markers past
    // the TTL are treated as orphaned (a crashed/killed build that never
    // called markBuildFailed) and overwritten.
    const inFlight = existing.buildInProgressAt;
    if (inFlight && now - inFlight < BUILD_IN_FLIGHT_TTL_MS) {
      return {
        allowed: false,
        reason: "build-already-in-progress" as const,
      };
    }

    await ctx.db.patch(existing._id, {
      lastUsed: now,
      buildInProgressAt: now,
    });
    return { allowed: true, reason: "first-build" as const };
  },
});

// ─── Reset counters for an anon row (operator/test use) ─────────
// Clears failedBuildAttempts so an identifier locked out by failures can try
// its free build again. Does NOT clear firstBuildCompletedAt — legitimately
// completed builds remain so.
export const resetTurnCounters = internalMutation({
  args: { identifier: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("anonymousTurns")
      .withIndex("by_identifier", (q) => q.eq("identifier", args.identifier))
      .unique();
    if (!existing) return { ok: false };
    await ctx.db.patch(existing._id, {
      turnsUsed: 0,
      failedBuildAttempts: 0,
      lastUsed: Date.now(),
    });
    return { ok: true };
  },
});

// ─── Mark the first build complete (called on `done`) ─────────────
export const markBuildCompleted = internalMutation({
  args: { identifier: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("anonymousTurns")
      .withIndex("by_identifier", (q) => q.eq("identifier", args.identifier))
      .unique();
    if (!existing) return { ok: false };
    if (existing.firstBuildCompletedAt) return { ok: true, alreadySet: true };
    await ctx.db.patch(existing._id, {
      firstBuildCompletedAt: Date.now(),
      lastUsed: Date.now(),
      // Clear the in-flight marker so the no-concurrent-build gate unlocks.
      // (Not strictly required — firstBuildCompletedAt now blocks further
      // starts — but keeps the row tidy for inspection/tests.)
      buildInProgressAt: undefined,
    });
    return { ok: true };
  },
});

// ─── Mark a failed attempt — failures don't consume the free slot ─
export const markBuildFailed = internalMutation({
  args: { identifier: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("anonymousTurns")
      .withIndex("by_identifier", (q) => q.eq("identifier", args.identifier))
      .unique();
    if (!existing) return { ok: false };
    await ctx.db.patch(existing._id, {
      failedBuildAttempts: (existing.failedBuildAttempts ?? 0) + 1,
      lastUsed: Date.now(),
      // Release the in-flight marker so the user can retry immediately
      // rather than waiting out the 10-minute TTL.
      buildInProgressAt: undefined,
    });
    return { ok: true };
  },
});

// ─── Query: summary of an anon's build state (for UI) ─────────────
export const getBuildState = internalQuery({
  args: { identifier: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("anonymousTurns")
      .withIndex("by_identifier", (q) => q.eq("identifier", args.identifier))
      .unique();
    if (!existing) {
      return {
        firstBuildCompleted: false,
        firstBuildCompletedAt: null,
        failedBuildAttempts: 0,
      };
    }
    return {
      firstBuildCompleted: !!existing.firstBuildCompletedAt,
      firstBuildCompletedAt: existing.firstBuildCompletedAt ?? null,
      failedBuildAttempts: existing.failedBuildAttempts ?? 0,
    };
  },
});
