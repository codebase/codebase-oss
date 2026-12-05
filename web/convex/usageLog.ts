/**
 * Convex Usage Log — Append-only build usage ledger.
 *
 * Replaces: PG usage_log table.
 */
import { query, internalMutation, internalQuery } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { OwnershipError, requireCallerExternalId } from "./authHelpers";

async function requireUsageViewer(
  ctx: QueryCtx,
  suppliedUserId?: string,
) {
  const caller = await requireCallerExternalId(ctx);
  if (suppliedUserId && suppliedUserId !== caller) {
    throw new OwnershipError(
      "caller identity does not match the supplied user id",
    );
  }
  return suppliedUserId ?? caller;
}

// ─── Append a usage log entry ───────────────────────────────────────
//
// internalMutation (B6): usage/billing records are server-authoritative. The
// browser must never reach this — a public version let any caller forge
// arbitrary userId/creditsCharged/isQaSession to fabricate spend or dodge
// charges. Only the trusted backend (credit service) appends, via internal.*.
export const usageMetadataFields = {
    sessionId: v.string(),
    model: v.string(),
    provider: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cachedInputTokens: v.optional(v.number()),
    cacheWriteInputTokens: v.optional(v.number()),
    buildType: v.string(),
    isCheapModel: v.boolean(),
    buildOutcome: v.optional(v.string()),
    scaffoldId: v.optional(v.string()),
    qaUserId: v.optional(v.string()),
    isQaSession: v.optional(v.boolean()),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    durationMs: v.optional(v.number()),
    phaseTimings: v.optional(v.array(v.any())),
    review: v.optional(v.any()),
    governor: v.optional(v.any()),
    fileCount: v.optional(v.number()),
    toolCallCount: v.optional(v.number()),
    turnCount: v.optional(v.number()),
    routing: v.optional(v.any()),
};

export const append = internalMutation({
  args: {
    userId: v.string(),
    ...usageMetadataFields,
    costMicrodollars: v.number(),
    creditsCharged: v.number(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("usageLog", {
      ...args,
      timestamp: Date.now(),
    });
  },
});

// ─── Query usage by user (paginated) ────────────────────────────────
export const queryByUser = internalQuery({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const all = await ctx.db
      .query("usageLog")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .order("desc")
      .collect();

    const offset = args.offset ?? 0;
    const limit = args.limit ?? 50;
    return all.slice(offset, offset + limit);
  },
});

// ─── Query usage by session ─────────────────────────────────────────
export const queryBySession = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("usageLog")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .collect();
  },
});

type RoutingUsageRow = {
  model?: string;
  buildOutcome?: string;
  costMicrodollars?: number;
  durationMs?: number;
  review?: {
    verdict?: string;
  };
  routing?: any;
};

