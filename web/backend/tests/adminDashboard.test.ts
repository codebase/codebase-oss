/**
 * Admin dashboard route tests (Q-30).
 *
 * Mocks Convex + the generated API and drives the Express router via
 * an ephemeral listen-on-:0 pattern (matches deployOauth.test.ts).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const mockConvexQuery = vi.fn();
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: unknown[]) => mockConvexQuery(...args),
  convexMutation: vi.fn(),
}));

const mockListTrailbaseBackends = vi.fn();
const mockStopBackend = vi.fn();
vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  TRAILBASE_ROLLING_WINDOWS: {
    daily: { label: '24h', ms: 24 * 60 * 60 * 1000 },
    weekly: { label: '7d', ms: 7 * 24 * 60 * 60 * 1000 },
    monthly: { label: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
  },
  listTrailbaseBackends: (...args: unknown[]) => mockListTrailbaseBackends(...args),
  stopBackend: (...args: unknown[]) => mockStopBackend(...args),
}));

const mockListProjects = vi.fn();
vi.mock('../services/projectService.js', () => ({
  projectService: {
    listProjects: (...args: unknown[]) => mockListProjects(...args),
  },
}));

const mockGetInferenceHealth = vi.fn();
vi.mock('../services/inferenceMetricsService.js', () => ({
  getInferenceHealth: (...args: unknown[]) => mockGetInferenceHealth(...args),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  internal: {
    usageLog: {
      successRate: 'internal.usageLog.successRate',
      recentFailures: 'internal.usageLog.recentFailures',
    },
  },
}));

// The route's getApi() uses a computed dynamic import:
//   import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))
// Vitest cannot statically intercept computed strings, so it resolves the
// module id relative to its own virtual root, yielding '/convex/_generated/api.js'.
// Register a second mock at that virtual-root id so the unit path reaches convexQuery.
vi.mock('/convex/_generated/api.js', () => ({
  api: {},
  // usageLog is internal-only (see convexSensitiveInternal); the route resolves
  // it via getInternal(), so the internal namespace must be present here or the
  // handler short-circuits to 503.
  internal: {
    usageLog: {
      successRate: 'internal.usageLog.successRate',
      recentFailures: 'internal.usageLog.recentFailures',
    },
  },
}));

import adminDashboardRoutes, {
  parseBuildSuccessQuery,
  parseRecentFailuresQuery,
  parseTrailbaseProjectsQuery,
  trailbaseProvisioningTrend,
  _cacheClear,
  _rateLimitClear,
  _cacheKey,
  _cacheGet,
  _cacheSet,
  _rateLimitCheck,
} from '../routes/adminDashboard.js';
import {
  aggregateSuccessRate,
  bucketDaily,
  topFailureOffenders,
} from '../../convex/usageLog.js';

function mkApp() {
  const app = express();
  app.use(adminDashboardRoutes);
  return app;
}

function rawGet(
  app: express.Express,
  urlPath: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: any; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      const req = http.get(
        { host: '127.0.0.1', port: addr.port, path: urlPath, headers },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            server.close();
            const text = Buffer.concat(chunks).toString('utf8');
            let body: any = text;
            try { body = JSON.parse(text); } catch { /* keep text */ }
            resolve({
              status: res.statusCode ?? 0,
              body,
              headers: res.headers,
            });
          });
        },
      );
      req.on('error', (err) => { server.close(); reject(err); });
    });
  });
}

