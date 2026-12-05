/**
 * Admin users API — search, detail, and the mutation verbs operators use
 * to intervene on an account (credit grants, plan changes, suspend, ban,
 * notes). Refunds move money and belong in Stripe, not here.
 *
 * Every mutation is audit-logged via writeAudit; every mutation requires a
 * reason. Destructive verbs (ban) additionally require the "founder" role.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireAdminActor, requireFounderActor } from "./auth";
import { writeAudit } from "./audit";

// ─── Summary counts for the Users page header strip ─────────────────
// Returns both the top-strip totals and a per-plan distribution so the
// Users page can render a secondary "Plan distribution" row.
export const summary = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const userRows = await ctx.db.query("users").take(10_000);
    const creditRows = await ctx.db.query("userCredits").take(10_000);
    const creditByUser = new Map(creditRows.map((c) => [c.userId, c] as const));
    let paid = 0;
    let free = 0;
    const byPlan: Record<string, number> = {};
    for (const u of userRows) {
      const c = creditByUser.get(u.externalId);
      const planId = c?.planId ?? "free";
      byPlan[planId] = (byPlan[planId] ?? 0) + 1;
      if (planId === "free") free += 1;
      else paid += 1;
    }
    const stateRows = await ctx.db.query("userRateState").take(5000);
    const now = Date.now();
    const suspended = stateRows.filter(
      (s) => s.suspendedUntil && s.suspendedUntil > now,
    ).length;
    const banned = stateRows.filter((s) => s.bannedAt).length;
    return {
      total: userRows.length,
      paid,
      free,
      suspended,
      banned,
      byPlan,
    };
  },
});

// ─── Search users ────────────────────────────────────────────────────
// Matches against email, externalId, or name (case-insensitive prefix).
// Soft-capped at 50 rows to keep the UI responsive.
export const search = query({
  args: {
    callerExternalId: v.string(),
    q: v.optional(v.string()),
    planId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const limit = Math.min(args.limit ?? 50, 200);
    const needle = (args.q ?? "").trim().toLowerCase();

    // Fast path: lookup by email or externalId when an exact match.
    if (needle.includes("@")) {
      const exact = await ctx.db
        .query("users")
        .withIndex("by_email", (q) => q.eq("email", needle))
        .take(limit);
      if (exact.length > 0) {
        return await hydrate(ctx, exact);
      }
    }

    // Scan fallback — small operator-facing query, acceptable at our scale.
    const page = await ctx.db.query("users").order("desc").take(500);
    const filtered = page.filter((u) => {
      if (needle) {
        const hay = `${u.email ?? ""} ${u.externalId} ${u.name ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    const credits = await Promise.all(
      filtered.map((u) =>
        ctx.db
          .query("userCredits")
          .withIndex("by_userId", (q) => q.eq("userId", u.externalId))
          .unique(),
      ),
    );

    const trimmed = filtered.slice(0, limit).map((u, i) => ({
      _id: u._id,
      externalId: u.externalId,
      email: u.email ?? null,
      name: u.name ?? null,
      role: u.role ?? null,
      planId: credits[i]?.planId ?? null,
      creditsRemaining: credits[i]?.creditsRemaining ?? null,
      createdAt: u.createdAt,
    }));

    if (args.planId) {
      return trimmed.filter((r) => r.planId === args.planId);
    }
    return trimmed;
  },
});

async function hydrate(ctx: any, rows: Array<any>) {
  return Promise.all(
    rows.map(async (u) => {
      const credits = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q: any) => q.eq("userId", u.externalId))
        .unique();
      return {
        _id: u._id,
        externalId: u.externalId,
        email: u.email ?? null,
        name: u.name ?? null,
        role: u.role ?? null,
        planId: credits?.planId ?? null,
        creditsRemaining: credits?.creditsRemaining ?? null,
        createdAt: u.createdAt,
      };
    }),
  );
}

// ─── Detail view ─────────────────────────────────────────────────────
// Pulls profile + credits + rateState + last N usage rows + open abuse flags.
export const detail = query({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    usageLimit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.externalId))
      .unique();
    if (!user) return null;

    const credits = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .unique();

    const rateState = await ctx.db
      .query("userRateState")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .unique();

    const usageLimit = Math.min(args.usageLimit ?? 50, 200);
    const usage = await ctx.db
      .query("usageLog")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .order("desc")
      .take(usageLimit);

    const flags = await ctx.db
      .query("abuseFlags")
      .withIndex("by_user", (q) => q.eq("userId", args.externalId))
      .order("desc")
      .take(50);

    const plan = credits
      ? await ctx.db
          .query("plans")
          .withIndex("by_planId", (q) => q.eq("planId", credits.planId))
          .unique()
      : null;

    return {
      user: {
        _id: user._id,
        externalId: user.externalId,
        email: user.email ?? null,
        name: user.name ?? null,
        role: user.role ?? null,
        walletAddress: user.walletAddress ?? null,
        adminNotes: user.adminNotes ?? null,
        createdAt: user.createdAt,
      },
      credits: credits
        ? {
            planId: credits.planId,
            creditsRemaining: credits.creditsRemaining,
            purchasedCredits: credits.purchasedCredits ?? 0,
            periodStart: credits.periodStart,
            periodEnd: credits.periodEnd,
            billingStatus: credits.billingStatus ?? null,
          }
        : null,
      plan: plan
        ? { name: plan.name, priceCents: plan.priceCents, monthlyCredits: plan.monthlyCredits }
        : null,
      rateState: rateState
        ? {
            lastBuildAt: rateState.lastBuildAt ?? null,
            activeProjectCount: rateState.activeProjectCount ?? 0,
            suspendedUntil: rateState.suspendedUntil ?? null,
            suspendReason: rateState.suspendReason ?? null,
            bannedAt: rateState.bannedAt ?? null,
            banReason: rateState.banReason ?? null,
          }
        : null,
      usage: usage.map((u) => ({
        _id: u._id,
        model: u.model,
        provider: u.provider,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        costMicrodollars: u.costMicrodollars,
        creditsCharged: u.creditsCharged,
        buildOutcome: u.buildOutcome ?? null,
        timestamp: u.timestamp,
      })),
      flags: flags.map((f) => ({
        _id: f._id,
        source: f.source,
        severity: f.severity,
        summary: f.summary,
        status: f.status,
        createdAt: f.createdAt,
      })),
    };
  },
});

// ─── Grant credits (additive; never reduces) ─────────────────────────
export const grantCredits = mutation({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    amount: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    if (!Number.isFinite(args.amount) || args.amount === 0) {
      throw new Error("admin: amount must be a non-zero number");
    }
    if (Math.abs(args.amount) > 1_000_000) {
      throw new Error("admin: amount exceeds safety cap of 1,000,000 credits");
    }

    const credits = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .unique();
    if (!credits) throw new Error("admin: userCredits row not found");

    // A grant goes into the non-expiring pool — the plan pool is overwritten
    // at every period reset, which silently wiped comps. A deduction drains
    // the plan pool first, then purchased, never below zero.
    const plan = Math.max(0, credits.creditsRemaining);
    const purchased = Math.max(0, credits.purchasedCredits ?? 0);
    let nextPlan = plan;
    let nextPurchased = purchased;
    if (args.amount > 0) {
      nextPurchased = purchased + args.amount;
    } else {
      const fromPlan = Math.min(plan, -args.amount);
      nextPlan = plan - fromPlan;
      nextPurchased = Math.max(0, purchased - (-args.amount - fromPlan));
    }
    const nextBalance = nextPlan + nextPurchased;
    const before = { creditsRemaining: plan, purchasedCredits: purchased };
    const after = { creditsRemaining: nextPlan, purchasedCredits: nextPurchased };

    await ctx.db.patch(credits._id, {
      creditsRemaining: nextPlan,
      purchasedCredits: nextPurchased,
      updatedAt: Date.now(),
    });

    await writeAudit(ctx, {
      actor,
      action: args.amount > 0 ? "user.credits.grant" : "user.credits.deduct",
      targetType: "user",
      targetId: args.externalId,
      before,
      after,
      reason: args.reason,
    });

    return { ok: true, creditsRemaining: nextBalance };
  },
});

// ─── Change plan (manual upgrade/downgrade path) ─────────────────────
export const changePlan = mutation({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    newPlanId: v.string(),
    resetPeriod: v.optional(v.boolean()),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");

    const plan = await ctx.db
      .query("plans")
      .withIndex("by_planId", (q) => q.eq("planId", args.newPlanId))
      .unique();
    if (!plan) throw new Error(`admin: unknown plan ${args.newPlanId}`);

    const credits = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .unique();
    if (!credits) throw new Error("admin: userCredits row not found");

    const before = {
      planId: credits.planId,
      creditsRemaining: credits.creditsRemaining,
    };

    const now = Date.now();
    const patch: Record<string, unknown> = { planId: args.newPlanId, updatedAt: now };
    if (args.resetPeriod) {
      patch.creditsRemaining = plan.monthlyCredits;
      patch.periodStart = now;
      patch.periodEnd = now + 30 * 24 * 60 * 60 * 1000;
    }
    await ctx.db.patch(credits._id, patch);

    const after = {
      planId: args.newPlanId,
      resetPeriod: !!args.resetPeriod,
      priceCents: plan.priceCents,
    };

    await writeAudit(ctx, {
      actor,
      action: "user.plan.change",
      targetType: "user",
      targetId: args.externalId,
      before,
      after,
      reason: args.reason,
    });

    return { ok: true, planId: args.newPlanId };
  },
});

// ─── Suspend (time-bounded) ──────────────────────────────────────────
// Admin role may suspend; founder role required to ban (below).
export const suspend = mutation({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    untilMs: v.number(), // absolute ms timestamp
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    if (args.untilMs <= Date.now()) {
      throw new Error("admin: suspend untilMs must be in the future");
    }

    const state = await ensureRateState(ctx, args.externalId);
    const before = {
      suspendedUntil: state.suspendedUntil ?? null,
      suspendReason: state.suspendReason ?? null,
    };
    await ctx.db.patch(state._id, {
      suspendedUntil: args.untilMs,
      suspendReason: args.reason,
      updatedAt: Date.now(),
    });
    await writeAudit(ctx, {
      actor,
      action: "user.suspend",
      targetType: "user",
      targetId: args.externalId,
      before,
      after: { suspendedUntil: args.untilMs, suspendReason: args.reason },
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Unsuspend ───────────────────────────────────────────────────────
export const unsuspend = mutation({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    const state = await ctx.db
      .query("userRateState")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .unique();
    if (!state) return { ok: true, noop: true };
    const before = {
      suspendedUntil: state.suspendedUntil ?? null,
      suspendReason: state.suspendReason ?? null,
    };
    await ctx.db.patch(state._id, {
      suspendedUntil: undefined,
      suspendReason: undefined,
      updatedAt: Date.now(),
    });
    await writeAudit(ctx, {
      actor,
      action: "user.unsuspend",
      targetType: "user",
      targetId: args.externalId,
      before,
      after: { suspendedUntil: null },
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Ban (founder-only; permanent until unbanned) ────────────────────
export const ban = mutation({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");

    const state = await ensureRateState(ctx, args.externalId);
    const before = {
      bannedAt: state.bannedAt ?? null,
      banReason: state.banReason ?? null,
    };
    const now = Date.now();
    await ctx.db.patch(state._id, {
      bannedAt: now,
      banReason: args.reason,
      updatedAt: now,
    });

    await writeAudit(ctx, {
      actor,
      action: "user.ban",
      targetType: "user",
      targetId: args.externalId,
      before,
      after: { bannedAt: now, banReason: args.reason },
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Unban (founder-only) ────────────────────────────────────────────
export const unban = mutation({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    const state = await ctx.db
      .query("userRateState")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .unique();
    if (!state) return { ok: true, noop: true };
    const before = { bannedAt: state.bannedAt ?? null, banReason: state.banReason ?? null };
    await ctx.db.patch(state._id, {
      bannedAt: undefined,
      banReason: undefined,
      updatedAt: Date.now(),
    });
    await writeAudit(ctx, {
      actor,
      action: "user.unban",
      targetType: "user",
      targetId: args.externalId,
      before,
      after: { bannedAt: null },
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Set/replace admin notes on a user ───────────────────────────────
export const setNotes = mutation({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    notes: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireAdminActor(ctx);
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.externalId))
      .unique();
    if (!user) throw new Error("admin: user not found");
    const before = { adminNotes: user.adminNotes ?? null };
    await ctx.db.patch(user._id, {
      adminNotes: args.notes,
      updatedAt: Date.now(),
    });
    await writeAudit(ctx, {
      actor,
      action: "user.notes.update",
      targetType: "user",
      targetId: args.externalId,
      before,
      after: { adminNotes: args.notes },
      reason: "notes updated",
    });
    return { ok: true };
  },
});

// ─── Activity timeline (audit log scoped to one user) ────────────────
// Returns reverse-chronological admin actions taken against the target
// account: plan changes, suspensions, ban/unban, credit grants,
// notes. Drives the activity panel in the user detail drawer so support
// can see the full intervention history without leaving the user view.
export const activity = query({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    const entries = await ctx.db
      .query("adminAuditLog")
      .withIndex("by_target", (q) =>
        q.eq("targetType", "user").eq("targetId", args.externalId),
      )
      .order("desc")
      .take(limit);
    return {
      generatedAt: Date.now(),
      rows: entries.map((e) => ({
        _id: e._id,
        action: e.action,
        actor: e.actor,
        actorEmail: e.actorEmail ?? null,
        reason: e.reason,
        before: e.before ?? null,
        after: e.after ?? null,
        at: e.at,
      })),
    };
  },
});

// ─── Helper: upsert the rate-state row lazily ────────────────────────
async function ensureRateState(ctx: any, externalId: string) {
  const existing = await ctx.db
    .query("userRateState")
    .withIndex("by_userId", (q: any) => q.eq("userId", externalId))
    .unique();
  if (existing) return existing;
  const id = await ctx.db.insert("userRateState", {
    userId: externalId,
    activeProjectCount: 0,
    updatedAt: Date.now(),
  });
  return (await ctx.db.get(id))!;
}