export function aggregateRoutingMetrics(rows: RoutingUsageRow[]) {
  const routedRows = rows.filter((row) => row.routing);
  const attemptedRows = routedRows.filter(
    (row) => row.routing.routerMode && row.routing.routerMode !== "off",
  );
  const availableRows = attemptedRows.filter(
    (row) => row.routing.semanticRecommendation?.status === "ok",
  );
  const recommendationCounts = new Map<string, number>();
  const comparisonCounts = new Map<string, number>();
  const disagreementCounts = new Map<string, {
    route: string;
    decision: string;
    deterministicReason: string;
    phase: string;
    previousModel: string | null;
    count: number;
  }>();
  const routeTotals = new Map<string, {
    total: number;
    completed: number;
    qaReviewed: number;
    qaPassed: number;
    costMicrodollars: number;
    durationMs: number;
  }>();
  let overrides = 0;
  let fallbacks = 0;
  let recommendationComparisons = 0;
  let recommendationAgreements = 0;
  // Repair escalations: the cheap model failed QA and Pro took the repair.
  // Whether that segment is billed to the user or absorbed is a pricing
  // decision; these numbers are what the decision needs.
  const escalations = { builds: 0, succeeded: 0, repairInputTokens: 0, repairOutputTokens: 0 };

  const cohortTotals = {
    canary: { total: 0, completed: 0, costMicrodollars: 0, durationMs: 0 },
    control: { total: 0, completed: 0, costMicrodollars: 0, durationMs: 0 },
  };

  for (const row of routedRows) {
    const routing = row.routing;
    if (routing.recoveryEscalation?.toModel) {
      escalations.builds += 1;
      if (row.buildOutcome === "success") escalations.succeeded += 1;
      const segment = routing.tokensByModel?.[routing.recoveryEscalation.toModel];
      if (segment) {
        escalations.repairInputTokens += Number(segment.input) || 0;
        escalations.repairOutputTokens += Number(segment.output) || 0;
      }
    }
    const recommended = routing.recommendedModel
      || routing.semanticRecommendation?.model;
    if (recommended) {
      recommendationCounts.set(
        recommended,
        (recommendationCounts.get(recommended) ?? 0) + 1,
      );
    }
    if (
      routing.semanticRecommendation?.status === "ok"
      && recommended
      && routing.selectedModel
    ) {
      recommendationComparisons += 1;
      if (recommended === routing.selectedModel) recommendationAgreements += 1;
      const comparison = `${recommended} -> ${routing.selectedModel}`;
      comparisonCounts.set(
        comparison,
        (comparisonCounts.get(comparison) ?? 0) + 1,
      );
      if (recommended !== routing.selectedModel) {
        const decision = routing.semanticRecommendation?.decision ?? "unknown";
        const deterministicReason = routing.deterministicReason
          ?? routing.reason
          ?? "unknown";
        const phase = routing.phase ?? "unknown";
        const previousModel = routing.previousModel ?? null;
        const key = JSON.stringify([
          comparison,
          decision,
          deterministicReason,
          phase,
          previousModel,
        ]);
        const existing = disagreementCounts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          disagreementCounts.set(key, {
            route: comparison,
            decision,
            deterministicReason,
            phase,
            previousModel,
            count: 1,
          });
        }
      }
    }
    if (
      routing.policyOverrideReason
      && !["shadow-only", "router-error"].includes(routing.policyOverrideReason)
    ) overrides += 1;
    if (
      routing.providerFallback
      || (routing.actualModel && routing.selectedModel
        && routing.actualModel !== routing.selectedModel)
    ) fallbacks += 1;

    const model = routing.actualModel || row.model || "unknown";
    const totals = routeTotals.get(model) ?? {
      total: 0,
      completed: 0,
      qaReviewed: 0,
      qaPassed: 0,
      costMicrodollars: 0,
      durationMs: 0,
    };
    totals.total += 1;
    if (row.buildOutcome === "success") totals.completed += 1;
    const qaVerdict = row.review?.verdict?.toUpperCase()
      || row.routing?.qaResult?.toUpperCase();
    if (["PASS", "PARTIAL", "FAIL"].includes(qaVerdict ?? "")) totals.qaReviewed += 1;
    if (qaVerdict === "PASS") totals.qaPassed += 1;
    totals.costMicrodollars += row.costMicrodollars ?? 0;
    totals.durationMs += row.durationMs ?? 0;
    routeTotals.set(model, totals);

    const cohort = routing.canaryEnrolled ? cohortTotals.canary : cohortTotals.control;
    cohort.total += 1;
    if (row.buildOutcome === "success") cohort.completed += 1;
    cohort.costMicrodollars += row.costMicrodollars ?? 0;
    cohort.durationMs += row.durationMs ?? 0;
  }

  const withRates = (value: typeof cohortTotals.canary) => ({
    ...value,
    completionRate: value.total ? value.completed / value.total : 0,
    averageCostMicrodollars: value.total
      ? Math.round(value.costMicrodollars / value.total)
      : 0,
    averageDurationMs: value.total ? Math.round(value.durationMs / value.total) : 0,
  });

  return {
    total: routedRows.length,
    routerAttempts: attemptedRows.length,
    routerAvailable: availableRows.length,
    routerAvailability: attemptedRows.length
      ? availableRows.length / attemptedRows.length
      : null,
    overrideCount: overrides,
    overrideRate: availableRows.length ? overrides / availableRows.length : 0,
    fallbackCount: fallbacks,
    fallbackRate: routedRows.length ? fallbacks / routedRows.length : 0,
    escalations: {
      ...escalations,
      rate: routedRows.length ? escalations.builds / routedRows.length : 0,
      successRate: escalations.builds ? escalations.succeeded / escalations.builds : null,
    },
    recommendationComparisons,
    recommendationAgreements,
    recommendationAgreementRate: recommendationComparisons
      ? recommendationAgreements / recommendationComparisons
      : null,
    recommendationSelectionMatrix: Array.from(comparisonCounts.entries())
      .map(([route, count]) => ({ route, count }))
      .sort((a, b) => b.count - a.count || a.route.localeCompare(b.route)),
    recommendationDisagreements: Array.from(disagreementCounts.values())
      .sort((a, b) => b.count - a.count
        || a.route.localeCompare(b.route)
        || a.deterministicReason.localeCompare(b.deterministicReason)),
    recommendations: Array.from(recommendationCounts.entries())
      .map(([model, count]) => ({ model, count }))
      .sort((a, b) => b.count - a.count),
    byModel: Array.from(routeTotals.entries())
      .map(([model, totals]) => ({
        model,
        ...totals,
        completionRate: totals.total ? totals.completed / totals.total : 0,
        qaPassRate: totals.qaReviewed
          ? totals.qaPassed / totals.qaReviewed
          : null,
        averageCostMicrodollars: totals.total
          ? Math.round(totals.costMicrodollars / totals.total)
          : 0,
        averageDurationMs: totals.total
          ? Math.round(totals.durationMs / totals.total)
          : 0,
      }))
      .sort((a, b) => b.total - a.total),
    cohorts: {
      canary: withRates(cohortTotals.canary),
      control: withRates(cohortTotals.control),
    },
  };
}