describe('aggregateSuccessRate', () => {
  it('groups by model and template with rate computation', () => {
    const rows = [
      { model: 'sonnet', scaffoldId: 'next', buildOutcome: 'success' },
      { model: 'sonnet', scaffoldId: 'next', buildOutcome: 'failed' },
      { model: 'sonnet', scaffoldId: 'astro', buildOutcome: 'success' },
      { model: 'haiku',  scaffoldId: 'next', buildOutcome: 'success' },
      { model: 'haiku',                       buildOutcome: 'aborted' },
    ];
    const out = aggregateSuccessRate(rows);
    const sonnet = out.byModel.find((m) => m.model === 'sonnet')!;
    expect(sonnet.total).toBe(3);
    expect(sonnet.succeeded).toBe(2);
    expect(sonnet.rate).toBeCloseTo(2 / 3);
    const haiku = out.byModel.find((m) => m.model === 'haiku')!;
    expect(haiku.total).toBe(2);
    expect(haiku.succeeded).toBe(1);
    const next = out.byTemplate.find((t) => t.template === 'next')!;
    expect(next.total).toBe(3);
    expect(next.succeeded).toBe(2);
    const unknown = out.byTemplate.find((t) => t.template === 'unknown')!;
    expect(unknown.total).toBe(1);
    expect(unknown.succeeded).toBe(0);
  });

  it('returns empty arrays for no rows', () => {
    const out = aggregateSuccessRate([]);
    expect(out.byModel).toEqual([]);
    expect(out.byTemplate).toEqual([]);
  });

  // Regression guard: Q-1's evaluateBuildOutcome emits outcome:'success' and
  // the aggregator must recognize that exact string. A silent rename in either
  // place (e.g. 'succeeded' vs 'success') would make dashboards read 0%
  // success rate forever. Couple the two ends here so drift breaks a test
  // instead of silently breaking ops.
  it('recognizes the exact outcome string emitted by evaluateBuildOutcome', async () => {
    const { evaluateBuildOutcome } = await import('../agent/evaluateBuildOutcome.js');
    const clean = evaluateBuildOutcome({ buildSuccess: true, qaReady: true });
    const out = aggregateSuccessRate([
      { model: 'm', scaffoldId: 's', buildOutcome: clean.outcome },
    ]);
    expect(out.byModel[0]?.succeeded).toBe(1);
    expect(out.byTemplate[0]?.succeeded).toBe(1);
  });

  it('produces a byOutcome breakdown with shares summing to 1', () => {
    const rows = [
      { model: 'm1', scaffoldId: 's', buildOutcome: 'success' },
      { model: 'm1', scaffoldId: 's', buildOutcome: 'failed' },
      { model: 'm1', scaffoldId: 's', buildOutcome: 'aborted' },
      { model: 'm1', scaffoldId: 's', buildOutcome: 'qa_failed' },
    ];
    const out = aggregateSuccessRate(rows);
    expect(out.byOutcome).toHaveLength(4);
    const total = out.byOutcome.reduce((acc, o) => acc + o.count, 0);
    expect(total).toBe(4);
    const sumShare = out.byOutcome.reduce((acc, o) => acc + o.share, 0);
    expect(sumShare).toBeCloseTo(1);
  });

  it('model filter narrows the result set without losing the breakdown', () => {
    const rows = [
      { model: 'sonnet', scaffoldId: 'next', buildOutcome: 'success' },
      { model: 'sonnet', scaffoldId: 'next', buildOutcome: 'failed' },
      { model: 'haiku', scaffoldId: 'next', buildOutcome: 'success' },
    ];
    const out = aggregateSuccessRate(rows, { model: 'sonnet' });
    expect(out.total).toBe(2);
    expect(out.succeeded).toBe(1);
    expect(out.byModel).toMatchObject([
      { model: 'sonnet', total: 2, succeeded: 1, rate: 0.5 },
    ]);
    expect(out.filter).toMatchObject({ model: 'sonnet', template: null });
  });

  it('template filter works alongside model filter', () => {
    const rows = [
      { model: 'sonnet', scaffoldId: 'next', buildOutcome: 'success' },
      { model: 'sonnet', scaffoldId: 'astro', buildOutcome: 'success' },
    ];
    const out = aggregateSuccessRate(rows, { model: 'sonnet', template: 'astro' });
    expect(out.total).toBe(1);
    expect(out.byTemplate).toMatchObject([
      { template: 'astro', total: 1, succeeded: 1, rate: 1 },
    ]);
  });

  it('treats missing model/template as the literal "unknown" filter', () => {
    const rows = [
      { buildOutcome: 'success' },
      { model: 'sonnet', scaffoldId: 'next', buildOutcome: 'success' },
    ];
    const out = aggregateSuccessRate(rows, { model: 'unknown' });
    expect(out.total).toBe(1);
  });

  it('totals cost and tokens across matching rows', () => {
    const rows = [
      {
        model: 'm',
        scaffoldId: 's',
        buildOutcome: 'success',
        costMicrodollars: 1_000_000,
        inputTokens: 100,
        outputTokens: 200,
      },
      {
        model: 'm',
        scaffoldId: 's',
        buildOutcome: 'failed',
        costMicrodollars: 500_000,
        inputTokens: 50,
        outputTokens: 75,
      },
    ];
    const out = aggregateSuccessRate(rows);
    expect(out.totals).toEqual({
      costMicrodollars: 1_500_000,
      inputTokens: 150,
      outputTokens: 275,
      // 1,500,000 microdollars / 1 success = 1,500,000
      costPerSuccessMicrodollars: 1_500_000,
    });
    expect(out.byModel[0]?.costMicrodollars).toBe(1_500_000);
    expect(out.byModel[0]?.costPerSuccessMicrodollars).toBe(1_500_000);
  });

  it('nulls cost-per-success when there are zero successes', () => {
    const rows = [
      {
        model: 'm',
        scaffoldId: 's',
        buildOutcome: 'failed',
        costMicrodollars: 1_000_000,
      },
    ];
    const out = aggregateSuccessRate(rows);
    expect(out.totals?.costPerSuccessMicrodollars).toBeNull();
    expect(out.byModel[0]?.costPerSuccessMicrodollars).toBeNull();
  });

  it('excludeQa drops QA rows before aggregating', () => {
    const rows = [
      { model: 'm', scaffoldId: 's', buildOutcome: 'success' },
      {
        model: 'm',
        scaffoldId: 's',
        buildOutcome: 'failed',
        isQaSession: true,
      },
    ];
    const clean = aggregateSuccessRate(rows, { excludeQa: true });
    expect(clean.total).toBe(1);
    expect(clean.rate).toBe(1);
    expect(clean.filter.excludeQa).toBe(true);
  });

  it('qaOnly keeps only QA rows', () => {
    const rows = [
      { model: 'm', scaffoldId: 's', buildOutcome: 'success' },
      { model: 'm', scaffoldId: 's', buildOutcome: 'failed', isQaSession: true },
    ];
    const out = aggregateSuccessRate(rows, { qaOnly: true });
    expect(out.total).toBe(1);
    expect(out.succeeded).toBe(0);
  });
});

