/**
 * admin.levers enforcement — internal resolveEnforcement, recordBuildAttempt
 * cooldown bookkeeping, bumpActiveProjectCount.
 */
import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { seedFounder, testAnon } from "./auth.helpers";

// Identity is carried by the harness now (seedFounder / testAs); this value is
// only the (ignored) legacy callerExternalId arg that validators still require.
const founder = "founder-ext";

describe("admin.levers.resolveEnforcement", () => {
  it("allows a brand-new user on default levers", async () => {
    const t = testAnon();
    const verdict = await t.query(internal.admin.levers.resolveEnforcement, {
      userId: "u-new",
      planId: "starter",
      modelId: "minimax-m2.5",
    });
    expect(verdict.allowed).toBe(true);
  });

  it("blocks when a circuit breaker is open for the target model", async () => {
    const t = await seedFounder();
    await t.mutation(api.admin.levers.setCircuitBreaker, {
      callerExternalId: founder,
      modelId: "claude-opus-4-6",
      state: "open",
      reason: "provider 5xx",
    });
    const verdict = await t.query(internal.admin.levers.resolveEnforcement, {
      userId: "u-1",
      planId: "pro",
      modelId: "claude-opus-4-6",
    });
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.code).toBe("circuit-open");
  });

  it("blocks a banned user across every model", async () => {
    const t = await seedFounder();
    await t.mutation(api.users.getOrCreate, { externalId: "u-1", email: "u@t.io" });
    await t.mutation(api.admin.users.ban, {
      callerExternalId: founder,
      externalId: "u-1",
      reason: "abuse",
    });
    const v = await t.query(internal.admin.levers.resolveEnforcement, {
      userId: "u-1",
      planId: "starter",
      modelId: "minimax-m2.5",
    });
    expect(v.allowed).toBe(false);
    if (!v.allowed) expect(v.code).toBe("banned");
  });

  it("never blocks on a cooldown: recording an attempt only stamps lastBuildAt", async () => {
    const t = testAnon();
    await t.mutation(api.admin.levers.recordBuildAttempt, { userId: "u-cooldown", planId: "free" });
    const v = await t.query(internal.admin.levers.resolveEnforcement, {
      userId: "u-cooldown",
      planId: "free",
      modelId: "minimax-m2.5",
    });
    expect(v.allowed).toBe(true);
  });

  it("blocks a model when an allowlist row denies it", async () => {
    const t = await seedFounder();
    await t.mutation(api.admin.levers.updateModelAccess, {
      callerExternalId: founder,
      planId: "free",
      modelId: "claude-opus-4-6",
      allowed: false,
      reason: "premium gate",
    });
    const v = await t.query(internal.admin.levers.resolveEnforcement, {
      userId: "u-free",
      planId: "free",
      modelId: "claude-opus-4-6",
    });
    expect(v.allowed).toBe(false);
    if (!v.allowed) expect(v.code).toBe("model-blocked");
  });

  it("blocks when active-project count exceeds the cap", async () => {
    const t = testAnon();
    // Default free cap = 1. The current project occupies that slot; a second
    // concurrent project is the first one that must be rejected.
    await t.mutation(api.admin.levers.bumpActiveProjectCount, {
      userId: "u-capped",
      delta: 1,
    });
    await t.mutation(api.admin.levers.bumpActiveProjectCount, {
      userId: "u-capped",
      delta: 1,
    });
    const v = await t.query(internal.admin.levers.resolveEnforcement, {
      userId: "u-capped",
      planId: "free",
      modelId: "minimax-m2.5",
    });
    expect(v.allowed).toBe(false);
    if (!v.allowed) expect(v.code).toBe("project-cap");
  });

  it("enforces per-model daily cap when configured", async () => {
    const t = await seedFounder();
    // Cap Opus to 1 per day on free.
    await t.mutation(api.admin.levers.updateGlobal, {
      callerExternalId: founder,
      patch: { perModelDailyCapByPlan: { free: { "claude-opus-4-6": 1 } } },
      reason: "gate",
    });
    // Seed one usage row in the last hour.
    await t.run(async (ctx: any) => {
      await ctx.db.insert("usageLog", {
        userId: "u-daily",
        sessionId: "s",
        model: "claude-opus-4-6",
        provider: "anthropic",
        inputTokens: 10,
        outputTokens: 20,
        costMicrodollars: 500,
        creditsCharged: 1,
        buildType: "any",
        isCheapModel: false,
        timestamp: Date.now() - 60_000,
      });
    });
    const v = await t.query(internal.admin.levers.resolveEnforcement, {
      userId: "u-daily",
      planId: "free",
      modelId: "claude-opus-4-6",
    });
    expect(v.allowed).toBe(false);
    if (!v.allowed) expect(v.code).toBe("model-daily-cap");
  });
});