export const routingMetrics = internalQuery({
  args: {
    windowMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const since = Date.now() - (args.windowMs ?? 24 * 60 * 60 * 1000);
    const rows = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", since))
      .collect();
    return aggregateRoutingMetrics(rows);
  },
});

// ─── Build success-rate aggregation (Q-30) ──────────────────────────
//
// Returns success rates grouped by model and by scaffold/template
// over a sliding window. A row counts as succeeded when
// `buildOutcome === "success"` (the value emitted by
// evaluateBuildOutcome per feature-workspace-turns.md). Rows missing `scaffoldId` are
// grouped under the literal key "unknown". `model`/`template` args narrow
// the window for drill-down (matched against the same normalized values
// the aggregator uses, so "unknown" works as an explicit filter).
export const successRate = internalQuery({
  args: {
    sinceMs: v.optional(v.number()),
    windowMs: v.optional(v.number()),
    model: v.optional(v.string()),
    template: v.optional(v.string()),
    /** When true, also aggregate the previous window of equal length for comparison. */
    compare: v.optional(v.boolean()),
    /** When true, drop rows where isQaSession is truthy. */
    excludeQa: v.optional(v.boolean()),
    /** When true, keep only rows where isQaSession is truthy. Mutually exclusive with excludeQa — caller is expected to pick one. */
    qaOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const windowMs = args.windowMs ?? 7 * 24 * 60 * 60 * 1000;
    // Fetch twice the window when comparing so the prior period is on hand
    // without a second scan. sinceMs, if provided, still pins the start.
    const fetchSince = args.compare
      ? now - 2 * windowMs
      : (args.sinceMs ?? now - windowMs);
    const rows = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", fetchSince))
      .collect();
    return aggregateSuccessRate(rows, {
      model: args.model,
      template: args.template,
      now,
      windowMs,
      compare: args.compare,
      excludeQa: args.excludeQa,
      qaOnly: args.qaOnly,
    });
  },
});

// ─── Recent failures (Q-30 drill-down) ──────────────────────────────
// Returns the most recent non-success usageLog rows for a given
// (model, template) pair so operators can jump from the aggregate
// dashboard to the individual session logs that caused the dip.
export const recentFailures = internalQuery({
  args: {
    model: v.optional(v.string()),
    template: v.optional(v.string()),
    windowMs: v.optional(v.number()),
    limit: v.optional(v.number()),
    excludeQa: v.optional(v.boolean()),
    qaOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const windowMs = args.windowMs ?? 7 * 24 * 60 * 60 * 1000;
    const since = Date.now() - windowMs;
    const limit = Math.max(1, Math.min(args.limit ?? 20, 100));
    const rows = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", since))
      .collect();
    const filtered = rows.filter((r) => {
      if (r.buildOutcome === "success" || r.buildOutcome === undefined) return false;
      if (args.model && (r.model ?? "unknown") !== args.model) return false;
      if (args.template && (r.scaffoldId ?? "unknown") !== args.template) return false;
      if (args.excludeQa && r.isQaSession) return false;
      if (args.qaOnly && !r.isQaSession) return false;
      return true;
    });
    filtered.sort((a, b) => b.timestamp - a.timestamp);
    return filtered.slice(0, limit).map((r) => ({
      timestamp: r.timestamp,
      sessionId: r.sessionId,
      userId: r.userId,
      model: r.model ?? "unknown",
      template: r.scaffoldId ?? "unknown",
      outcome: r.buildOutcome ?? "unknown",
      costMicrodollars: r.costMicrodollars,
      isQaSession: r.isQaSession ?? false,
    }));
  },
});