describe('aggregateSuccessRate compare mode', () => {
  const now = Date.UTC(2026, 3, 20, 12, 0, 0);
  const DAY = 24 * 60 * 60 * 1000;

  it('returns previous block with deltaPp when both windows have data', () => {
    const windowMs = 7 * DAY;
    const rows = [
      // Current window (last 7 days) — 2 of 4 succeed → 50%
      { model: 'm', buildOutcome: 'success', timestamp: now - 1 * DAY },
      { model: 'm', buildOutcome: 'success', timestamp: now - 2 * DAY },
      { model: 'm', buildOutcome: 'failed', timestamp: now - 3 * DAY },
      { model: 'm', buildOutcome: 'failed', timestamp: now - 4 * DAY },
      // Previous window (days 7-14) — 1 of 4 succeeds → 25%
      { model: 'm', buildOutcome: 'success', timestamp: now - 8 * DAY },
      { model: 'm', buildOutcome: 'failed', timestamp: now - 9 * DAY },
      { model: 'm', buildOutcome: 'failed', timestamp: now - 10 * DAY },
      { model: 'm', buildOutcome: 'failed', timestamp: now - 11 * DAY },
    ];
    const out = aggregateSuccessRate(rows, { now, windowMs, compare: true });
    expect(out.total).toBe(4);
    expect(out.succeeded).toBe(2);
    expect(out.rate).toBeCloseTo(0.5);
    expect(out.previous).not.toBeNull();
    expect(out.previous!.total).toBe(4);
    expect(out.previous!.succeeded).toBe(1);
    expect(out.previous!.rate).toBeCloseTo(0.25);
    expect(out.previous!.deltaPp).toBeCloseTo(25);
  });

  it('nulls deltaPp when either period is empty', () => {
    const windowMs = 7 * DAY;
    const rows = [
      { model: 'm', buildOutcome: 'success', timestamp: now - 1 * DAY },
    ];
    const out = aggregateSuccessRate(rows, { now, windowMs, compare: true });
    expect(out.previous).not.toBeNull();
    expect(out.previous!.total).toBe(0);
    expect(out.previous!.deltaPp).toBeNull();
  });

  it('returns previous: null when compare is off', () => {
    const out = aggregateSuccessRate([
      { model: 'm', buildOutcome: 'success', timestamp: now },
    ]);
    expect(out.previous).toBeNull();
  });

  it('scopes previous to the same model filter', () => {
    const windowMs = 7 * DAY;
    const rows = [
      { model: 'sonnet', buildOutcome: 'success', timestamp: now - 1 * DAY },
      { model: 'haiku', buildOutcome: 'success', timestamp: now - 8 * DAY },
      { model: 'sonnet', buildOutcome: 'failed', timestamp: now - 9 * DAY },
    ];
    const out = aggregateSuccessRate(rows, {
      now,
      windowMs,
      compare: true,
      model: 'sonnet',
    });
    expect(out.total).toBe(1);
    expect(out.previous!.total).toBe(1);
    expect(out.previous!.rate).toBe(0); // sonnet in prior window was 1 failed
  });
});

describe('bucketDaily', () => {
  // A fixed reference moment keeps the daily buckets deterministic — picking
  // the middle of the day avoids the off-by-one people hit at UTC midnight.
  const now = Date.UTC(2026, 3, 20, 12, 0, 0);
  const DAY = 24 * 60 * 60 * 1000;

  it('produces the requested number of buckets in ascending date order', () => {
    const out = bucketDaily([], { now, dailyBuckets: 5 });
    expect(out).toHaveLength(5);
    const sorted = [...out].map((p) => p.date).sort();
    expect(out.map((p) => p.date)).toEqual(sorted);
  });

  it('places each row in its calendar-day bucket', () => {
    const rows = [
      { timestamp: now - DAY * 0, buildOutcome: 'success' },
      { timestamp: now - DAY * 0, buildOutcome: 'failed' },
      { timestamp: now - DAY * 2, buildOutcome: 'success' },
    ];
    const out = bucketDaily(rows, { now, dailyBuckets: 3 });
    const last = out[out.length - 1]!;
    expect(last.total).toBe(2);
    expect(last.succeeded).toBe(1);
    expect(last.rate).toBeCloseTo(0.5);
    const mid = out[out.length - 3]!;
    expect(mid.total).toBe(1);
    expect(mid.succeeded).toBe(1);
  });

  it('drops rows outside the window', () => {
    const rows = [{ timestamp: now - DAY * 30, buildOutcome: 'success' }];
    const out = bucketDaily(rows, { now, dailyBuckets: 7 });
    expect(out.reduce((acc, p) => acc + p.total, 0)).toBe(0);
  });

  it('caps bucket count to 90 to stop runaway windows', () => {
    const out = bucketDaily([], { now, dailyBuckets: 1000 });
    expect(out).toHaveLength(90);
  });

  it('attributes rows to per-day outcome records', () => {
    const rows = [
      { timestamp: now, buildOutcome: 'success' },
      { timestamp: now, buildOutcome: 'success' },
      { timestamp: now, buildOutcome: 'failed' },
      { timestamp: now - DAY, buildOutcome: 'qa_failed' },
    ];
    const out = bucketDaily(rows, { now, dailyBuckets: 3 });
    const last = out[out.length - 1]!;
    expect(last.outcomes).toEqual({ success: 2, failed: 1 });
    const prior = out[out.length - 2]!;
    expect(prior.outcomes).toEqual({ qa_failed: 1 });
  });
});

