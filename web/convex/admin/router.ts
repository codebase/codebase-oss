import { query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./auth";

const HOUR = 60 * 60 * 1000;
const DEFAULT_WINDOW_MS = 24 * HOUR;
const MIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_WINDOW_MS = 30 * 24 * HOUR;
const MAX_RECEIPT_LIMIT = 5_000;
const RECENT_RECEIPT_LIMIT = 100;
const TRAFFIC_CLASSES = ["all", "organic", "qa"] as const;

type Severity = "warning" | "critical";

function finiteNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index] ?? null;
}

function latencySummary(values: number[]) {
  return {
    samples: values.length,
    p50Ms: percentile(values, 0.5),
    p95Ms: percentile(values, 0.95),
    maxMs: values.length ? Math.max(...values) : null,
  };
}

function increment(target: Record<string, number>, key: unknown) {
  const normalized = String(key ?? "").trim();
  if (!normalized) return;
  target[normalized] = (target[normalized] ?? 0) + 1;
}

function alert(name: string, severity: Severity, message: string) {
  return { name, severity, message };
}

function buildAlerts(metrics: any) {
  const alerts: Array<ReturnType<typeof alert>> = [];
  if (metrics.invariantViolations > 0) {
    alerts.push(alert(
      "shadow-invariant",
      "critical",
      `${metrics.invariantViolations} shadow receipt(s) enrolled or applied semantic routing.`,
    ));
  }
  if (metrics.malformed > 0) {
    alerts.push(alert(
      "malformed-recommendation",
      "critical",
      `${metrics.malformed} malformed semantic recommendation(s) observed.`,
    ));
  }
  if (!metrics.authoritative) {
    alerts.push(alert(
      "receipt-window-truncated",
      "critical",
      `Selected window exceeded the ${metrics.receiptLimit}-receipt safety cap; rate and latency alerts are disabled until the window is narrowed.`,
    ));
    return alerts;
  }
  if (metrics.total > 0) {
    const errorRate = metrics.errors / metrics.total;
    const timeoutRate = metrics.timeouts / metrics.total;
    if (metrics.availability < 0.99 || errorRate > 0.01) {
      alerts.push(alert(
        "router-availability",
        "critical",
        `Availability ${(metrics.availability * 100).toFixed(2)}%; error rate ${(errorRate * 100).toFixed(2)}%.`,
      ));
    } else if (metrics.availability < 0.995 || errorRate > 0.005) {
      alerts.push(alert(
        "router-availability",
        "warning",
        `Availability ${(metrics.availability * 100).toFixed(2)}%; error rate ${(errorRate * 100).toFixed(2)}%.`,
      ));
    }
    if (timeoutRate > 0.005) {
      alerts.push(alert(
        "router-timeouts",
        timeoutRate > 0.01 ? "critical" : "warning",
        `Timeout rate ${(timeoutRate * 100).toFixed(2)}%.`,
      ));
    }
  }
  if ((metrics.semanticLatency.p95Ms ?? 0) >= 1500) {
    alerts.push(alert("router-latency", "critical", `Router p95 is ${metrics.semanticLatency.p95Ms}ms.`));
  } else if ((metrics.semanticLatency.p95Ms ?? 0) > 750) {
    alerts.push(alert("router-latency", "warning", `Router p95 is ${metrics.semanticLatency.p95Ms}ms.`));
  }
  if ((metrics.queueWait.maxMs ?? 0) > 300_000 || (metrics.queueWait.p95Ms ?? 0) > 180_000) {
    alerts.push(alert("queue-latency", "critical", `Queue p95/max is ${metrics.queueWait.p95Ms ?? 0}/${metrics.queueWait.maxMs ?? 0}ms.`));
  } else if ((metrics.queueWait.p95Ms ?? 0) > 60_000) {
    alerts.push(alert("queue-latency", "warning", `Queue p95 is ${metrics.queueWait.p95Ms}ms.`));
  }
  if ((metrics.buildExecution.p95Ms ?? 0) > 900_000) {
    alerts.push(alert("build-latency", "critical", `Build execution p95 is ${metrics.buildExecution.p95Ms}ms.`));
  } else if ((metrics.buildExecution.p95Ms ?? 0) > 600_000) {
    alerts.push(alert("build-latency", "warning", `Build execution p95 is ${metrics.buildExecution.p95Ms}ms.`));
  }
  if (metrics.total > 0 && metrics.capacityOverflows / metrics.total > 0.2) {
    alerts.push(alert(
      "capacity-overflow",
      "warning",
      `${((metrics.capacityOverflows / metrics.total) * 100).toFixed(1)}% of receipts overflowed model capacity.`,
    ));
  }
  return alerts;
}