// Outcome strings emitted by evaluateBuildOutcome. Kept as a literal union so
// the dashboard knows every bucket it might render — a new outcome added
// upstream without updating this list falls into "other" and is visible.
export const KNOWN_OUTCOMES = [
  "success",
  "qa_failed",
  "failed",
  "rolled_back",
  "aborted",
] as const;

// Pure aggregator — exported so route + unit tests can call it
// without standing up a Convex runtime.
export function aggregateSuccessRate(
  rows: Array<{
    model?: string;
    scaffoldId?: string;
    buildOutcome?: string;
    timestamp?: number;
    costMicrodollars?: number;
    inputTokens?: number;
    outputTokens?: number;
    isQaSession?: boolean;
  }>,
  opts: {
    model?: string;
    template?: string;
    now?: number;
    windowMs?: number;
    /** Number of daily buckets to produce (default 7). */
    dailyBuckets?: number;
    /** When true, split rows into current + previous windows and return both. */
    compare?: boolean;
    /** Drop rows where isQaSession is truthy. */
    excludeQa?: boolean;
    /** Keep only rows where isQaSession is truthy. Mutually exclusive with excludeQa. */
    qaOnly?: boolean;
  } = {},
) {
  // Only restrict by timestamp when comparing — non-compare callers pass
  // rows that are already window-scoped, and many tests omit timestamps.
  const now = opts.now ?? Date.now();
  const windowMs = opts.windowMs ?? 7 * 24 * 60 * 60 * 1000;
  const currentSince = now - windowMs;
  const previousSince = now - 2 * windowMs;
  const currentRows = opts.compare
    ? rows.filter((r) => typeof r.timestamp === "number" && r.timestamp >= currentSince)
    : rows;
  const previousRows = opts.compare
    ? rows.filter(
        (r) =>
          typeof r.timestamp === "number" &&
          r.timestamp >= previousSince &&
          r.timestamp < currentSince,
      )
    : [];

  // QA segmentation is applied before the model/template filters so the
  // share computations match what the user expects ("this is my production
  // rate" rather than "this is QA-polluted" by default).
  const rowMatches = (row: typeof currentRows[number]) => {
    if (opts.excludeQa && row.isQaSession) return false;
    if (opts.qaOnly && !row.isQaSession) return false;
    if (opts.model && (row.model ?? "unknown") !== opts.model) return false;
    if (opts.template && (row.scaffoldId ?? "unknown") !== opts.template) return false;
    return true;
  };
  const filtered = currentRows.filter(rowMatches);

  type Totals = {
    total: number;
    succeeded: number;
    costMicrodollars: number;
    inputTokens: number;
    outputTokens: number;
  };
  const emptyTotals = (): Totals => ({
    total: 0,
    succeeded: 0,
    costMicrodollars: 0,
    inputTokens: 0,
    outputTokens: 0,
  });

  const byModel = new Map<string, Totals>();
  const byTemplate = new Map<string, Totals>();
  const byOutcome = new Map<string, number>();
  let totalCost = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  const accumulate = (acc: Totals, row: typeof currentRows[number]) => {
    acc.total += 1;
    if (row.buildOutcome === "success") acc.succeeded += 1;
    acc.costMicrodollars += row.costMicrodollars ?? 0;
    acc.inputTokens += row.inputTokens ?? 0;
    acc.outputTokens += row.outputTokens ?? 0;
  };

  for (const row of filtered) {
    const model = row.model ?? "unknown";
    const template = row.scaffoldId ?? "unknown";
    const outcome = row.buildOutcome ?? "unknown";
    const m = byModel.get(model) ?? emptyTotals();
    accumulate(m, row);
    byModel.set(model, m);
    const t = byTemplate.get(template) ?? emptyTotals();
    accumulate(t, row);
    byTemplate.set(template, t);
    byOutcome.set(outcome, (byOutcome.get(outcome) ?? 0) + 1);
    totalCost += row.costMicrodollars ?? 0;
    totalInputTokens += row.inputTokens ?? 0;
    totalOutputTokens += row.outputTokens ?? 0;
  }
  const toArr = (map: Map<string, Totals>, key: "model" | "template") =>
    Array.from(map.entries())
      .map(([name, v]) => ({
        [key]: name,
        total: v.total,
        succeeded: v.succeeded,
        rate: v.total === 0 ? 0 : v.succeeded / v.total,
        costMicrodollars: v.costMicrodollars,
        inputTokens: v.inputTokens,
        outputTokens: v.outputTokens,
        // cost-per-successful-build — ∞ when no successes so the UI can show
        // "—" instead of a divide-by-zero NaN
        costPerSuccessMicrodollars:
          v.succeeded === 0 ? null : Math.round(v.costMicrodollars / v.succeeded),
      }))
      .sort((a, b) => b.total - a.total);

  const outcomes = Array.from(byOutcome.entries())
    .map(([outcome, count]) => ({
      outcome,
      count,
      share: filtered.length === 0 ? 0 : count / filtered.length,
    }))
    .sort((a, b) => b.count - a.count);

  const total = filtered.length;
  const succeeded = filtered.reduce(
    (acc, r) => acc + (r.buildOutcome === "success" ? 1 : 0),
    0,
  );
  const rate = total === 0 ? 0 : succeeded / total;

  // Previous-period summary — only totals/rate, no breakdown. Same filters
  // apply so "sonnet 7d vs the 7 days before" compares like-to-like.
  let previous: {
    total: number;
    succeeded: number;
    rate: number;
    deltaPp: number | null;
  } | null = null;
  if (opts.compare) {
    const prevFiltered = previousRows.filter(rowMatches);
    const prevTotal = prevFiltered.length;
    const prevSucc = prevFiltered.reduce(
      (acc, r) => acc + (r.buildOutcome === "success" ? 1 : 0),
      0,
    );
    const prevRate = prevTotal === 0 ? 0 : prevSucc / prevTotal;
    // deltaPp is percentage-point change in rate. Null when either side has
    // no data so the UI shows "—" instead of a meaningless "+100pp".
    const deltaPp =
      total === 0 || prevTotal === 0 ? null : (rate - prevRate) * 100;
    previous = { total: prevTotal, succeeded: prevSucc, rate: prevRate, deltaPp };
  }

  const costPerSuccessMicrodollars =
    succeeded === 0 ? null : Math.round(totalCost / succeeded);

  return {
    byModel: toArr(byModel, "model") as Array<{
      model: string;
      total: number;
      succeeded: number;
      rate: number;
      costMicrodollars: number;
      inputTokens: number;
      outputTokens: number;
      costPerSuccessMicrodollars: number | null;
    }>,
    byTemplate: toArr(byTemplate, "template") as Array<{
      template: string;
      total: number;
      succeeded: number;
      rate: number;
      costMicrodollars: number;
      inputTokens: number;
      outputTokens: number;
      costPerSuccessMicrodollars: number | null;
    }>,
    byOutcome: outcomes,
    daily: bucketDaily(filtered, opts),
    offenders: topFailureOffenders(filtered),
    total,
    succeeded,
    rate,
    totals: {
      costMicrodollars: totalCost,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      costPerSuccessMicrodollars,
    },
    previous,
    filter: {
      model: opts.model ?? null,
      template: opts.template ?? null,
      excludeQa: opts.excludeQa ?? false,
      qaOnly: opts.qaOnly ?? false,
    },
  };
}