describe('topFailureOffenders', () => {
  it('ranks by lowest rate, breaking ties on volume', () => {
    const rows = [
      // sonnet × next — 2/10 → 20%
      ...Array.from({ length: 2 }, () => ({
        model: 'sonnet',
        scaffoldId: 'next',
        buildOutcome: 'success',
      })),
      ...Array.from({ length: 8 }, () => ({
        model: 'sonnet',
        scaffoldId: 'next',
        buildOutcome: 'failed',
      })),
      // haiku × astro — 5/20 → 25%
      ...Array.from({ length: 5 }, () => ({
        model: 'haiku',
        scaffoldId: 'astro',
        buildOutcome: 'success',
      })),
      ...Array.from({ length: 15 }, () => ({
        model: 'haiku',
        scaffoldId: 'astro',
        buildOutcome: 'failed',
      })),
    ];
    const out = topFailureOffenders(rows);
    expect(out[0]).toMatchObject({
      model: 'sonnet',
      template: 'next',
      succeeded: 2,
      total: 10,
    });
    expect(out[1]).toMatchObject({ model: 'haiku', template: 'astro' });
  });

  it('excludes pairs below the minimum-total floor', () => {
    const rows = [
      { model: 'm', scaffoldId: 's', buildOutcome: 'failed' },
      { model: 'm', scaffoldId: 's', buildOutcome: 'failed' },
    ];
    const out = topFailureOffenders(rows, { minTotal: 5 });
    expect(out).toHaveLength(0);
  });

  it('filters out pairs that always succeed', () => {
    const rows = Array.from({ length: 6 }, () => ({
      model: 'm',
      scaffoldId: 's',
      buildOutcome: 'success',
    }));
    expect(topFailureOffenders(rows, { minTotal: 5 })).toHaveLength(0);
  });

  it('respects the limit parameter', () => {
    const rows: Array<{ model: string; scaffoldId: string; buildOutcome: string }> = [];
    for (let i = 0; i < 10; i += 1) {
      for (let j = 0; j < 6; j += 1) {
        rows.push({
          model: `m${i}`,
          scaffoldId: 's',
          buildOutcome: j === 0 ? 'success' : 'failed',
        });
      }
    }
    expect(topFailureOffenders(rows, { limit: 3 })).toHaveLength(3);
  });
});

describe('parseBuildSuccessQuery', () => {
  it('returns empty options for an empty query', () => {
    expect(parseBuildSuccessQuery({})).toEqual({ value: {} });
  });

  it('rejects windowMs below the minimum', () => {
    const res = parseBuildSuccessQuery({ windowMs: '10' });
    expect(res.error).toMatch(/windowMs/);
  });

  it('rejects windowMs above the cap', () => {
    const res = parseBuildSuccessQuery({ windowMs: String(200 * 24 * 60 * 60 * 1000) });
    expect(res.error).toMatch(/windowMs/);
  });

  it('rejects non-numeric windowMs', () => {
    const res = parseBuildSuccessQuery({ windowMs: 'abc' });
    expect(res.error).toMatch(/windowMs/);
  });

  it('passes model and template through', () => {
    const res = parseBuildSuccessQuery({ model: 'sonnet', template: 'next' });
    expect(res.value).toEqual({ model: 'sonnet', template: 'next' });
  });

  it('rejects filter values longer than 128 chars', () => {
    const res = parseBuildSuccessQuery({ model: 'x'.repeat(200) });
    expect(res.error).toMatch(/model/);
  });

  it('parses truthy compare values', () => {
    for (const raw of ['1', 'true', 'yes', 'TRUE']) {
      expect(parseBuildSuccessQuery({ compare: raw }).value).toEqual({
        compare: true,
      });
    }
  });

  it('parses falsy compare values', () => {
    for (const raw of ['0', 'false', 'no']) {
      expect(parseBuildSuccessQuery({ compare: raw }).value).toEqual({
        compare: false,
      });
    }
  });

  it('rejects garbage compare values', () => {
    const res = parseBuildSuccessQuery({ compare: 'maybe' });
    expect(res.error).toMatch(/compare/);
  });

  it('parses excludeQa / qaOnly and rejects both together', () => {
    expect(parseBuildSuccessQuery({ excludeQa: '1' }).value).toEqual({
      excludeQa: true,
    });
    expect(parseBuildSuccessQuery({ qaOnly: 'true' }).value).toEqual({
      qaOnly: true,
    });
    const both = parseBuildSuccessQuery({ excludeQa: '1', qaOnly: '1' });
    expect(both.error).toMatch(/mutually exclusive/);
  });
});

describe('parseRecentFailuresQuery', () => {
  it('accepts an empty query', () => {
    expect(parseRecentFailuresQuery({})).toEqual({ value: {} });
  });

  it('clamps and validates limit', () => {
    expect(parseRecentFailuresQuery({ limit: '50' }).value).toEqual({ limit: 50 });
    expect(parseRecentFailuresQuery({ limit: '0' }).error).toMatch(/limit/);
    expect(parseRecentFailuresQuery({ limit: '1000' }).error).toMatch(/limit/);
    expect(parseRecentFailuresQuery({ limit: 'abc' }).error).toMatch(/limit/);
  });

  it('forwards model/template and QA toggles', () => {
    expect(
      parseRecentFailuresQuery({ model: 'sonnet', template: 'next', excludeQa: '1' })
        .value,
    ).toEqual({ model: 'sonnet', template: 'next', excludeQa: true });
  });
});

