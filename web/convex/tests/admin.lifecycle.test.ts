import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { testAs, seedFounder } from "./auth.helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

// Identity is carried by the harness now (seedFounder / testAs); this value is
// only the (ignored) legacy callerExternalId arg that validators still require.
const founder = "founder-ext";

async function seedUser(
  t: Awaited<ReturnType<typeof seedFounder>>,
  externalId: string,
  createdAt: number,
) {
  return t.run(async (ctx) => {
    return ctx.db.insert("users", {
      externalId,
      email: `${externalId}@test`,
      name: externalId,
      createdAt,
      updatedAt: createdAt,
    });
  });
}

async function seedCredits(
  t: Awaited<ReturnType<typeof seedFounder>>,
  userId: string,
  planId: string,
  opts: {
    billingStatus?: "active" | "past_due" | "paused";
    billingStatusUpdatedAt?: number;
    periodStart?: number;
  } = {},
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("userCredits", {
      userId,
      planId,
      creditsRemaining: 1000,
      periodStart: opts.periodStart ?? now,
      periodEnd: (opts.periodStart ?? now) + 30 * DAY_MS,
      updatedAt: now,
      billingStatus: opts.billingStatus ?? "active",
      billingStatusUpdatedAt: opts.billingStatusUpdatedAt,
    });
  });
}

async function seedPlan(
  t: Awaited<ReturnType<typeof seedFounder>>,
  planId: string,
  priceCents: number,
) {
  return t.run(async (ctx) => {
    return ctx.db.insert("plans", {
      planId,
      name: planId,
      priceCents,
      monthlyCredits: 1000,
    });
  });
}

async function seedUsage(
  t: Awaited<ReturnType<typeof seedFounder>>,
  userId: string,
  timestamp: number,
  opts: {
    costMicrodollars?: number;
    creditsCharged?: number;
    buildOutcome?: string;
    sessionId?: string;
    isQaSession?: boolean;
  } = {},
) {
  return t.run(async (ctx) => {
    return ctx.db.insert("usageLog", {
      userId,
      sessionId: opts.sessionId ?? `s-${userId}-${timestamp}`,
      model: "test-model",
      provider: "test",
      inputTokens: 100,
      outputTokens: 200,
      costMicrodollars: opts.costMicrodollars ?? 1_000_000,
      creditsCharged: opts.creditsCharged ?? 2000,
      buildType: "build",
      isCheapModel: true,
      buildOutcome: opts.buildOutcome,
      isQaSession: opts.isQaSession,
      timestamp,
    });
  });
}

describe("admin.lifecycle.cohorts", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("users", {
        externalId: "ext-user",
        email: "ext-user@test",
        name: "ext-user",
        createdAt: now,
        updatedAt: now,
      });
    });
    await expect(
      t.query(api.admin.lifecycle.cohorts as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns the requested number of cohort rows", async () => {
    const t = await seedFounder();
    const r = await t.query(api.admin.lifecycle.cohorts as any, {
      callerExternalId: founder,
      weeks: 8,
    }) as any;
    expect(r.cohortCount).toBe(8);
    expect(r.rows.length).toBe(8);
    expect(r.rows[0].retention.length).toBe(8);
    expect(r.rows[7].retention.length).toBe(1);
  });

  it("counts active users in their signup cohort cell", async () => {
    const t = await seedFounder();
    const now = Date.now();
    const userBornNow = "u-now";
    await seedUser(t, userBornNow, now - DAY_MS);
    await seedUsage(t, userBornNow, now - DAY_MS);

    const r = await t.query(api.admin.lifecycle.cohorts as any, {
      callerExternalId: founder,
      weeks: 4,
    }) as any;
    // Find the cohort row the seeded active user actually landed in. Don't
    // assume it's the last (current-week) row: createdAt = now - DAY_MS can fall
    // in the previous week bucket when the test runs near a week boundary, which
    // made this assertion flaky ~1/7 of the time.
    const activeCohort = r.rows.find((row: any) => row.retention[0] > 0);
    expect(activeCohort).toBeDefined();
    expect(activeCohort.size).toBeGreaterThanOrEqual(1);
  });
});

