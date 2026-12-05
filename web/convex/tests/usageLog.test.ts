import { convexTest } from "convex-test";
import { TEST_BOOTSTRAP_TOKEN } from "./auth.helpers";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { asUser } from "./helpers/identity";
import { modules } from "./test.setup";
import { aggregateRoutingMetrics } from "../usageLog";

const LOG_ENTRY = {
  userId: "u1",
  sessionId: "s1",
  model: "test-model",
  provider: "test",
  inputTokens: 1000,
  outputTokens: 500,
  costMicrodollars: 150,
  creditsCharged: 1,
  buildType: "initial",
  isCheapModel: true,
};

describe("usageLog", () => {
  const ct = () => convexTest({ schema, modules } as any);

  it("append inserts an entry", async () => {
    const t = ct();
    const id = await t.mutation(internal.usageLog.append, LOG_ENTRY);
    expect(id).toBeDefined();
  });

  it("queryByUser returns paginated results", async () => {
    const t = ct();
    await t.mutation(internal.usageLog.append, LOG_ENTRY);
    await t.mutation(internal.usageLog.append, { ...LOG_ENTRY, sessionId: "s2" });
    await t.mutation(internal.usageLog.append, { ...LOG_ENTRY, sessionId: "s3" });
    const results = await t.query(internal.usageLog.queryByUser, { userId: "u1", limit: 2 });
    expect(results.length).toBe(2);
  });

  it("queryBySession returns entries for a session", async () => {
    const t = ct();
    await t.mutation(internal.usageLog.append, LOG_ENTRY);
    await t.mutation(internal.usageLog.append, { ...LOG_ENTRY, userId: "u2" });
    const results = await t.query(internal.usageLog.queryBySession, { sessionId: "s1" });
    expect(results.length).toBe(2);
  });

  it("append persists buildOutcome when provided", async () => {
    const t = ct();
    await t.mutation(internal.usageLog.append, {
      ...LOG_ENTRY,
      buildOutcome: "qa_failed",
    });
    const rows = await t.query(internal.usageLog.queryBySession, { sessionId: "s1" });
    expect(rows[0].buildOutcome).toBe("qa_failed");
  });

  it("append rejects the retired turn-pool fields", async () => {
    const t = ct();
    await expect(t.mutation(internal.usageLog.append, {
      ...LOG_ENTRY,
      turnPool: "cheap",
    } as any)).rejects.toThrow(/turnPool/);
  });

  it("append persists the complete build receipt emitted by the backend", async () => {
    const t = ct();
    await t.mutation(internal.usageLog.append, {
      ...LOG_ENTRY,
      cachedInputTokens: 250,
      cacheWriteInputTokens: 75,
      buildOutcome: "success",
      scaffoldId: "scaffold-vanilla",
      qaUserId: "qa-user",
      isQaSession: true,
      startedAt: 1000,
      finishedAt: 2500,
      durationMs: 1500,
      phaseTimings: [{ phase: "model-stream", durationMs: 1200 }],
      review: { verdict: "PASS" },
      governor: { intervened: false },
      fileCount: 4,
      toolCallCount: 8,
      turnCount: 2,
      routing: {
        routerMode: "canary",
        canaryEnrolled: true,
        recommendedModel: "d4f",
        selectedModel: "d4f",
        actualModel: "d4f",
      },
    });

    const rows = await t.query(internal.usageLog.queryBySession, { sessionId: "s1" });
    expect(rows[0]).toMatchObject({
      cachedInputTokens: 250,
      cacheWriteInputTokens: 75,
      durationMs: 1500,
      fileCount: 4,
      toolCallCount: 8,
      turnCount: 2,
      routing: {
        routerMode: "canary",
        canaryEnrolled: true,
        recommendedModel: "d4f",
      },
    });
  });

  it("summarises repair escalations and the Pro tokens they consumed", () => {
    const stats = aggregateRoutingMetrics([
      {
        model: "d4f", buildOutcome: "success", costMicrodollars: 900, durationMs: 1,
        routing: {
          routerMode: "off", selectedModel: "d4f", actualModel: "deepseek-v4-pro",
          recoveryEscalation: { reason: "in-house-qa-repair", fromModel: "d4f", toModel: "deepseek-v4-pro" },
          tokensByModel: { d4f: { input: 10_000, output: 1_000, cachedInput: 0 }, "deepseek-v4-pro": { input: 4_000, output: 800, cachedInput: 0 } },
        },
      },
      {
        model: "d4f", buildOutcome: "qa_failed", costMicrodollars: 300, durationMs: 1,
        routing: {
          routerMode: "off", selectedModel: "d4f", actualModel: "deepseek-v4-pro",
          recoveryEscalation: { reason: "in-house-qa-repair", fromModel: "d4f", toModel: "deepseek-v4-pro" },
        },
      },
      { model: "d4f", buildOutcome: "success", costMicrodollars: 100, durationMs: 1, routing: { routerMode: "off", selectedModel: "d4f", actualModel: "d4f" } },
    ]);
    expect(stats.escalations).toEqual({
      builds: 2, succeeded: 1, repairInputTokens: 4_000, repairOutputTokens: 800,
      rate: 2 / 3, successRate: 0.5,
    });
  });

  it("aggregates durable routing availability, overrides, cohorts, cost, and duration", () => {
    const stats = aggregateRoutingMetrics([
      {
        model: "d4f",
        buildOutcome: "success",
        costMicrodollars: 100,
        durationMs: 1000,
        review: { verdict: "PASS" },
        routing: {
          routerMode: "canary",
          canaryEnrolled: true,
          semanticRecommendation: { status: "ok", model: "d4f" },
          recommendedModel: "d4f",
          selectedModel: "d4f",
          actualModel: "d4f",
        },
      },
      {
        model: "q27fp8",
        buildOutcome: "qa_failed",
        costMicrodollars: 20,
        durationMs: 500,
        review: { verdict: "FAIL" },
        routing: {
          routerMode: "canary",
          canaryEnrolled: false,
          semanticRecommendation: { status: "error" },
          selectedModel: "q27fp8",
          actualModel: "q27fp8",
          policyOverrideReason: "router-error",
        },
      },
      {
        model: "q27fp8",
        buildOutcome: "success",
        costMicrodollars: 30,
        durationMs: 700,
        routing: {
          routerMode: "active",
          canaryEnrolled: true,
          semanticRecommendation: { status: "ok", model: "deepseek-v4-pro" },
          recommendedModel: "deepseek-v4-pro",
          selectedModel: "q27fp8",
          actualModel: "q27fp8",
          phase: "follow-up",
          previousModel: "q27fp8",
          deterministicReason: "sticky-session",
          policyOverrideReason: "premium-not-allowed",
          qaResult: "PASS",
        },
      },
    ]);

    expect(stats).toMatchObject({
      total: 3,
      routerAttempts: 3,
      routerAvailable: 2,
      routerAvailability: 2 / 3,
      overrideCount: 1,
      fallbackCount: 0,
      recommendationComparisons: 2,
      recommendationAgreements: 1,
      recommendationAgreementRate: 0.5,
      cohorts: {
        canary: { total: 2, completed: 2 },
        control: { total: 1, completed: 0 },
      },
    });
    expect(stats.recommendations).toEqual([
      { model: "d4f", count: 1 },
      { model: "deepseek-v4-pro", count: 1 },
    ]);
    expect(stats.recommendationSelectionMatrix).toEqual([
      { route: "d4f -> d4f", count: 1 },
      { route: "deepseek-v4-pro -> q27fp8", count: 1 },
    ]);
    expect(stats.recommendationDisagreements).toEqual([
      {
        route: "deepseek-v4-pro -> q27fp8",
        decision: "unknown",
        deterministicReason: "sticky-session",
        phase: "follow-up",
        previousModel: "q27fp8",
        count: 1,
      },
    ]);
    expect(stats.byModel).toEqual(expect.arrayContaining([
      expect.objectContaining({
        model: "d4f",
        qaReviewed: 1,
        qaPassed: 1,
        qaPassRate: 1,
      }),
      expect.objectContaining({
        model: "q27fp8",
        qaReviewed: 2,
        qaPassed: 1,
        qaPassRate: 0.5,
      }),
    ]));
  });

  it("append accepts entries without buildOutcome for legacy callers", async () => {
    const t = ct();
    const id = await t.mutation(internal.usageLog.append, LOG_ENTRY);
    expect(id).toBeDefined();
  });

  it("getUserStats aggregates totals correctly", async () => {
    const t = ct();
    await t.mutation(internal.usageLog.append, LOG_ENTRY);
    await t.mutation(internal.usageLog.append, {
      ...LOG_ENTRY,
      sessionId: "s2",
      inputTokens: 2000,
      outputTokens: 1000,
      costMicrodollars: 300,
      creditsCharged: 2,
    });
    const stats = await asUser(t, "u1").query(api.usageLog.getUserStats, { userId: "u1" });
    expect(stats.totalTokens).toBe(4500); // 1000+500+2000+1000
    expect(stats.totalCostMicrodollars).toBe(450); // 150+300
    expect(stats.totalCredits).toBe(3); // 1+2
    expect(stats.buildCount).toBe(2);
  });

  it("getUserStats rejects unauthenticated reads", async () => {
    const t = ct();
    await t.mutation(internal.usageLog.append, LOG_ENTRY);
    await expect(
      t.query(api.usageLog.getUserStats, { userId: "u1" }),
    ).rejects.toThrow(/Unauthenticated/);
  });

  it("getUserStats rejects mismatched caller identity", async () => {
    const t = ct();
    await t.mutation(internal.usageLog.append, LOG_ENTRY);
    await expect(
      asUser(t, "u2").query(api.usageLog.getUserStats, { userId: "u1" }),
    ).rejects.toThrow(/caller identity does not match/i);
  });

  it("dailyUsage scopes to the authenticated caller when userId is omitted", async () => {
    const t = ct();
    await t.mutation(internal.usageLog.append, LOG_ENTRY);
    await t.mutation(internal.usageLog.append, {
      ...LOG_ENTRY,
      userId: "u2",
      sessionId: "s-u2",
      costMicrodollars: 999,
    });

    const usage = await asUser(t, "u1").query(api.usageLog.dailyUsage, {
      windowDays: 30,
    });
    expect(usage.totalBuilds).toBe(1);
    expect(usage.models).toHaveLength(1);
    expect(usage.models[0]?.cost).toBe(150);
  });
});