describe('parseTrailbaseProjectsQuery', () => {
  it('defaults to health checks, all rows, and the standard limit', () => {
    expect(parseTrailbaseProjectsQuery({}).value).toEqual({
      includeHealth: true,
      limit: 100,
      mode: 'all',
      status: 'all',
      q: null,
      userId: null,
    });
  });

  it('parses filters and includeHealth', () => {
    expect(
      parseTrailbaseProjectsQuery({
        q: 'waitlist',
        mode: 'single',
        status: 'healthy',
        includeHealth: '0',
        limit: '25',
      }).value,
    ).toEqual({
      includeHealth: false,
      limit: 25,
      mode: 'single',
      status: 'healthy',
      q: 'waitlist',
      userId: null,
    });
  });

  it('rejects invalid status, mode, and oversized search', () => {
    expect(parseTrailbaseProjectsQuery({ status: 'broken' }).error).toMatch(/status/);
    expect(parseTrailbaseProjectsQuery({ mode: 'prod' }).error).toMatch(/mode/);
    expect(parseTrailbaseProjectsQuery({ q: 'x'.repeat(200) }).error).toMatch(/q/);
  });
});

describe('response cache', () => {
  beforeEach(() => {
    _cacheClear();
  });

  it('rehydrates stored values before the TTL', () => {
    const now = 1_800_000_000_000;
    const key = _cacheKey('tok', '/x', { a: 1 });
    _cacheSet(key, { ok: true }, now);
    expect(_cacheGet(key, now + 1)).toEqual({ ok: true });
    // 30s TTL — safely inside
    expect(_cacheGet(key, now + 29_000)).toEqual({ ok: true });
  });

  it('evicts entries past the TTL', () => {
    const now = 1_800_000_000_000;
    const key = _cacheKey('tok', '/x', {});
    _cacheSet(key, { ok: true }, now);
    expect(_cacheGet(key, now + 31_000)).toBeNull();
  });

  it('keys include token so two operators do not share cache', () => {
    const now = 1_800_000_000_000;
    _cacheSet(_cacheKey('a', '/x', {}), 'A', now);
    _cacheSet(_cacheKey('b', '/x', {}), 'B', now);
    expect(_cacheGet(_cacheKey('a', '/x', {}), now)).toBe('A');
    expect(_cacheGet(_cacheKey('b', '/x', {}), now)).toBe('B');
  });
});

describe('rate limit', () => {
  beforeEach(() => {
    _rateLimitClear();
  });

  it('permits up to the per-window cap', () => {
    const now = 2_000_000_000_000;
    for (let i = 0; i < 60; i += 1) {
      expect(_rateLimitCheck('tok', now + i).ok).toBe(true);
    }
    const sixtyFirst = _rateLimitCheck('tok', now + 60);
    expect(sixtyFirst.ok).toBe(false);
    expect(sixtyFirst.retryAfterMs).toBeGreaterThan(0);
  });

  it('recovers once the oldest hit ages out of the window', () => {
    const now = 3_000_000_000_000;
    for (let i = 0; i < 60; i += 1) _rateLimitCheck('tok', now);
    expect(_rateLimitCheck('tok', now + 100).ok).toBe(false);
    // 60_000 ms later, the initial bucket is gone.
    expect(_rateLimitCheck('tok', now + 60_500).ok).toBe(true);
  });

  it('counts per token independently', () => {
    const now = 4_000_000_000_000;
    for (let i = 0; i < 60; i += 1) _rateLimitCheck('a', now);
    expect(_rateLimitCheck('a', now).ok).toBe(false);
    expect(_rateLimitCheck('b', now).ok).toBe(true);
  });
});