describe("admin.levers.bumpActiveProjectCount", () => {
  it("increments, decrements, and clamps at zero", async () => {
    const t = testAnon();
    await t.mutation(api.admin.levers.bumpActiveProjectCount, { userId: "p-1", delta: 1 });
    await t.mutation(api.admin.levers.bumpActiveProjectCount, { userId: "p-1", delta: 1 });
    await t.mutation(api.admin.levers.bumpActiveProjectCount, { userId: "p-1", delta: -1 });
    await t.mutation(api.admin.levers.bumpActiveProjectCount, { userId: "p-1", delta: -1 });
    await t.mutation(api.admin.levers.bumpActiveProjectCount, { userId: "p-1", delta: -1 });
    const after = await t.run(async (ctx: any) => {
      return await ctx.db
        .query("userRateState")
        .withIndex("by_userId", (q: any) => q.eq("userId", "p-1"))
        .unique();
    });
    expect(after.activeProjectCount).toBe(0);
  });

  it("rejects deltas other than ±1", async () => {
    const t = testAnon();
    await expect(
      t.mutation(api.admin.levers.bumpActiveProjectCount, {
        userId: "p-2",
        delta: 5,
      }),
    ).rejects.toThrow(/delta/);
  });
});

describe("admin.* summary queries", () => {
  it("users.summary tallies total/paid/free/suspended/banned", async () => {
    const t = await seedFounder("founder-s", "f@t.io");
    // Inline bootstrap is now a no-op (seedFounder already seeded founder-s).
    const s = await t.query(api.admin.users.summary, { callerExternalId: "founder-s" });
    expect(s.total).toBe(1);
    expect(s.paid).toBe(0);
    expect(s.free).toBe(1);
  });

  it("admins.summary reports role counts", async () => {
    const t = await seedFounder("f", "f@t.io");
    // User "f" already exists as founder; getOrCreate is a no-op.
    await t.mutation(api.users.getOrCreate, { externalId: "a", email: "a@t.io" });
    await t.mutation(api.admin.admins.assignRole, {
      callerExternalId: "f",
      targetExternalId: "a",
      role: "admin",
      reason: "hire",
    });
    const s = await t.query(api.admin.admins.summary, { callerExternalId: "f" });
    expect(s.counts.founder).toBe(1);
    expect(s.counts.admin).toBe(1);
    expect(s.counts.staff).toBe(0);
  });

  it("abuse.summary counts flags by status", async () => {
    const t = await seedFounder("f", "f@t.io");
    await t.mutation(api.admin.abuse.manualFlag, {
      callerExternalId: "f",
      externalId: "u-1",
      severity: "warn",
      summary: "x",
    });
    const s = await t.query(api.admin.abuse.summary, { callerExternalId: "f" });
    expect(s.counts.open).toBe(1);
    expect(s.counts.dismissed).toBe(0);
  });

  it("audit.summary counts entries in the last 24h", async () => {
    const t = await seedFounder("f", "f@t.io");
    // Trigger an audit write by flagging a user.
    await t.mutation(api.admin.abuse.manualFlag, {
      callerExternalId: "f",
      externalId: "u-1",
      severity: "warn",
      summary: "x",
    });
    const s = await t.query(api.admin.audit.summary, { callerExternalId: "f" });
    expect(s.entriesLast24h).toBeGreaterThan(0);
    expect(s.actorsLast24h).toBe(1);
  });
});

describe("admin.* mutations reject empty callerExternalId", () => {
  it("admins.inviteWithRole throws a clear error when unauthed", async () => {
    const t = testAnon();
    await expect(
      t.mutation(api.admin.admins.inviteWithRole, {
        callerExternalId: "",
        email: "qa@codebase.design",
        role: "qa",
        reason: "test",
      }),
    ).rejects.toThrow(/Unauthenticated/);
  });

  it("levers.updateGlobal throws a clear error when unauthed", async () => {
    const t = testAnon();
    await expect(
      t.mutation(api.admin.levers.updateGlobal, {
        callerExternalId: "",
        patch: { activeProjectCapByPlan: { free: 1 } },
        reason: "test",
      }),
    ).rejects.toThrow(/Unauthenticated/);
  });
});

describe("admin.levers public surface", () => {
  it("gives an anonymous caller no way to probe another user's gate verdict", async () => {
    // A public `checkBuildGate` once took `userId` as an argument and returned
    // that user's verdict without checking the caller, so anyone could learn
    // whether an account was banned or suspended and read back the free-text
    // reason an operator had written about them. It was byte-identical to the
    // internal `resolveEnforcement` and had no production callers.
    const t = testAnon();
    await expect(
      t.query((api.admin.levers as any).checkBuildGate, {
        userId: "someone-elses-account",
        planId: "pro",
        modelId: "claude-opus-5",
      }),
    ).rejects.toThrow();
  });

  // NOTE: there is deliberately no test here asserting that
  // `resolveEnforcement` is unreachable as an internal function. convex-test
  // does not simulate the public/internal routing boundary — it will happily
  // invoke an internalQuery — so such a test passes vacuously and proves
  // nothing. This whole bug class (a function exported as `query` that should
  // have been `internalQuery`) is invisible to the harness by construction.
  // It is caught by scripts/admin-auth-smoke.sh, which calls a real
  // deployment where the boundary actually exists.
});