export const summary = query({
  args: {
    callerExternalId: v.optional(v.string()),
    windowMs: v.optional(v.number()),
    receiptLimit: v.optional(v.number()),
    refreshKey: v.optional(v.number()),
    trafficClass: v.optional(v.union(
      v.literal("all"),
      v.literal("organic"),
      v.literal("qa"),
    )),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const parsedWindow = Number(args.windowMs ?? DEFAULT_WINDOW_MS);
    const requestedWindow = Number.isFinite(parsedWindow)
      ? parsedWindow
      : DEFAULT_WINDOW_MS;
    const windowMs = Math.min(MAX_WINDOW_MS, Math.max(MIN_WINDOW_MS, requestedWindow));
    // refreshKey intentionally participates only in the Convex query identity.
    // The server clock remains authoritative for the selected time window.
    const now = Date.now();
    const cutoff = now - windowMs;
    const parsedLimit = Number(args.receiptLimit ?? MAX_RECEIPT_LIMIT);
    const receiptLimit = Math.min(
      MAX_RECEIPT_LIMIT,
      Math.max(1, Number.isFinite(parsedLimit) ? Math.floor(parsedLimit) : MAX_RECEIPT_LIMIT),
    );
    const trafficClass = TRAFFIC_CLASSES.includes(args.trafficClass ?? "all")
      ? (args.trafficClass ?? "all")
      : "all";
    const matchingReceipts = trafficClass === "all"
      ? await ctx.db
        .query("routingReceipts")
        .withIndex("by_at", (q) => q.gte("at", cutoff).lte("at", now))
        .order("desc")
        .take(receiptLimit + 1)
      : await ctx.db
        .query("routingReceipts")
        .withIndex("by_trafficClass_at", (q) => q
          .eq("trafficClass", trafficClass)
          .gte("at", cutoff)
          .lte("at", now))
        .order("desc")
        .take(receiptLimit + 1);
    const truncated = matchingReceipts.length > receiptLimit;
    const receipts = matchingReceipts.slice(0, receiptLimit);

    const semanticLatencies: number[] = [];
    const queueWaits: number[] = [];
    const buildExecutions: number[] = [];
    const byDeterministicModel: Record<string, number> = {};
    const byRecommendedModel: Record<string, number> = {};
    const byActualModel: Record<string, number> = {};
    const modelPerformance = new Map<string, {
      total: number;
      initial: number;
      followUp: number;
      qaPassed: number;
      qaFailed: number;
      providerFallbacks: number;
      capacityOverflows: number;
      actualModels: Record<string, number>;
      routingReasons: Record<string, number>;
      queueWaits: number[];
      buildExecutions: number[];
    }>();
    let ok = 0;
    let errors = 0;
    let timeouts = 0;
    let malformed = 0;
    let disagreements = 0;
    let invariantViolations = 0;
    let capacityOverflows = 0;
    let providerFallbacks = 0;
    let qaPassed = 0;
    let qaFailed = 0;
    let truncatedInputs = 0;
    let truncatedOk = 0;
    let truncatedDisagreements = 0;
    let fullInputs = 0;
    let fullOk = 0;
    let fullDisagreements = 0;
    let unmeasuredInputs = 0;
    let organicTraffic = 0;
    let qaTraffic = 0;
    let unknownTraffic = 0;

    for (const receipt of receipts) {
      if (receipt.trafficClass === "organic") organicTraffic += 1;
      else if (receipt.trafficClass === "qa") qaTraffic += 1;
      else unknownTraffic += 1;
      if (receipt.semanticStatus === "ok") ok += 1;
      else if (receipt.semanticStatus === "error") errors += 1;
      if (receipt.semanticError === "semantic-router-timeout") timeouts += 1;
      if (receipt.semanticError === "semantic-router-invalid-recommendation") malformed += 1;
      if (
        receipt.semanticStatus === "ok"
        && receipt.recommendedModel
        && receipt.deterministicModel
        && receipt.recommendedModel !== receipt.deterministicModel
      ) disagreements += 1;
      const disagreed = receipt.semanticStatus === "ok"
        && Boolean(receipt.recommendedModel)
        && Boolean(receipt.deterministicModel)
        && receipt.recommendedModel !== receipt.deterministicModel;
      const inputMeasured = typeof receipt.inputTruncated === "boolean"
        && finiteNumber(receipt.inputBytes) !== null;
      if (!inputMeasured) {
        unmeasuredInputs += 1;
      } else if (receipt.inputTruncated) {
        truncatedInputs += 1;
        if (receipt.semanticStatus === "ok") truncatedOk += 1;
        if (disagreed) truncatedDisagreements += 1;
      } else {
        fullInputs += 1;
        if (receipt.semanticStatus === "ok") fullOk += 1;
        if (disagreed) fullDisagreements += 1;
      }
      if (receipt.routerMode === "shadow" && (receipt.canaryEnrolled || receipt.routerApplied)) {
        invariantViolations += 1;
      }
      if (receipt.capacityOverflow) capacityOverflows += 1;
      if (receipt.providerFallback) providerFallbacks += 1;
      if (receipt.qaPassed === true) qaPassed += 1;
      if (receipt.qaPassed === false && receipt.terminalStatus) qaFailed += 1;

      const semanticLatency = finiteNumber(receipt.semanticLatencyMs);
      const queueWait = finiteNumber(receipt.queueWaitMs);
      const buildExecution = finiteNumber(receipt.buildExecutionMs);
      if (semanticLatency !== null) semanticLatencies.push(semanticLatency);
      if (queueWait !== null) queueWaits.push(queueWait);
      if (buildExecution !== null) buildExecutions.push(buildExecution);
      increment(byDeterministicModel, receipt.deterministicModel);
      increment(byRecommendedModel, receipt.recommendedModel);
      increment(byActualModel, receipt.actualModel);
      if (receipt.selectedModel) {
        let performance = modelPerformance.get(receipt.selectedModel);
        if (!performance) {
          performance = {
            total: 0,
            initial: 0,
            followUp: 0,
            qaPassed: 0,
            qaFailed: 0,
            providerFallbacks: 0,
            capacityOverflows: 0,
            actualModels: {},
            routingReasons: {},
            queueWaits: [],
            buildExecutions: [],
          };
          modelPerformance.set(receipt.selectedModel, performance);
        }
        performance.total += 1;
        if (receipt.phase === "initial") performance.initial += 1;
        if (receipt.phase === "follow-up") performance.followUp += 1;
        if (receipt.qaPassed === true) performance.qaPassed += 1;
        if (receipt.qaPassed === false && receipt.terminalStatus) performance.qaFailed += 1;
        if (receipt.providerFallback) performance.providerFallbacks += 1;
        if (receipt.capacityOverflow) performance.capacityOverflows += 1;
        increment(performance.actualModels, receipt.actualModel);
        increment(performance.routingReasons, receipt.routingReason);
        if (queueWait !== null) performance.queueWaits.push(queueWait);
        if (buildExecution !== null) performance.buildExecutions.push(buildExecution);
      }
    }

    const total = receipts.length;
    const metrics = {
      authoritative: !truncated,
      receiptLimit,
      total,
      ok,
      errors,
      availability: total > 0 ? ok / total : 0,
      timeouts,
      malformed,
      disagreements,
      invariantViolations,
      capacityOverflows,
      providerFallbacks,
      qaPassed,
      qaFailed,
      inputCohorts: {
        truncated: {
          total: truncatedInputs,
          ok: truncatedOk,
          disagreements: truncatedDisagreements,
        },
        full: {
          total: fullInputs,
          ok: fullOk,
          disagreements: fullDisagreements,
        },
        unmeasured: unmeasuredInputs,
      },
      trafficCohorts: {
        organic: organicTraffic,
        qa: qaTraffic,
        unknown: unknownTraffic,
      },
      semanticLatency: latencySummary(semanticLatencies),
      queueWait: latencySummary(queueWaits),
      buildExecution: latencySummary(buildExecutions),
      byDeterministicModel,
      byRecommendedModel,
      byActualModel,
      modelPerformance: [...modelPerformance.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([selectedModel, performance]) => ({
          selectedModel,
          total: performance.total,
          initial: performance.initial,
          followUp: performance.followUp,
          qaPassed: performance.qaPassed,
          qaFailed: performance.qaFailed,
          providerFallbacks: performance.providerFallbacks,
          capacityOverflows: performance.capacityOverflows,
          actualModels: performance.actualModels,
          routingReasons: performance.routingReasons,
          queueWait: latencySummary(performance.queueWaits),
          buildExecution: latencySummary(performance.buildExecutions),
        })),
    };
    const alerts = buildAlerts(metrics);
    const status = total === 0
      ? "waiting"
      : alerts.some((item) => item.severity === "critical")
        ? "critical"
        : alerts.length > 0
          ? "warning"
          : "healthy";

    return {
      generatedAt: now,
      windowMs,
      trafficClass,
      scannedReceipts: receipts.length,
      receiptLimit,
      truncated,
      authoritative: !truncated,
      sessionCount: new Set(receipts.map((receipt) => receipt.sessionId)).size,
      status,
      alerts,
      metrics,
      recent: receipts.slice(0, RECENT_RECEIPT_LIMIT).map((receipt) => ({
        at: receipt.at,
        sessionId: receipt.sessionId,
        projectId: receipt.projectId,
        trafficClass: receipt.trafficClass ?? "unknown",
        phase: receipt.phase ?? null,
        routingReason: receipt.routingReason ?? null,
        routerMode: receipt.routerMode,
        canaryEnrolled: receipt.canaryEnrolled === true,
        deterministicModel: receipt.deterministicModel ?? null,
        recommendedModel: receipt.recommendedModel ?? null,
        selectedModel: receipt.selectedModel ?? null,
        actualModel: receipt.actualModel ?? null,
        semanticStatus: receipt.semanticStatus,
        semanticError: receipt.semanticError ?? null,
        semanticLatencyMs: finiteNumber(receipt.semanticLatencyMs),
        sourceInputBytes: finiteNumber(receipt.sourceInputBytes),
        inputBytes: finiteNumber(receipt.inputBytes),
        inputTruncated: receipt.inputTruncated === true,
        queueWaitMs: finiteNumber(receipt.queueWaitMs),
        buildExecutionMs: finiteNumber(receipt.buildExecutionMs),
        terminalStatus: receipt.terminalStatus ?? null,
        qaPassed: receipt.qaPassed ?? null,
        capacityOverflow: receipt.capacityOverflow ?? null,
        policyOverrideReason: receipt.policyOverrideReason ?? null,
      })),
    };
  },
});