describe('GET /admin/dashboard/build-success', () => {
  const ORIGINAL_TOKEN = process.env.ADMIN_DASHBOARD_TOKEN;

  beforeEach(() => {
    process.env.ADMIN_DASHBOARD_TOKEN = 'secret-token';
    mockConvexQuery.mockReset();
    _cacheClear();
    _rateLimitClear();
  });
  afterEach(() => {
    if (ORIGINAL_TOKEN === undefined) delete process.env.ADMIN_DASHBOARD_TOKEN;
    else process.env.ADMIN_DASHBOARD_TOKEN = ORIGINAL_TOKEN;
  });

  it('returns 401 when token header is missing', async () => {
    const res = await rawGet(mkApp(), '/admin/dashboard/build-success');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('unauthorized');
  });

  it('returns 401 when token does not match', async () => {
    const res = await rawGet(mkApp(), '/admin/dashboard/build-success', {
      'X-Admin-Token': 'wrong',
    });
    expect(res.status).toBe(401);
  });

  it('returns 401 when env token is unset (deny by default)', async () => {
    delete process.env.ADMIN_DASHBOARD_TOKEN;
    const res = await rawGet(mkApp(), '/admin/dashboard/build-success', {
      'X-Admin-Token': 'anything',
    });
    expect(res.status).toBe(401);
  });

  it('returns aggregated payload when authorized', async () => {
    mockConvexQuery.mockResolvedValue({
      byModel: [{ model: 'sonnet', total: 2, succeeded: 1, rate: 0.5 }],
      byTemplate: [{ template: 'next', total: 2, succeeded: 1, rate: 0.5 }],
    });
    const res = await rawGet(mkApp(), '/admin/dashboard/build-success', {
      'X-Admin-Token': 'secret-token',
    });
    expect(res.status).toBe(200);
    expect(res.body.byModel).toHaveLength(1);
    expect(res.body.byModel[0].model).toBe('sonnet');
    expect(res.body.byTemplate[0].template).toBe('next');
    expect(typeof res.body.generatedAt).toBe('string');
    expect(res.body.windowMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.usageLog.successRate', {});
  });

  it('honors custom windowMs query param', async () => {
    mockConvexQuery.mockResolvedValue({ byModel: [], byTemplate: [] });
    const res = await rawGet(mkApp(), '/admin/dashboard/build-success?windowMs=3600000', {
      'X-Admin-Token': 'secret-token',
    });
    expect(res.status).toBe(200);
    expect(res.body.windowMs).toBe(3600000);
    expect(mockConvexQuery).toHaveBeenCalledWith(
      'internal.usageLog.successRate',
      { windowMs: 3600000 },
    );
  });

  it('passes model + template filters through to the Convex query', async () => {
    mockConvexQuery.mockResolvedValue({ byModel: [], byTemplate: [] });
    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/build-success?model=sonnet&template=next',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(200);
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.usageLog.successRate', {
      model: 'sonnet',
      template: 'next',
    });
    expect(res.body.filter).toMatchObject({ model: 'sonnet', template: 'next' });
  });

  it('rejects invalid windowMs with 400', async () => {
    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/build-success?windowMs=999',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_query');
  });

  it('surfaces a default empty shape when Convex returns nothing', async () => {
    mockConvexQuery.mockResolvedValue(null);
    const res = await rawGet(mkApp(), '/admin/dashboard/build-success', {
      'X-Admin-Token': 'secret-token',
    });
    expect(res.status).toBe(200);
    expect(res.body.byModel).toEqual([]);
    expect(res.body.byTemplate).toEqual([]);
    expect(res.body.byOutcome).toEqual([]);
    expect(res.body.daily).toEqual([]);
    expect(res.body.offenders).toEqual([]);
    expect(res.body.previous).toBeNull();
  });

  it('forwards compare=1 to the Convex query args', async () => {
    mockConvexQuery.mockResolvedValue({ byModel: [], byTemplate: [] });
    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/build-success?compare=1',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(200);
    expect(mockConvexQuery).toHaveBeenCalledWith(expect.anything(), {
      compare: true,
    });
  });

  it('forwards excludeQa=1 and echoes in the filter block', async () => {
    mockConvexQuery.mockResolvedValue({ byModel: [], byTemplate: [] });
    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/build-success?excludeQa=1',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(200);
    expect(mockConvexQuery).toHaveBeenCalledWith(expect.anything(), {
      excludeQa: true,
    });
    expect(res.body.filter.excludeQa).toBe(true);
  });

  it('caches repeat requests within the TTL and marks them as HIT', async () => {
    mockConvexQuery.mockResolvedValue({
      byModel: [{ model: 'sonnet', total: 1, succeeded: 1, rate: 1 }],
      byTemplate: [],
    });
    const app = mkApp();
    const first = await rawGet(app, '/admin/dashboard/build-success', {
      'X-Admin-Token': 'secret-token',
    });
    expect(first.status).toBe(200);
    expect(first.headers['x-cache']).toBe('MISS');
    const second = await rawGet(app, '/admin/dashboard/build-success', {
      'X-Admin-Token': 'secret-token',
    });
    expect(second.status).toBe(200);
    expect(second.headers['x-cache']).toBe('HIT');
    expect(mockConvexQuery).toHaveBeenCalledTimes(1);
  });

  it('treats different query strings as cache-distinct', async () => {
    mockConvexQuery.mockResolvedValue({ byModel: [], byTemplate: [] });
    const app = mkApp();
    await rawGet(app, '/admin/dashboard/build-success', {
      'X-Admin-Token': 'secret-token',
    });
    await rawGet(app, '/admin/dashboard/build-success?model=sonnet', {
      'X-Admin-Token': 'secret-token',
    });
    expect(mockConvexQuery).toHaveBeenCalledTimes(2);
  });
});

describe('GET /admin/dashboard/recent-failures', () => {
  beforeEach(() => {
    process.env.ADMIN_DASHBOARD_TOKEN = 'secret-token';
    mockConvexQuery.mockReset();
    _cacheClear();
    _rateLimitClear();
  });

  it('returns 401 without the token', async () => {
    const res = await rawGet(mkApp(), '/admin/dashboard/recent-failures');
    expect(res.status).toBe(401);
  });

  it('forwards filters and limit to the Convex query', async () => {
    mockConvexQuery.mockResolvedValue([]);
    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/recent-failures?model=sonnet&template=next&limit=5&excludeQa=1',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(200);
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.usageLog.recentFailures', {
      model: 'sonnet',
      template: 'next',
      limit: 5,
      excludeQa: true,
    });
    expect(res.body.rows).toEqual([]);
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.usageLog.recentFailures', {
      model: 'sonnet',
      template: 'next',
      limit: 5,
      excludeQa: true,
    });
    expect(res.body.filter).toEqual({
      model: 'sonnet',
      template: 'next',
      excludeQa: true,
      qaOnly: false,
    });
  });

  it('returns 400 for a bogus limit', async () => {
    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/recent-failures?limit=9999',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(400);
  });
});

