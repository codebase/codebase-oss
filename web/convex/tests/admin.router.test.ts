import { describe, expect, it, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { seedFounder, testAs } from "./auth.helpers";

async function seedReceipts(t: any, sessionId: string, routingReceipts: any[]) {
  for (const [index, receipt] of routingReceipts.entries()) {
    const semantic = receipt.semanticRecommendation ?? {};
    await t.mutation(internal.routingReceipts.upsert, {
      receiptKey: `${sessionId}:${index + 1}:${receipt.at}`,
      sessionId,
      projectId: `project-${sessionId}`,
      trafficClass: receipt.trafficClass,
      buildNumber: index + 1,
      at: receipt.at,
      recordVersion: receipt.completedAt ?? receipt.at,
      recordStage: receipt.completedAt !== undefined ? 3 : 0,
      completedAt: receipt.completedAt,
      phase: receipt.phase ?? "initial",
      routingReason: receipt.reason,
      routerMode: receipt.routerMode,
      canaryEnrolled: receipt.canaryEnrolled === true,
      routerApplied: receipt.routerApplied === true,
      deterministicModel: receipt.deterministicModel,
      recommendedModel: receipt.recommendedModel,
      selectedModel: receipt.selectedModel,
      actualModel: receipt.actualModel,
      semanticStatus: semantic.status ?? "unknown",
      semanticError: semantic.error,
      semanticLatencyMs: semantic.latencyMs,
      sourceInputBytes: semantic.sourceInputBytes,
      inputBytes: semantic.inputBytes,
      inputTruncated: semantic.inputTruncated,
      queueWaitMs: receipt.queueWaitMs,
      buildExecutionMs: receipt.buildExecutionMs,
      terminalStatus: receipt.terminalStatus,
      qaPassed: receipt.qaPassed,
      capacityOverflow: receipt.capacityOverflow?.reason,
      providerFallback: Boolean(receipt.providerFallback),
      policyOverrideReason: receipt.policyOverrideReason,
    });
  }
}

describe("admin.router.summary", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("regular-user");
    await t.mutation(api.users.getOrCreate, { externalId: "regular-user", email: "u@test.com" });
    await expect(t.query(api.admin.router.summary, {})).rejects.toThrow(/forbidden/);
  });

  it("aggregates routing correctness, latency, capacity, and alert thresholds", async () => {
    const t = await seedFounder();
    const now = Date.now();
    await seedReceipts(t, "session-a", [
      {
        at: now - 4000,
        routerMode: "shadow",
        canaryEnrolled: false,
        deterministicModel: "d4f",
        recommendedModel: "d4f",
        selectedModel: "d4f",
        actualModel: "d4f",
        reason: "visual-build",
        semanticRecommendation: {
          status: "ok",
          latencyMs: 400,
          sourceInputBytes: 700,
          inputBytes: 700,
          inputTruncated: false,
        },
        queueWaitMs: 10_000,
        buildExecutionMs: 500_000,
        terminalStatus: "completed",
        qaPassed: true,
      },
      {
        at: now - 3000,
        routerMode: "shadow",
        canaryEnrolled: false,
        deterministicModel: "q27fp8",
        recommendedModel: "d4f",
        selectedModel: "deepseek-v4-pro",
        actualModel: "deepseek-v4-pro",
        reason: "initial-complex-build",
        semanticRecommendation: {
          status: "ok",
          latencyMs: 800,
          sourceInputBytes: 1200,
          inputBytes: 800,
          inputTruncated: true,
        },
        capacityOverflow: { reason: "d4f-capacity-overflow" },
        queueWaitMs: 70_000,
        buildExecutionMs: 700_000,
        terminalStatus: "completed",
        qaPassed: true,
      },
      {
        at: now - 2000,
        routerMode: "shadow",
        canaryEnrolled: false,
        deterministicModel: "deepseek-v4-pro",
        selectedModel: "deepseek-v4-pro",
        actualModel: "deepseek-v4-pro",
        reason: "initial-complex-build",
        semanticRecommendation: { status: "error", error: "semantic-router-timeout", latencyMs: 1500 },
        providerFallback: { fromModel: "d4f", toModel: "deepseek-v4-pro" },
        queueWaitMs: 200_000,
        buildExecutionMs: 950_000,
        terminalStatus: "failed",
        qaPassed: false,
      },
      {
        at: now - 1000,
        routerMode: "shadow",
        canaryEnrolled: false,
        deterministicModel: "d4f",
        selectedModel: "d4f",
        actualModel: "d4f",
        reason: "general-build",
        semanticRecommendation: { status: "error", error: "semantic-router-invalid-recommendation", latencyMs: 100 },
      },
    ]);

    const result = await t.query(api.admin.router.summary, { windowMs: 24 * 60 * 60 * 1000 });
    expect(result.status).toBe("critical");
    expect(result.metrics).toMatchObject({
      total: 4,
      ok: 2,
      errors: 2,
      availability: 0.5,
      timeouts: 1,
      malformed: 1,
      disagreements: 1,
      invariantViolations: 0,
      capacityOverflows: 1,
      providerFallbacks: 1,
      qaPassed: 2,
      qaFailed: 1,
    });
    expect(result.metrics.semanticLatency).toEqual({ samples: 4, p50Ms: 400, p95Ms: 1500, maxMs: 1500 });
    expect(result.metrics.queueWait).toEqual({ samples: 3, p50Ms: 70_000, p95Ms: 200_000, maxMs: 200_000 });
    expect(result.metrics.buildExecution).toEqual({ samples: 3, p50Ms: 700_000, p95Ms: 950_000, maxMs: 950_000 });
    expect(result.metrics.modelPerformance).toEqual([
      {
        selectedModel: "d4f",
        total: 2,
        initial: 2,
        followUp: 0,
        qaPassed: 1,
        qaFailed: 0,
        providerFallbacks: 0,
        capacityOverflows: 0,
        actualModels: { d4f: 2 },
        routingReasons: { "general-build": 1, "visual-build": 1 },
        queueWait: { samples: 1, p50Ms: 10_000, p95Ms: 10_000, maxMs: 10_000 },
        buildExecution: { samples: 1, p50Ms: 500_000, p95Ms: 500_000, maxMs: 500_000 },
      },
      {
        selectedModel: "deepseek-v4-pro",
        total: 2,
        initial: 2,
        followUp: 0,
        qaPassed: 1,
        qaFailed: 1,
        providerFallbacks: 1,
        capacityOverflows: 1,
        actualModels: { "deepseek-v4-pro": 2 },
        routingReasons: { "initial-complex-build": 2 },
        queueWait: { samples: 2, p50Ms: 70_000, p95Ms: 200_000, maxMs: 200_000 },
        buildExecution: { samples: 2, p50Ms: 700_000, p95Ms: 950_000, maxMs: 950_000 },
      },
    ]);
    expect(result.metrics.inputCohorts).toEqual({
      truncated: { total: 1, ok: 1, disagreements: 1 },
      full: { total: 1, ok: 1, disagreements: 0 },
      unmeasured: 2,
    });
    expect(result.recent[2]).toMatchObject({
      routingReason: "initial-complex-build",
      sourceInputBytes: 1200,
      inputBytes: 800,
      inputTruncated: true,
    });
    expect(result.alerts.map((item) => item.name)).toEqual(expect.arrayContaining([
      "malformed-recommendation",
      "router-availability",
      "router-timeouts",
      "router-latency",
      "queue-latency",
      "build-latency",
      "capacity-overflow",
    ]));
    expect(result.recent[0]).not.toHaveProperty("originalPrompt");
    expect(result.scannedReceipts).toBe(4);
    expect(result.sessionCount).toBe(1);
  });

  it("flags any semantic application or canary enrollment during shadow mode", async () => {
    const t = await seedFounder();
    await seedReceipts(t, "session-violation", [{
      at: Date.now(),
      routerMode: "shadow",
      canaryEnrolled: true,
      routerApplied: true,
      deterministicModel: "q27fp8",
      recommendedModel: "d4f",
      selectedModel: "d4f",
      semanticRecommendation: { status: "ok", latencyMs: 50 },
    }]);
    const result = await t.query(api.admin.router.summary, {});
    expect(result.metrics.invariantViolations).toBe(1);
    expect(result.alerts).toContainEqual(expect.objectContaining({
      name: "shadow-invariant",
      severity: "critical",
    }));
  });

  it("returns waiting with no alerts before the first durable receipt", async () => {
    const t = await seedFounder();
    const result = await t.query(api.admin.router.summary, {});
    expect(result.status).toBe("waiting");
    expect(result.metrics.total).toBe(0);
    expect(result.alerts).toEqual([]);
  });

  it("separates organic and QA traffic without treating legacy rows as organic", async () => {
    const t = await seedFounder();
    const now = Date.now();
    await seedReceipts(t, "session-traffic", [
      {
        at: now - 3000,
        trafficClass: "organic",
        routerMode: "shadow",
        semanticRecommendation: { status: "ok", latencyMs: 20 },
      },
      {
        at: now - 2000,
        trafficClass: "qa",
        routerMode: "shadow",
        semanticRecommendation: { status: "ok", latencyMs: 30 },
      },
      {
        at: now - 1000,
        routerMode: "shadow",
        semanticRecommendation: { status: "ok", latencyMs: 40 },
      },
    ]);

    const all = await t.query(api.admin.router.summary, { trafficClass: "all" });
    expect(all.metrics.trafficCohorts).toEqual({ organic: 1, qa: 1, unknown: 1 });
    expect(all.recent.map((receipt) => receipt.trafficClass)).toEqual([
      "unknown",
      "qa",
      "organic",
    ]);

    const organic = await t.query(api.admin.router.summary, { trafficClass: "organic" });
    expect(organic.trafficClass).toBe("organic");
    expect(organic.metrics.total).toBe(1);
    expect(organic.metrics.trafficCohorts).toEqual({ organic: 1, qa: 0, unknown: 0 });
    expect(organic.recent).toEqual([
      expect.objectContaining({ trafficClass: "organic", semanticLatencyMs: 20 }),
    ]);

    const qa = await t.query(api.admin.router.summary, { trafficClass: "qa" });
    expect(qa.metrics.total).toBe(1);
    expect(qa.recent[0]).toMatchObject({ trafficClass: "qa", semanticLatencyMs: 30 });
  });

  it("reads only compact receipts inside the selected timestamp window", async () => {
    const t = await seedFounder();
    const now = Date.now();
    await seedReceipts(t, "session-window", [
      {
        at: now - (2 * 60 * 60 * 1000),
        routerMode: "shadow",
        canaryEnrolled: false,
        deterministicModel: "d4f",
        selectedModel: "d4f",
        semanticRecommendation: { status: "ok", latencyMs: 999 },
      },
      {
        at: now - 1000,
        routerMode: "shadow",
        canaryEnrolled: false,
        deterministicModel: "q27fp8",
        selectedModel: "q27fp8",
        semanticRecommendation: { status: "ok", latencyMs: 25 },
      },
    ]);

    const result = await t.query(api.admin.router.summary, { windowMs: 60 * 60 * 1000 });
    expect(result.scannedReceipts).toBe(1);
    expect(result.metrics.total).toBe(1);
    expect(result.metrics.semanticLatency).toEqual({ samples: 1, p50Ms: 25, p95Ms: 25, maxMs: 25 });
  });

  it("expires quiet-window receipts when the client advances the refresh key", async () => {
    const t = await seedFounder();
    const firstAsOf = Date.now() - (10 * 60 * 1000);
    await seedReceipts(t, "session-quiet-window", [{
      at: firstAsOf - (14 * 60 * 1000),
      routerMode: "shadow",
      canaryEnrolled: false,
      deterministicModel: "d4f",
      selectedModel: "d4f",
      semanticRecommendation: { status: "ok", latencyMs: 25 },
    }]);

    const now = vi.spyOn(Date, "now").mockReturnValue(firstAsOf);
    try {
      const initial = await t.query(api.admin.router.summary, {
        windowMs: 15 * 60 * 1000,
        refreshKey: 1,
      });
      expect(initial.generatedAt).toBe(firstAsOf);
      expect(initial.metrics.total).toBe(1);

      now.mockReturnValue(firstAsOf + (2 * 60 * 1000));
      const advanced = await t.query(api.admin.router.summary, {
        windowMs: 15 * 60 * 1000,
        refreshKey: 2,
      });
      expect(advanced.generatedAt).toBe(firstAsOf + (2 * 60 * 1000));
      expect(advanced.metrics.total).toBe(0);
      expect(advanced.status).toBe("waiting");
    } finally {
      now.mockRestore();
    }
  });

  it("fails closed instead of presenting rates as authoritative when the hard cap is exceeded", async () => {
    const t = await seedFounder();
    const now = Date.now();
    await seedReceipts(t, "session-cap", [0, 1, 2].map((offset) => ({
      at: now - offset,
      routerMode: "shadow",
      canaryEnrolled: false,
      deterministicModel: "d4f",
      selectedModel: "d4f",
      semanticRecommendation: {
        status: offset === 0 ? "error" : "ok",
        error: offset === 0 ? "semantic-router-timeout" : undefined,
        latencyMs: 50,
      },
    })));

    const result = await t.query(api.admin.router.summary, {
      windowMs: 15 * 60 * 1000,
      receiptLimit: 2,
    });
    expect(result).toMatchObject({
      scannedReceipts: 2,
      receiptLimit: 2,
      truncated: true,
      authoritative: false,
      status: "critical",
    });
    expect(result.metrics.authoritative).toBe(false);
    expect(result.alerts).toContainEqual(expect.objectContaining({
      name: "receipt-window-truncated",
      severity: "critical",
    }));
    expect(result.alerts.map((item) => item.name)).not.toContain("router-availability");
    expect(result.alerts.map((item) => item.name)).not.toContain("router-timeouts");
  });

  it("alerts only below the 99.5% router availability launch threshold", async () => {
    const atThreshold = await seedFounder("router-availability-at-threshold");
    const now = Date.now();
    await seedReceipts(atThreshold, "session-availability-threshold", [
      ...Array.from({ length: 199 }, (_, offset) => ({
        at: now - offset,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "ok", latencyMs: 25 },
      })),
      {
        at: now - 199,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "error", error: "semantic-router-error", latencyMs: 25 },
      },
    ]);

    const exact = await atThreshold.query(api.admin.router.summary, {
      windowMs: 15 * 60 * 1000,
    });
    expect(exact.metrics.availability).toBe(0.995);
    expect(exact.alerts.map((item) => item.name)).not.toContain("router-availability");

    const belowThreshold = await seedFounder("router-availability-below-threshold");
    await seedReceipts(belowThreshold, "session-availability-below", [
      ...Array.from({ length: 198 }, (_, offset) => ({
        at: now - offset,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "ok", latencyMs: 25 },
      })),
      {
        at: now - 198,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "error", error: "semantic-router-error", latencyMs: 25 },
      },
    ]);

    const below = await belowThreshold.query(api.admin.router.summary, {
      windowMs: 15 * 60 * 1000,
    });
    expect(below.metrics.availability).toBeLessThan(0.995);
    expect(below.alerts).toContainEqual(expect.objectContaining({
      name: "router-availability",
      severity: "warning",
    }));
  });

  it("alerts only above the 0.5% router timeout launch threshold", async () => {
    const atThreshold = await seedFounder("router-timeout-at-threshold");
    const now = Date.now();
    await seedReceipts(atThreshold, "session-timeout-threshold", [
      ...Array.from({ length: 199 }, (_, offset) => ({
        at: now - offset,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "ok", latencyMs: 25 },
      })),
      {
        at: now - 199,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "error", error: "semantic-router-timeout", latencyMs: 25 },
      },
    ]);

    const exact = await atThreshold.query(api.admin.router.summary, {
      windowMs: 15 * 60 * 1000,
    });
    expect(exact.metrics.timeouts / exact.metrics.total).toBe(0.005);
    expect(exact.alerts.map((item) => item.name)).not.toContain("router-timeouts");

    const aboveThreshold = await seedFounder("router-timeout-above-threshold");
    await seedReceipts(aboveThreshold, "session-timeout-above", [
      ...Array.from({ length: 198 }, (_, offset) => ({
        at: now - offset,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "ok", latencyMs: 25 },
      })),
      {
        at: now - 198,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "error", error: "semantic-router-timeout", latencyMs: 25 },
      },
    ]);

    const above = await aboveThreshold.query(api.admin.router.summary, {
      windowMs: 15 * 60 * 1000,
    });
    expect(above.metrics.timeouts / above.metrics.total).toBeGreaterThan(0.005);
    expect(above.alerts).toContainEqual(expect.objectContaining({
      name: "router-timeouts",
      severity: "warning",
    }));
  });

  it("makes queue latency critical only above the 180 second p95 launch threshold", async () => {
    const t = await seedFounder("router-queue-threshold");
    const now = Date.now();
    await seedReceipts(t, "session-queue-threshold", [
      {
        at: now,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "ok", latencyMs: 25 },
        queueWaitMs: 180_000,
      },
    ]);

    const exact = await t.query(api.admin.router.summary, {
      windowMs: 15 * 60 * 1000,
    });
    expect(exact.alerts).toContainEqual(expect.objectContaining({
      name: "queue-latency",
      severity: "warning",
    }));
    expect(exact.alerts).not.toContainEqual(expect.objectContaining({
      name: "queue-latency",
      severity: "critical",
    }));

    await seedReceipts(t, "session-queue-above", [
      {
        at: now,
        routerMode: "shadow",
        canaryEnrolled: false,
        semanticRecommendation: { status: "ok", latencyMs: 25 },
        queueWaitMs: 180_001,
      },
    ]);

    const above = await t.query(api.admin.router.summary, {
      windowMs: 15 * 60 * 1000,
    });
    expect(above.metrics.queueWait.p95Ms).toBe(180_001);
    expect(above.alerts).toContainEqual(expect.objectContaining({
      name: "queue-latency",
      severity: "critical",
    }));
  });
});
