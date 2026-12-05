/**
 * Admin cost-control levers — active-project caps, per-plan model
 * allowlist, per-model circuit breakers. Per-plan build cooldowns were
 * removed with the turn pools (audit §4): the concurrent-build cap and the
 * credit balance bound usage on every plan. The singleton
 * `platformLevers` row holds the global config; `planModelAccess` stores
 * per-plan allowlist rows.
 *
 * Callers of `checkBuildAllowed` are expected to consult the enforcement
 * helper (`resolveEnforcement`) before spending credits. This module
 * exposes read/write to operators and a pure helper for runtime checks.
 */
import { mutation, query, internalQuery, internalMutation } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireAdminActor, requireFounderActor } from "./auth";
import { writeAudit } from "./audit";

// ─── Default lever values ────────────────────────────────────────────
// Used when the platformLevers row has not been written yet.
export const DEFAULT_LEVERS = {
  activeProjectCapByPlan: {
    free: 1,
    starter: -1,
    builder: 25,
    pro: -1,
    teams: -1,
    enterprise: -1,
  } as Record<string, number>,
  perModelDailyCapByPlan: {} as Record<string, Record<string, number>>,
  circuitBreakerByModel: {} as Record<
    string,
    { state: "open" | "half" | "closed"; since: number; reason?: string }
  >,
  defaultModelAccessAllowed: true,
  abuseRules: {
    marginBleed: true,
    cooldownBust: true,
    rapidCreate: true,
  } as Record<string, boolean>,
};

// ─── Get the levers singleton ────────────────────────────────────────
export const getGlobal = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const row = await ctx.db
      .query("platformLevers")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    return mergeWithDefaults(row);
  },
});

// ─── Update the levers singleton (patch semantics) ───────────────────
export const updateGlobal = mutation({
  args: {
    callerExternalId: v.string(),
    patch: v.any(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");

    const patch = sanitizeLeversPatch(args.patch);
    const existing = await ctx.db
      .query("platformLevers")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();

    const before = existing ? mergeWithDefaults(existing) : mergeWithDefaults(null);
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        ...patch,
        updatedAt: now,
        updatedBy: actor,
      });
    } else {
      await ctx.db.insert("platformLevers", {
        key: "main",
        ...patch,
        updatedAt: now,
        updatedBy: actor,
      });
    }

    await writeAudit(ctx, {
      actor,
      action: "levers.global.update",
      targetType: "config",
      targetId: "platformLevers",
      before,
      after: patch,
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── One-shot: realign per-plan caps to code defaults ─────────────────
// A stored platformLevers row overrides DEFAULT_LEVERS (mergeWithDefaults
// lets the row win), so changing the code defaults — e.g. unlimited
// Starter apps, aligning Pro to the advertised "no hard cap" — won't take
// effect in prod until the row is rewritten. Internal (admin-key) only:
//   npx convex run admin/levers:realignPlanCaps '{}'
export const realignPlanCaps = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("platformLevers")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    const patch = {
      activeProjectCapByPlan: DEFAULT_LEVERS.activeProjectCapByPlan,
      updatedAt: Date.now(),
      updatedBy: "system:realignPlanCaps",
    };
    if (row) await ctx.db.patch(row._id, patch);
    else await ctx.db.insert("platformLevers", { key: "main", ...patch });
    return { ok: true, activeProjectCapByPlan: DEFAULT_LEVERS.activeProjectCapByPlan };
  },
});

// ─── List plan-model access rows ─────────────────────────────────────
export const listModelAccess = query({
  args: {
    callerExternalId: v.string(),
    planId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    if (args.planId) {
      return await ctx.db
        .query("planModelAccess")
        .withIndex("by_plan", (q) => q.eq("planId", args.planId!))
        .collect();
    }
    return await ctx.db.query("planModelAccess").collect();
  },
});