describe('GET /admin/dashboard/trailbase/projects', () => {
  beforeEach(() => {
    process.env.ADMIN_DASHBOARD_TOKEN = 'secret-token';
    mockListTrailbaseBackends.mockReset();
    mockListProjects.mockReset();
    _cacheClear();
    _rateLimitClear();
  });

  it('returns 401 without the token', async () => {
    const res = await rawGet(mkApp(), '/admin/dashboard/trailbase/projects');
    expect(res.status).toBe(401);
  });

  it('returns every project with TrailBase status, rolling KPIs, and orphan backends', async () => {
    const now = Date.now();
    mockListTrailbaseBackends.mockResolvedValue({
      generatedAt: new Date(now).toISOString(),
      rows: [
        {
          appId: 'p1',
          mode: 'single',
          status: 'healthy',
          port: 4000,
          host: '127.0.0.1',
          publicUrl: 'http://localhost:4000',
          url: 'http://trailbase:4000',
          healthUrl: 'http://localhost:4000/api/healthcheck',
          startedAt: now - 2 * 60 * 60 * 1000,
          startedAtMs: now - 2 * 60 * 60 * 1000,
          startedAtIso: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        },
        {
          appId: 'orphan',
          mode: 'control',
          status: 'unhealthy',
          port: 9200,
          host: 'trailbase-dev',
          publicUrl: 'https://dev.codebase.design/app-api/orphan',
          url: 'http://trailbase-dev:9000/proxy/orphan',
          healthUrl: 'http://trailbase-dev:9200/api/healthcheck',
          startedAt: now - 3 * 60 * 60 * 1000,
          startedAtMs: now - 3 * 60 * 60 * 1000,
          startedAtIso: new Date(now - 3 * 60 * 60 * 1000).toISOString(),
          healthError: 'connect ECONNREFUSED',
        },
      ],
      kpis: { total: 2 },
      warnings: [],
    });
    mockListProjects.mockResolvedValue([
      {
        id: 'p1',
        uuid: 'uuid-p1',
        name: 'waitlist',
        fullName: 'waitlist-p1',
        userId: 'user-1',
        sessionId: 'session-1',
        createdAt: new Date(now - 4 * 60 * 60 * 1000).toISOString(),
        metadata: { type: 'nextjs', status: 'completed', scaffoldId: 'scaffold-next' },
      },
      {
        id: 'p2',
        uuid: 'uuid-p2',
        name: 'invoice',
        fullName: 'invoice-p2',
        userId: 'user-2',
        sessionId: 'session-2',
        createdAt: new Date(now - 5 * 60 * 60 * 1000).toISOString(),
        metadata: { type: 'static', status: 'completed' },
      },
    ]);

    const res = await rawGet(mkApp(), '/admin/dashboard/trailbase/projects', {
      'X-Admin-Token': 'secret-token',
    });

    expect(res.status).toBe(200);
    expect(mockListTrailbaseBackends).toHaveBeenCalledWith({
      includeHealth: true,
      now: expect.any(Number),
    });
    expect(res.body.totals).toMatchObject({
      allProjects: 2,
      allTrailbaseBackends: 2,
      projects: 2,
      provisioned: 2,
      notProvisioned: 1,
      orphanBackends: 1,
      healthy: 1,
      unhealthy: 1,
      totalRows: 3,
      returnedRows: 3,
    });
    expect(res.body.windows.daily.provisioned).toBe(2);
    const waitlist = res.body.rows.find((row: any) => row.project?.id === 'p1');
    expect(waitlist.project.name).toBe('waitlist');
    expect(waitlist.trailbaseProvisioned).toBe(true);
    const invoice = res.body.rows.find((row: any) => row.project?.id === 'p2');
    expect(invoice.status).toBe('not_provisioned');
    const orphan = res.body.rows.find((row: any) => row.appId === 'orphan');
    expect(orphan.project).toBeNull();
  });

  it('filters rows by project search and disables health checks when requested', async () => {
    mockListTrailbaseBackends.mockResolvedValue({
      generatedAt: new Date().toISOString(),
      rows: [
        {
          appId: 'p1',
          mode: 'single',
          status: 'unknown',
          startedAtMs: Date.now(),
        },
      ],
      kpis: { total: 1 },
    });
    mockListProjects.mockResolvedValue([
      { id: 'p1', uuid: 'uuid-p1', name: 'Waitlist', createdAt: new Date().toISOString() },
      { id: 'p2', uuid: 'uuid-p2', name: 'Calendar', createdAt: new Date().toISOString() },
    ]);

    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/trailbase/projects?q=wait&includeHealth=0&limit=10',
      { 'X-Admin-Token': 'secret-token' },
    );

    expect(res.status).toBe(200);
    expect(mockListTrailbaseBackends).toHaveBeenCalledWith({
      includeHealth: false,
      now: expect.any(Number),
    });
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0].project.name).toBe('Waitlist');
    expect(res.body.filter.includeHealth).toBe(false);
  });

  it('returns 400 for invalid query params', async () => {
    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/trailbase/projects?limit=9999',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_query');
  });

  it('filters rows by userId when ?userId= is set', async () => {
    mockListTrailbaseBackends.mockResolvedValue({
      generatedAt: new Date().toISOString(),
      rows: [],
      kpis: { total: 0 },
    });
    mockListProjects.mockResolvedValue([
      { id: 'p1', uuid: 'uuid-p1', name: 'A', userId: 'user-1', createdAt: new Date().toISOString() },
      { id: 'p2', uuid: 'uuid-p2', name: 'B', userId: 'user-2', createdAt: new Date().toISOString() },
    ]);
    const res = await rawGet(
      mkApp(),
      '/admin/dashboard/trailbase/projects?userId=user-1',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0].project.userId).toBe('user-1');
    expect(res.body.filter.userId).toBe('user-1');
  });

  it('returns a 30-day provisioning trend with bucketed counts', async () => {
    mockListTrailbaseBackends.mockResolvedValue({
      generatedAt: new Date().toISOString(),
      rows: [],
      kpis: { total: 0 },
    });
    mockListProjects.mockResolvedValue([]);
    const res = await rawGet(mkApp(), '/admin/dashboard/trailbase/projects', {
      'X-Admin-Token': 'secret-token',
    });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.trend)).toBe(true);
    expect(res.body.trend.length).toBe(30);
  });
});