describe("admin.lifecycle.launchFunnel", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("users", {
        externalId: "ext-user",
        email: "ext-user@test",
        name: "ext-user",
        createdAt: now,
        updatedAt: now,
      });
    });
    await expect(
      t.query(api.admin.lifecycle.launchFunnel as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("reports the launch stages with homepage events and unique product users", async () => {
    const t = await seedFounder();
    const now = Date.now();
    await t.run(async (ctx) => {
      for (const path of ["/", "/?utm_source=founder", "/pricing"]) {
        await ctx.db.insert("marketingAnalyticsEvents", {
          eventType: "page_view",
          path,
          referrerHost: "direct",
          day: new Date(now).toISOString().slice(0, 10),
          createdAt: now,
        });
      }
    });

    await seedUsage(t, "builder", now - 4_000, {
      buildOutcome: "success",
      sessionId: "session-one",
    });
    await seedUsage(t, "builder", now - 3_000, {
      buildOutcome: "success",
      sessionId: "session-one",
    });
    await seedCredits(t, "builder", "starter");

    await seedUsage(t, "preview-only", now - 2_000, { buildOutcome: "success" });
    await seedUsage(t, "failed", now - 1_000, { buildOutcome: "qa-failed" });
    await seedUsage(t, "qa-user", now - 500, {
      buildOutcome: "success",
      sessionId: "qa-session",
      isQaSession: true,
    });
    await seedUsage(t, "qa-user", now - 400, {
      buildOutcome: "success",
      sessionId: "qa-session",
      isQaSession: true,
    });

    const result = await t.query(api.admin.lifecycle.launchFunnel as any, {
      callerExternalId: founder,
      period: "month" as const,
    }) as any;

    expect(result.steps.map((step: any) => [step.key, step.count])).toEqual([
      ["visits", 2],
      ["buildStarted", 3],
      ["preview", 2],
      ["followUp", 1],
      ["paid", 1],
    ]);
    expect(result.steps.map((step: any) => step.unit)).toEqual([
      "events",
      "users",
      "users",
      "users",
      "users",
    ]);
  });

  it("does not count two unrelated builds as a follow-up", async () => {
    const t = await seedFounder();
    const now = Date.now();
    await seedUsage(t, "multi-project", now - 2_000, {
      buildOutcome: "success",
      sessionId: "session-a",
    });
    await seedUsage(t, "multi-project", now - 1_000, {
      buildOutcome: "success",
      sessionId: "session-b",
    });

    const result = await t.query(api.admin.lifecycle.launchFunnel as any, {
      callerExternalId: founder,
      period: "month" as const,
    }) as any;
    expect(result.steps.find((step: any) => step.key === "followUp").count).toBe(0);
  });
});

describe("admin.lifecycle.churn", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("users", {
        externalId: "ext-user",
        email: "ext-user@test",
        name: "ext-user",
        createdAt: now,
        updatedAt: now,
      });
    });
    await expect(
      t.query(api.admin.lifecycle.churn as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("counts past-due and paused MRR separately", async () => {
    const t = await seedFounder();
    await seedPlan(t, "starter", 1900);
    await seedUser(t, "u-pastdue", Date.now() - 30 * DAY_MS);
    await seedCredits(t, "u-pastdue", "starter", { billingStatus: "past_due" });
    await seedUser(t, "u-paused", Date.now() - 30 * DAY_MS);
    await seedCredits(t, "u-paused", "starter", {
      billingStatus: "paused",
      billingStatusUpdatedAt: Date.now() - DAY_MS,
    });

    const r = await t.query(api.admin.lifecycle.churn as any, {
      callerExternalId: founder,
      period: "month" as const,
    }) as any;
    expect(r.pastDue).toBe(1);
    expect(r.pastDueMrrCents).toBe(1900);
    expect(r.pausedInWindow).toBe(1);
    expect(r.pausedMrrCents).toBe(1900);
    expect(r.atRiskMrrCents).toBe(3800);
  });
});

describe("admin.lifecycle.ltv", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("users", {
        externalId: "ext-user",
        email: "ext-user@test",
        name: "ext-user",
        createdAt: now,
        updatedAt: now,
      });
    });
    await expect(
      t.query(api.admin.lifecycle.ltv as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("computes MRR/ARR from active paying users at plan price", async () => {
    const t = await seedFounder();
    await seedPlan(t, "starter", 1900);
    await seedUser(t, "u-1", Date.now() - 60 * DAY_MS);
    await seedCredits(t, "u-1", "starter");
    await seedUser(t, "u-2", Date.now() - 60 * DAY_MS);
    await seedCredits(t, "u-2", "starter");

    const r = await t.query(api.admin.lifecycle.ltv as any, {
      callerExternalId: founder,
    }) as any;
    expect(r.activePaid).toBe(2);
    expect(r.mrrCents).toBe(3800);
    expect(r.arrCents).toBe(45_600);
  });

  it("falls back to ARPU × 36 when monthly churn is zero", async () => {
    const t = await seedFounder();
    await seedPlan(t, "starter", 1900);
    await seedUser(t, "u-1", Date.now() - 60 * DAY_MS);
    await seedCredits(t, "u-1", "starter");

    const r = await t.query(api.admin.lifecycle.ltv as any, {
      callerExternalId: founder,
    }) as any;
    expect(r.monthlyChurn).toBe(0);
    expect(r.ltvMicrodollars).toBe(r.arpuMonthlyMicrodollars * 36);
  });
});
