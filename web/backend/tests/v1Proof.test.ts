/**
 * /api/v1/proof: the release chain records probe results (admin key only)
 * and the public proof page reads the newest run through a short cache.
 */
import { readFileSync } from 'node:fs';
import express from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeJson } from './helpers/expressHarness.js';

const KEYS: Record<string, string[]> = {
  'admin-key': ['admin:*'],
  'builder-key': ['builds:write', 'builds:read', 'deploys:write'],
};

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    const scopes = KEYS[req.headers['x-api-key']];
    if (!scopes) return res.status(401).json({ error: 'API key required. Pass X-API-Key header.' });
    const set = new Set(scopes);
    if (!set.has('admin:*') && !(opts.scopes || []).every((s) => set.has(s))) {
      return res.status(403).json({ error: `Missing required scope: ${(opts.scopes || []).join(', ')}` });
    }
    req.apiKey = { scopes };
    req.userId = 'operator';
    next();
  },
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

// @ts-expect-error JS module without types
const { createProofRoutes, validateProofRun, LATEST_CACHE_MS } = await import('../routes/v1/proof.js');
// @ts-expect-error JS module without types
const { getSpec } = await import('../lib/openapi.js');

const INTERNAL = { latest: 'proofRuns.latest', record: 'proofRuns.record' };
const STORED = {
  releaseSha: 'bbaf510c',
  releaseName: 'engine32',
  recordedAt: 1_762_300_000_000,
  ok: true,
  runs: [{ probe: 'agent-journey-smoke', passed: 22, total: 22, durationMs: 611_000 }],
};
const VALID_BODY = {
  releaseSha: 'BBAF510C',
  releaseName: ' engine32 ',
  runs: [
    { probe: 'agent-journey-smoke', passed: 22, total: 22, durationMs: 611000 },
    { probe: 'publish scaffold-react', passed: 13, total: 14, notes: 'failed: rollback serves the earlier deploy' },
  ],
};

let clock: number;
let convexQuery: ReturnType<typeof vi.fn>;
let convexMutation: ReturnType<typeof vi.fn>;
let loadInternal: ReturnType<typeof vi.fn>;

function build() {
  const app = express();
  app.use(createProofRoutes({ loadInternal, convexQuery, convexMutation, now: () => clock }));
  return app;
}

beforeEach(() => {
  clock = 1_762_300_500_000;
  convexQuery = vi.fn(async () => STORED);
  convexMutation = vi.fn(async (_fn: string, args: any) => ({ recordedAt: clock, ok: args.runs.every((r: any) => r.passed === r.total) }));
  loadInternal = vi.fn(async () => INTERNAL);
});

describe('POST /api/v1/proof/runs', () => {
  it('refuses callers without a key and keys without admin:*', async () => {
    const app = build();
    expect((await invokeJson(app, 'POST', '/api/v1/proof/runs', { body: VALID_BODY })).status).toBe(401);
    const limited = await invokeJson(app, 'POST', '/api/v1/proof/runs', { body: VALID_BODY, headers: { 'x-api-key': 'builder-key' } });
    expect(limited.status).toBe(403);
    expect((limited.json as any).error).toContain('admin:*');
    expect(convexMutation).not.toHaveBeenCalled();
  });

  it('records a normalised run for an admin key and answers 201', async () => {
    const res = await invokeJson(build(), 'POST', '/api/v1/proof/runs', { body: VALID_BODY, headers: { 'x-api-key': 'admin-key' } });
    expect(res.status).toBe(201);
    expect(convexMutation).toHaveBeenCalledWith('proofRuns.record', {
      releaseSha: 'bbaf510c',
      releaseName: 'engine32',
      runs: [
        { probe: 'agent-journey-smoke', passed: 22, total: 22, durationMs: 611000 },
        { probe: 'publish scaffold-react', passed: 13, total: 14, notes: 'failed: rollback serves the earlier deploy' },
      ],
    });
    expect(res.json).toEqual({ releaseSha: 'bbaf510c', releaseName: 'engine32', recordedAt: clock, ok: false });
  });

  it('rejects malformed payloads with 400 and never writes', async () => {
    const run = VALID_BODY.runs[0];
    const bad: Array<[string, unknown]> = [
      ['releaseSha', { ...VALID_BODY, releaseSha: undefined }],
      ['releaseSha', { ...VALID_BODY, releaseSha: 'not-hex' }],
      ['releaseName', { ...VALID_BODY, releaseName: 'x'.repeat(81) }],
      ['releaseName', { ...VALID_BODY, releaseName: 'line\nbreak' }],
      ['runs', { ...VALID_BODY, runs: [] }],
      ['runs', { ...VALID_BODY, runs: 'none' }],
      ['runs', { ...VALID_BODY, runs: Array.from({ length: 21 }, () => run) }],
      ['probe', { ...VALID_BODY, runs: [{ ...run, probe: '' }] }],
      ['probe', { ...VALID_BODY, runs: [{ ...run, probe: 'p'.repeat(81) }] }],
      ['passed', { ...VALID_BODY, runs: [{ ...run, passed: 23 }] }],
      ['passed', { ...VALID_BODY, runs: [{ ...run, passed: 1.5 }] }],
      ['total', { ...VALID_BODY, runs: [{ ...run, total: -1 }] }],
      ['total', { ...VALID_BODY, runs: [{ ...run, passed: 10001, total: 10001 }] }],
      ['durationMs', { ...VALID_BODY, runs: [{ ...run, durationMs: -5 }] }],
      ['durationMs', { ...VALID_BODY, runs: [{ ...run, durationMs: 'fast' }] }],
      ['notes', { ...VALID_BODY, runs: [{ ...run, notes: 'n'.repeat(501) }] }],
      ['body', 'just a string'],
      ['body', null],
    ];
    const app = build();
    for (const [field, body] of bad) {
      const res = await invokeJson(app, 'POST', '/api/v1/proof/runs', { body, headers: { 'x-api-key': 'admin-key' } });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((res.json as any).error, JSON.stringify(body)).toContain(field);
    }
    expect(convexMutation).not.toHaveBeenCalled();
  });

  it('drops empty optional fields and accepts a run without them', () => {
    const result = validateProofRun({ releaseSha: 'abc1234', releaseName: 'r', runs: [{ probe: 'base-agent-probe', passed: 0, total: 0, notes: '   ' }] });
    expect(result).toEqual({ ok: true, value: { releaseSha: 'abc1234', releaseName: 'r', runs: [{ probe: 'base-agent-probe', passed: 0, total: 0 }] } });
  });

  it('answers 503 when Convex is not reachable', async () => {
    loadInternal.mockResolvedValue(null);
    const res = await invokeJson(build(), 'POST', '/api/v1/proof/runs', { body: VALID_BODY, headers: { 'x-api-key': 'admin-key' } });
    expect(res.status).toBe(503);
  });
});