// Bucket rows into per-day success/total counts covering the full window so
// the UI always gets a fixed-length series (empty days become zero-total
// points instead of holes the renderer has to stitch around).
// Each bucket also carries a per-outcome breakdown so the UI can render a
// stacked series without a second pass over the rows.
export type DailyBucket = {
  date: string;
  total: number;
  succeeded: number;
  rate: number;
  outcomes: Record<string, number>;
};

export function bucketDaily(
  rows: Array<{ buildOutcome?: string; timestamp?: number }>,
  opts: { now?: number; windowMs?: number; dailyBuckets?: number } = {},
): DailyBucket[] {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const now = opts.now ?? Date.now();
  const requested = opts.dailyBuckets ?? (opts.windowMs ? Math.ceil(opts.windowMs / DAY_MS) : 7);
  const bucketCount = Math.max(1, Math.min(requested, 90));
  const windowStart = now - bucketCount * DAY_MS;

  const keyFor = (ts: number) => new Date(ts).toISOString().slice(0, 10);
  const byDay = new Map<
    string,
    { total: number; succeeded: number; outcomes: Record<string, number> }
  >();
  for (let i = 0; i < bucketCount; i += 1) {
    const key = keyFor(now - (bucketCount - 1 - i) * DAY_MS);
    byDay.set(key, { total: 0, succeeded: 0, outcomes: {} });
  }
  for (const row of rows) {
    const ts = row.timestamp;
    if (typeof ts !== "number" || ts < windowStart || ts > now) continue;
    const key = keyFor(ts);
    const bucket = byDay.get(key);
    if (!bucket) continue;
    bucket.total += 1;
    const outcome = row.buildOutcome ?? "unknown";
    bucket.outcomes[outcome] = (bucket.outcomes[outcome] ?? 0) + 1;
    if (outcome === "success") bucket.succeeded += 1;
  }
  return Array.from(byDay.entries()).map(([date, v]) => ({
    date,
    total: v.total,
    succeeded: v.succeeded,
    rate: v.total === 0 ? 0 : v.succeeded / v.total,
    outcomes: v.outcomes,
  }));
}