describe('GET /admin/dashboard/inference-health', () => {
  const ORIGINAL_TOKEN = process.env.ADMIN_DASHBOARD_TOKEN;

  beforeEach(() => {
    process.env.ADMIN_DASHBOARD_TOKEN = 'secret-token';
    mockGetInferenceHealth.mockReset();
  });

  afterEach(() => {
    if (ORIGINAL_TOKEN === undefined) delete process.env.ADMIN_DASHBOARD_TOKEN;
    else process.env.ADMIN_DASHBOARD_TOKEN = ORIGINAL_TOKEN;
  });

  it('returns 401 without the admin gate', async () => {
    const res = await rawGet(mkApp(), '/admin/dashboard/inference-health');
    expect(res.status).toBe(401);
    expect(mockGetInferenceHealth).not.toHaveBeenCalled();
  });

  it('returns the bounded inference summary when authorized', async () => {
    mockGetInferenceHealth.mockResolvedValue({
      configured: true,
      status: 'ok',
      endpoints: [{ instance: 'qwen27b', up: true }],
      alerts: [],
      grafanaUrl: null,
      timestamp: '2026-07-28T00:00:00.000Z',
    });
    const res = await rawGet(mkApp(), '/admin/dashboard/inference-health', {
      'X-Admin-Token': 'secret-token',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      configured: true,
      status: 'ok',
      endpoints: [{ instance: 'qwen27b', up: true }],
    });
  });

  it('returns a generic 503 without leaking the upstream error', async () => {
    mockGetInferenceHealth.mockRejectedValue(new Error('http://secret.internal:9090 failed'));
    const res = await rawGet(mkApp(), '/admin/dashboard/inference-health', {
      'X-Admin-Token': 'secret-token',
    });

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'inference_metrics_unavailable' });
    expect(JSON.stringify(res.body)).not.toContain('secret.internal');
  });
});

describe('parseTrailbaseProjectsQuery — userId', () => {
  it('accepts a userId string', () => {
    expect(parseTrailbaseProjectsQuery({ userId: 'user-1' })).toMatchObject({
      value: { userId: 'user-1' },
    });
  });

  it('rejects an over-long userId', () => {
    expect(parseTrailbaseProjectsQuery({ userId: 'a'.repeat(200) })).toMatchObject({
      error: expect.stringContaining('userId'),
    });
  });
});

describe('trailbaseProvisioningTrend', () => {
  it('returns 30 buckets when given no rows', () => {
    const trend = trailbaseProvisioningTrend([]);
    expect(trend.length).toBe(30);
    expect(trend.every((b: any) => b.provisioned === 0)).toBe(true);
  });

  it('places provisioned rows in their createdAt bucket', () => {
    const now = Date.now();
    const trend = trailbaseProvisioningTrend(
      [
        {
          trailbaseProvisioned: true,
          startedAtMs: now,
          project: { createdAt: new Date(now).toISOString() },
        },
        {
          trailbaseProvisioned: false,
          startedAtMs: now,
          project: { createdAt: new Date(now).toISOString() },
        },
      ] as any,
      now,
    );
    const last = trend[trend.length - 1];
    expect(last.provisioned).toBe(1);
  });
});

describe('POST /admin/dashboard/trailbase/projects/:appId/stop', () => {
  beforeEach(() => {
    process.env.ADMIN_DASHBOARD_TOKEN = 'secret-token';
    mockStopBackend.mockReset();
    _rateLimitClear();
  });

  function rawPost(
    app: express.Express,
    urlPath: string,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        const req = http.request(
          {
            host: '127.0.0.1',
            port: addr.port,
            path: urlPath,
            method: 'POST',
            headers,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
              server.close();
              const text = Buffer.concat(chunks).toString('utf8');
              let body: any = text;
              try { body = JSON.parse(text); } catch { /* keep text */ }
              resolve({ status: res.statusCode ?? 0, body });
            });
          },
        );
        req.on('error', (err) => { server.close(); reject(err); });
        req.end();
      });
    });
  }

  it('rejects unauthenticated callers', async () => {
    const res = await rawPost(mkApp(), '/admin/dashboard/trailbase/projects/app-1/stop');
    expect(res.status).toBe(401);
  });

  it('invokes stopBackend and returns ok on success', async () => {
    mockStopBackend.mockResolvedValue(undefined);
    const res = await rawPost(
      mkApp(),
      '/admin/dashboard/trailbase/projects/app-1/stop',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.appId).toBe('app-1');
    expect(mockStopBackend).toHaveBeenCalledWith('app-1');
  });

  it('surfaces orchestrator failure as 500', async () => {
    mockStopBackend.mockRejectedValue(new Error('redis down'));
    const res = await rawPost(
      mkApp(),
      '/admin/dashboard/trailbase/projects/app-1/stop',
      { 'X-Admin-Token': 'secret-token' },
    );
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('stop_failed');
  });
});