// ─── Upsert a (plan, model) allow/deny row ───────────────────────────
export const updateModelAccess = mutation({
  args: {
    callerExternalId: v.string(),
    planId: v.string(),
    modelId: v.string(),
    allowed: v.boolean(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    const existing = await ctx.db
      .query("planModelAccess")
      .withIndex("by_plan_model", (q) =>
        q.eq("planId", args.planId).eq("modelId", args.modelId),
      )
      .unique();
    const now = Date.now();
    const before = existing ? { allowed: existing.allowed, reason: existing.reason ?? null } : null;
    if (existing) {
      await ctx.db.patch(existing._id, {
        allowed: args.allowed,
        reason: args.reason,
        updatedAt: now,
        updatedBy: actor,
      });
    } else {
      await ctx.db.insert("planModelAccess", {
        planId: args.planId,
        modelId: args.modelId,
        allowed: args.allowed,
        reason: args.reason,
        updatedAt: now,
        updatedBy: actor,
      });
    }
    await writeAudit(ctx, {
      actor,
      action: "levers.modelAccess.update",
      targetType: "config",
      targetId: `${args.planId}:${args.modelId}`,
      before,
      after: { allowed: args.allowed, reason: args.reason },
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Circuit breaker control ─────────────────────────────────────────
// Emergency switch. "open" = block all; "half" = probe; "closed" = normal.
export const setCircuitBreaker = mutation({
  args: {
    callerExternalId: v.string(),
    modelId: v.string(),
    state: v.string(), // "open" | "half" | "closed"
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    if (!["open", "half", "closed"].includes(args.state)) {
      throw new Error("admin: state must be open|half|closed");
    }

    const existing = await ctx.db
      .query("platformLevers")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();

    const current = existing?.circuitBreakerByModel ?? {};
    const before = current[args.modelId] ?? null;
    const after = {
      state: args.state,
      since: Date.now(),
      reason: args.reason,
    };

    const nextMap = { ...current, [args.modelId]: after };
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        circuitBreakerByModel: nextMap,
        updatedAt: now,
        updatedBy: actor,
      });
    } else {
      await ctx.db.insert("platformLevers", {
        key: "main",
        circuitBreakerByModel: nextMap,
        updatedAt: now,
        updatedBy: actor,
      });
    }

    await writeAudit(ctx, {
      actor,
      action: "levers.circuitBreaker.set",
      targetType: "model",
      targetId: args.modelId,
      before,
      after,
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Destructive: reset all levers to defaults (founder-only) ────────
export const resetToDefaults = mutation({
  args: {
    callerExternalId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");

    const existing = await ctx.db
      .query("platformLevers")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    const before = existing ? mergeWithDefaults(existing) : null;
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        ...DEFAULT_LEVERS,
        updatedAt: now,
        updatedBy: actor,
      });
    } else {
      await ctx.db.insert("platformLevers", {
        key: "main",
        ...DEFAULT_LEVERS,
        updatedAt: now,
        updatedBy: actor,
      });
    }
    await writeAudit(ctx, {
      actor,
      action: "levers.reset",
      targetType: "config",
      targetId: "platformLevers",
      before,
      after: DEFAULT_LEVERS,
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Shared resolver used by the public query + internal composers ──
// Pure function of ctx + inputs; returns the same envelope the caller
// will surface to the user. Keep the logic here so the internal query
// and the public `checkBuildGate` query stay in lock-step.
type Verdict =
  | { allowed: true }
  | { allowed: false; code: string; reason: string; retryAfterMs?: number };

export async function doResolveEnforcement(
  ctx: any,
  args: {
    userId: string;
    planId: string;
    modelId: string;
    usageKind?: "build" | "inference";
    prospectiveProject?: boolean;
  },
): Promise<Verdict> {
  const leversRow = await ctx.db
    .query("platformLevers")
    .withIndex("by_key", (q: any) => q.eq("key", "main"))
    .unique();
  const levers = mergeWithDefaults(leversRow);
  const rateState = await ctx.db
    .query("userRateState")
    .withIndex("by_userId", (q: any) => q.eq("userId", args.userId))
    .unique();
  const accessRow = await ctx.db
    .query("planModelAccess")
    .withIndex("by_plan_model", (q: any) =>
      q.eq("planId", args.planId).eq("modelId", args.modelId),
    )
    .unique();

  const now = Date.now();
  const breaker = levers.circuitBreakerByModel[args.modelId];
  if (breaker?.state === "open") {
    return { allowed: false, code: "circuit-open", reason: breaker.reason ?? "model paused" };
  }
  if (rateState?.bannedAt) {
    return { allowed: false, code: "banned", reason: rateState.banReason ?? "banned" };
  }
  if (rateState?.suspendedUntil && rateState.suspendedUntil > now) {
    return {
      allowed: false,
      code: "suspended",
      reason: rateState.suspendReason ?? "account suspended",
      retryAfterMs: rateState.suspendedUntil - now,
    };
  }
  const allowedByAccess = accessRow
    ? accessRow.allowed
    : (levers.defaultModelAccessAllowed ?? true);
  if (!allowedByAccess) {
    return {
      allowed: false,
      code: "model-blocked",
      reason: accessRow?.reason ?? "model not available on this plan",
    };
  }

  const cap = levers.activeProjectCapByPlan[args.planId];
  if (args.usageKind !== "inference" && typeof cap === "number" && cap >= 0) {
    const count = rateState?.activeProjectCount ?? 0;
    // Runtime checks run after project creation, while API preflights run
    // before it. Include the pending project only for the latter so a request
    // cannot receive 202 and then fail asynchronously at the same gate.
    const projectedCount = count + (args.prospectiveProject ? 1 : 0);
    if (projectedCount > cap) {
      return {
        allowed: false,
        code: "project-cap",
        reason: `active-project cap reached (${cap})`,
      };
    }
  }

  // Per-model daily cap — count usageLog rows for this (userId, modelId)
  // inside the trailing 24h window. Only applied when the plan has an
  // explicit cap entry for this model.
  const perPlanCaps = levers.perModelDailyCapByPlan[args.planId] as
    | Record<string, number>
    | undefined;
  const dailyCap = perPlanCaps?.[args.modelId];
  if (typeof dailyCap === "number" && dailyCap >= 0) {
    const since = now - 24 * 60 * 60 * 1000;
    const recent: any[] = await ctx.db
      .query("usageLog")
      .withIndex("by_userId", (q: any) => q.eq("userId", args.userId))
      .order("desc")
      .take(500);
    const used = recent.filter(
      (r) => r.model === args.modelId && r.timestamp >= since,
    ).length;
    if (used >= dailyCap) {
      return {
        allowed: false,
        code: "model-daily-cap",
        reason: `daily cap of ${dailyCap} reached for ${args.modelId}`,
      };
    }
  }

  return { allowed: true };
}

// ─── Internal enforcement resolver (for server-side composition) ────
export const resolveEnforcement = internalQuery({
  args: { userId: v.string(), planId: v.string(), modelId: v.string() },
  handler: async (ctx, args): Promise<Verdict> => {
    return await doResolveEnforcement(ctx, args);
  },
});

// A public `checkBuildGate` used to sit here — byte-identical to
// `resolveEnforcement` above but exported as a `query`. It took `userId` as an
// argument and returned the verdict for that user without checking who was
// asking, so an unauthenticated caller could probe any account and read back
// `banReason` / `suspendReason` — free text an operator wrote about a person.
//
// It had no production callers; only tests. Removed rather than gated: the
// internal `resolveEnforcement` covers server-side use and
// `doResolveEnforcement` covers composition inside `credits.reserveBuild`, so a
// public wrapper adds reach without adding capability.
//
// If a user-facing "why can't I build?" surface is ever wanted, derive the
// caller from the token — never accept the subject as an argument.

// ─── Record a build attempt: stamp lastBuildAt ───────────────────────
// Called at admission (credits.reserveBuild). The stamp feeds the ops and
// abuse surfaces; it no longer blocks the next build.
export async function doRecordBuildAttempt(
  ctx: any,
  args: { userId: string; planId: string },
): Promise<{ ok: true }> {
  const now = Date.now();

  const existing = await ctx.db
    .query("userRateState")
    .withIndex("by_userId", (q: any) => q.eq("userId", args.userId))
    .unique();

  const patch = { lastBuildAt: now, updatedAt: now };

  if (existing) {
    await ctx.db.patch(existing._id, patch);
  } else {
    await ctx.db.insert("userRateState", {
      userId: args.userId,
      activeProjectCount: 0,
      ...patch,
    });
  }
  return { ok: true };
}

export const recordBuildAttempt = internalMutation({
  args: {
    userId: v.string(),
    planId: v.string(),
  },
  handler: async (ctx, args) => doRecordBuildAttempt(ctx, args),
});

/** The plan's active-project cap (negative = unlimited). */
export async function doActiveProjectCap(ctx: any, planId: string): Promise<number | undefined> {
  const leversRow = await ctx.db
    .query("platformLevers")
    .withIndex("by_key", (q: any) => q.eq("key", "main"))
    .unique();
  return mergeWithDefaults(leversRow).activeProjectCapByPlan[planId];
}

// ─── Maintain activeProjectCount on project create/archive ──────────
// The two mutations are idempotent-ish — `bump` always adjusts by ±1
// and clamps at zero. Caller decides when to invoke.
export async function doBumpActiveProjectCount(
  ctx: any,
  args: { userId: string; delta: number },
): Promise<{ ok: true; active: number }> {
  if (![1, -1].includes(args.delta)) {
    throw new Error("levers: delta must be +1 or -1");
  }
  const existing = await ctx.db
    .query("userRateState")
    .withIndex("by_userId", (q: any) => q.eq("userId", args.userId))
    .unique();
  const now = Date.now();
  const current = existing?.activeProjectCount ?? 0;
  const next = Math.max(0, current + args.delta);
  if (existing) {
    await ctx.db.patch(existing._id, { activeProjectCount: next, updatedAt: now });
  } else {
    await ctx.db.insert("userRateState", {
      userId: args.userId,
      activeProjectCount: next,
      updatedAt: now,
    });
  }
  return { ok: true, active: next };
}

export async function doSetActiveProjectCount(
  ctx: any,
  args: { userId: string; active: number },
): Promise<{ ok: true; active: number }> {
  if (!Number.isInteger(args.active) || args.active < 0) {
    throw new Error("levers: active project count must be a non-negative integer");
  }
  const existing = await ctx.db
    .query("userRateState")
    .withIndex("by_userId", (q: any) => q.eq("userId", args.userId))
    .unique();
  const updatedAt = Date.now();
  if (existing) {
    await ctx.db.patch(existing._id, { activeProjectCount: args.active, updatedAt });
  } else {
    await ctx.db.insert("userRateState", {
      userId: args.userId,
      activeProjectCount: args.active,
      updatedAt,
    });
  }
  return { ok: true, active: args.active };
}

export const bumpActiveProjectCount = internalMutation({
  args: { userId: v.string(), delta: v.number() },
  handler: async (ctx, args) => {
    const { active } = await doBumpActiveProjectCount(ctx, args);
    return { ok: true, activeProjectCount: active };
  },
});

// ─── Helpers ─────────────────────────────────────────────────────────
function mergeWithDefaults(row: {
  activeProjectCapByPlan?: unknown;
  perModelDailyCapByPlan?: unknown;
  circuitBreakerByModel?: unknown;
  defaultModelAccessAllowed?: boolean;
  abuseRules?: unknown;
  updatedAt?: number;
  updatedBy?: string;
} | null): typeof DEFAULT_LEVERS & { updatedAt: number | null; updatedBy: string | null } {
  return {
    activeProjectCapByPlan: {
      ...DEFAULT_LEVERS.activeProjectCapByPlan,
      ...((row?.activeProjectCapByPlan as Record<string, number> | undefined) ?? {}),
    },
    perModelDailyCapByPlan: {
      ...DEFAULT_LEVERS.perModelDailyCapByPlan,
      ...((row?.perModelDailyCapByPlan as Record<string, Record<string, number>> | undefined) ?? {}),
    },
    circuitBreakerByModel: {
      ...DEFAULT_LEVERS.circuitBreakerByModel,
      ...((row?.circuitBreakerByModel as typeof DEFAULT_LEVERS.circuitBreakerByModel | undefined) ?? {}),
    },
    defaultModelAccessAllowed:
      row?.defaultModelAccessAllowed ?? DEFAULT_LEVERS.defaultModelAccessAllowed,
    abuseRules: {
      ...DEFAULT_LEVERS.abuseRules,
      ...((row?.abuseRules as Record<string, boolean> | undefined) ?? {}),
    },
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy ?? null,
  };
}

// Only allow operators to patch the documented knobs. Strip anything else
// the UI might accidentally send so we never write arbitrary fields.
function sanitizeLeversPatch(input: unknown): Record<string, unknown> {
  const raw = (input ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const keys = [
    "activeProjectCapByPlan",
    "perModelDailyCapByPlan",
    "circuitBreakerByModel",
    "defaultModelAccessAllowed",
    "abuseRules",
  ];
  for (const k of keys) {
    if (k in raw) out[k] = raw[k];
  }
  // Bounds checks on the knobs we care about.
  const caps = out.activeProjectCapByPlan as Record<string, number> | undefined;
  if (caps) {
    for (const v of Object.values(caps)) {
      if (typeof v !== "number" || v < -1 || v > 10_000) {
        throw new Error("admin: project cap must be -1..10000");
      }
    }
  }
  return out;
}