// Identify model×template hotspots — pairs with the lowest success rate
// that also clear a minimum-volume floor. Anything below `minTotal` is
// filtered out so a single three-build scaffold doesn't pose as a crisis.
export type FailureOffender = {
  model: string;
  template: string;
  total: number;
  succeeded: number;
  rate: number;
};

export function topFailureOffenders(
  rows: Array<{ model?: string; scaffoldId?: string; buildOutcome?: string }>,
  opts: { minTotal?: number; limit?: number } = {},
): FailureOffender[] {
  const minTotal = opts.minTotal ?? 5;
  const limit = opts.limit ?? 5;
  const byPair = new Map<string, FailureOffender>();
  for (const row of rows) {
    const model = row.model ?? "unknown";
    const template = row.scaffoldId ?? "unknown";
    const key = `${model}|${template}`;
    const entry =
      byPair.get(key) ?? { model, template, total: 0, succeeded: 0, rate: 0 };
    entry.total += 1;
    if (row.buildOutcome === "success") entry.succeeded += 1;
    byPair.set(key, entry);
  }
  return Array.from(byPair.values())
    .filter((e) => e.total >= minTotal && e.succeeded < e.total)
    .map((e) => ({ ...e, rate: e.succeeded / e.total }))
    .sort((a, b) => {
      // Lowest rate first; ties broken by larger total so bigger problems lead.
      if (a.rate !== b.rate) return a.rate - b.rate;
      return b.total - a.total;
    })
    .slice(0, limit);
}

// The dashboard reads are browser-reachable and ran .collect() over every
// usage row an account ever wrote; a heavy account crossed Convex's read
// limit and the settings page broke. Each now reads a bounded time range.
const MAX_DAILY_WINDOW_DAYS = 90;
const INVOICE_WINDOW_DAYS = 365;

async function usageSince(ctx: any, userId: string, since: number) {
  return await ctx.db
    .query("usageLog")
    .withIndex("by_userId_timestamp", (q: any) => q.eq("userId", userId).gte("timestamp", since))
    .collect();
}