describe('GET /api/v1/proof/latest', () => {
  it('is public and returns exactly the page fields, cacheable for a minute', async () => {
    const res = await invokeJson(build(), 'GET', '/api/v1/proof/latest');
    expect(res.status).toBe(200);
    expect(res.json).toEqual(STORED);
    expect(Object.keys(res.json as object)).toEqual(['releaseSha', 'releaseName', 'recordedAt', 'ok', 'runs']);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(convexQuery).toHaveBeenCalledWith('proofRuns.latest', {});
  });

  it('serves repeat reads from memory for 60 s and refreshes after that or after a write', async () => {
    const app = build();
    await invokeJson(app, 'GET', '/api/v1/proof/latest');
    await invokeJson(app, 'GET', '/api/v1/proof/latest');
    expect(convexQuery).toHaveBeenCalledTimes(1);
    expect(LATEST_CACHE_MS).toBe(60_000);

    clock += LATEST_CACHE_MS + 1;
    await invokeJson(app, 'GET', '/api/v1/proof/latest');
    expect(convexQuery).toHaveBeenCalledTimes(2);

    await invokeJson(app, 'POST', '/api/v1/proof/runs', { body: VALID_BODY, headers: { 'x-api-key': 'admin-key' } });
    await invokeJson(app, 'GET', '/api/v1/proof/latest');
    expect(convexQuery).toHaveBeenCalledTimes(3);
  });

  it('says so when nothing has been recorded, and when Convex is down', async () => {
    convexQuery.mockResolvedValue(null);
    const none = await invokeJson(build(), 'GET', '/api/v1/proof/latest');
    expect(none.status).toBe(404);
    expect((none.json as any).error).toMatch(/not.*recorded|No proof run/i);

    convexQuery.mockRejectedValue(new Error('offline'));
    const app = build();
    expect((await invokeJson(app, 'GET', '/api/v1/proof/latest')).status).toBe(503);
    // A failure is not cached: the next read tries again.
    convexQuery.mockResolvedValue(STORED);
    expect((await invokeJson(app, 'GET', '/api/v1/proof/latest')).status).toBe(200);
  });
});

describe('registration', () => {
  const route = readFileSync(new URL('../routes/v1/proof.js', import.meta.url), 'utf8');

  it('guards the writer with admin:* and leaves the reader keyless', () => {
    expect(route).toContain("router.post('/api/v1/proof/runs', requireApiKey({ scopes: ['admin:*'] })");
    expect(route).toMatch(/router\.get\('\/api\/v1\/proof\/latest', (?!requireApiKey)/);
    // The real middleware grants any scope list to a key holding admin:*.
    expect(readFileSync(new URL('../middleware/apiKeyAuth.js', import.meta.url), 'utf8')).toContain("if (set.has('admin:*')) return true;");
  });

  it('is mounted on the v1 router', () => {
    const index = readFileSync(new URL('../routes/v1/index.js', import.meta.url), 'utf8');
    expect(index).toContain("import proofRoutes from './proof.js';");
    expect(index).toContain('router.use(proofRoutes);');
  });

  it('documents both routes in the OpenAPI spec with the right auth', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    expect(spec.paths['/api/v1/proof/latest'].get.security).toEqual([]);
    expect(spec.paths['/api/v1/proof/runs'].post.security).toEqual([{ ApiKeyAuth: [] }]);
  });
});