// ─── Daily usage breakdown for billing dashboard charts ─────────────
// Buckets usage by calendar day and by model over a sliding window for the
// authenticated caller. Platform-wide ops views must go through internal.*
export const dailyUsage = query({
  args: {
    userId: v.optional(v.string()),
    windowDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const days = Math.min(Math.max(args.windowDays ?? 30, 1), MAX_DAILY_WINDOW_DAYS);
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const uid = await requireUsageViewer(ctx, args.userId);
    const filtered = await usageSince(ctx, uid, since);

    // Daily buckets
    const byDay = new Map<string, { tokens: number; cost: number; builds: number }>();
    // Per-model totals
    const byModel = new Map<string, { inputTokens: number; outputTokens: number; cost: number; builds: number }>();

    for (const r of filtered) {
      const day = new Date(r.timestamp).toISOString().split("T")[0] as string;
      const d = byDay.get(day) ?? { tokens: 0, cost: 0, builds: 0 };
      d.tokens += r.inputTokens + r.outputTokens;
      d.cost += r.costMicrodollars;
      d.builds += 1;
      byDay.set(day, d);

      const model = r.model ?? "unknown";
      const m = byModel.get(model) ?? { inputTokens: 0, outputTokens: 0, cost: 0, builds: 0 };
      m.inputTokens += r.inputTokens;
      m.outputTokens += r.outputTokens;
      m.cost += r.costMicrodollars;
      m.builds += 1;
      byModel.set(model, m);
    }

    const daily = Array.from(byDay.entries())
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const models = Array.from(byModel.entries())
      .map(([model, v]) => ({ model, ...v }))
      .sort((a, b) => b.cost - a.cost);

    return { daily, models, totalBuilds: filtered.length };
  },
});

// ─── Monthly invoice summaries (last 12 months) ─────────────────────
// Aggregates the authenticated caller's usage into calendar-month buckets for
// the invoice table.
export const monthlyInvoices = query({
  args: { userId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const uid = await requireUsageViewer(ctx, args.userId);
    const rows = await usageSince(ctx, uid, Date.now() - INVOICE_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const byMonth = new Map<string, {
      tokens: number; cost: number; builds: number;
      successCount: number; failedCount: number;
      models: Set<string>;
      firstTs: number; lastTs: number;
    }>();

    for (const r of rows) {
      const month = new Date(r.timestamp).toISOString().slice(0, 7);
      const m = byMonth.get(month) ?? {
        tokens: 0, cost: 0, builds: 0,
        successCount: 0, failedCount: 0,
        models: new Set<string>(), firstTs: r.timestamp, lastTs: r.timestamp,
      };
      m.tokens += r.inputTokens + r.outputTokens;
      m.cost += r.costMicrodollars;
      m.builds += 1;
      if (r.buildOutcome === "success") m.successCount += 1;
      else if (r.buildOutcome) m.failedCount += 1;
      m.models.add(r.model);
      if (r.timestamp < m.firstTs) m.firstTs = r.timestamp;
      if (r.timestamp > m.lastTs) m.lastTs = r.timestamp;
      byMonth.set(month, m);
    }

    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    return Array.from(byMonth.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([period, d]) => ({
        period,
        tokens: d.tokens,
        cost: d.cost,
        builds: d.builds,
        successCount: d.successCount,
        failedCount: d.failedCount,
        modelCount: d.models.size,
        isCurrent: period === currentMonth,
        firstTs: d.firstTs,
        lastTs: d.lastTs,
      }));
  },
});

// ─── Get aggregate stats for the authenticated caller (last 12 months) ─
export const getUserStats = query({
  args: { userId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const uid = await requireUsageViewer(ctx, args.userId);
    const entries = await usageSince(ctx, uid, Date.now() - INVOICE_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    let totalTokens = 0;
    let totalCost = 0;
    let totalCredits = 0;
    let buildCount = 0;

    for (const entry of entries) {
      totalTokens += entry.inputTokens + entry.outputTokens;
      totalCost += entry.costMicrodollars;
      totalCredits += entry.creditsCharged;
      buildCount++;
    }

    return { totalTokens, totalCostMicrodollars: totalCost, totalCredits, buildCount };
  },
});

// ─── Platform-wide aggregate stats for trusted server callers ───────
export const getPlatformStats = internalQuery({
  args: {},
  handler: async (ctx) => {
    const entries = await ctx.db.query("usageLog").collect();

    let totalTokens = 0;
    let totalCost = 0;
    let totalCredits = 0;
    let buildCount = 0;

    for (const entry of entries) {
      totalTokens += entry.inputTokens + entry.outputTokens;
      totalCost += entry.costMicrodollars;
      totalCredits += entry.creditsCharged;
      buildCount++;
    }

    return { totalTokens, totalCostMicrodollars: totalCost, totalCredits, buildCount };
  },
});
