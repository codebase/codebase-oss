/**
 * rateLimit middleware — token-bucket semantics + 429 shape (Q-26 + Q-26b).
 *
 * Tests cover:
 *  - Local in-memory consume() math (unchanged from Q-26)
 *  - Identity derivation
 *  - Middleware integration (async, Convex-backed with in-memory fallback)
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
// @ts-expect-error — plain-JS module, no type declarations
import {
  consume,
  deriveBuildCreationIdentity,
  deriveIdentity,
  resetBuckets,
  DEFAULT_LIMITS,
  normalizeRateLimitTier,
  localBucketCount,
  MAX_LOCAL_BUCKETS,
} from '../middleware/rateLimit.js';

// ── Convex mock ──────────────────────────────────────────────────────
// Mock the convexClient module so we can control distributed responses.
const mockConvexMutation = vi.fn();
vi.mock('../lib/convexClient.js', () => ({
  convexMutation: (...args: unknown[]) => mockConvexMutation(...args),
}));

// Mock the generated API module.
// Two registrations are needed: one for the vi.mock path resolver (relative
// to the test file), and one for the path Vitest's virtual-root resolver
// produces when it intercepts the computed dynamic import inside rateLimit.js
// (which evaluates to '/convex/_generated/api.js' in the Vitest runner).
const mockApi = {
  rateLimits: { check: Symbol('rateLimits.check') },
};
vi.mock('../../convex/_generated/api.js', () => ({ internal: mockApi }));
vi.mock('/convex/_generated/api.js', () => ({ internal: mockApi }));

// ── helpers ──────────────────────────────────────────────────────────

function mockRes() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    body: null as Record<string, unknown> | null,
    headers,
    setHeader(name: string, value: string) { headers[name.toLowerCase()] = String(value); },
    status(code: number) { res.statusCode = code; return res; },
    json(payload: Record<string, unknown>) { res.body = payload; return res; },
  };
  return res;
}

const makeReq = (overrides: Record<string, unknown> = {}) => ({
  headers: {},
  ip: '1.2.3.4',
  ...overrides,
});

// ── consume() — local token-bucket math ──────────────────────────────

describe('consume — token-bucket math', () => {
  beforeEach(() => resetBuckets());

  it('allows up to capacity, then denies with retryAfter', () => {
    const limit = { capacity: 3, refillPerSec: 1 };
    const now = 1_000_000;
    expect(consume('k', limit, now).allowed).toBe(true);
    expect(consume('k', limit, now).allowed).toBe(true);
    expect(consume('k', limit, now).allowed).toBe(true);
    const denied = consume('k', limit, now);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfter).toBeGreaterThanOrEqual(1);
  });

  it('refills after elapsed time', () => {
    const limit = { capacity: 2, refillPerSec: 1 };
    let now = 2_000_000;
    consume('k', limit, now);
    consume('k', limit, now);
    expect(consume('k', limit, now).allowed).toBe(false);
    now += 2000; // 2s elapsed → 2 tokens refilled
    expect(consume('k', limit, now).allowed).toBe(true);
    expect(consume('k', limit, now).allowed).toBe(true);
  });

  it('treats capacity -1 as unlimited', () => {
    const limit = { capacity: -1, refillPerSec: -1 };
    for (let i = 0; i < 100; i++) {
      expect(consume('pro-user', limit).allowed).toBe(true);
    }
  });
});

// ── deriveIdentity ───────────────────────────────────────────────────

describe('deriveIdentity', () => {
  it('uses the pre-auth rateLimitIdentity when route auth has not run yet', () => {
    expect(deriveIdentity(makeReq({ rateLimitIdentity: { sub: 'user-9' } })))
      .toEqual({ key: 'u:user-9', tier: 'free' });
  });

  it('keys anonymous callers on the proxy-written hop, not X-Forwarded-For[0]', () => {
    const a = deriveIdentity({ headers: { 'x-forwarded-for': '1.1.1.1, 9.9.9.9' }, socket: {} });
    const b = deriveIdentity({ headers: { 'x-forwarded-for': '2.2.2.2, 9.9.9.9' }, socket: {} });
    expect(a).toEqual({ key: 'ip:9.9.9.9', tier: 'anon' });
    expect(b).toEqual(a);
  });

  it('uses userId + plan when authenticated', () => {
    const id = deriveIdentity(makeReq({ auth: { sub: 'u1', plan: 'pro' } }));
    expect(id).toEqual({ key: 'u:u1', tier: 'pro' });
  });

  it('promotes founder and beta cohorts to the builder bucket floor', () => {
    expect(normalizeRateLimitTier('free', 'founder')).toBe('builder');
    expect(normalizeRateLimitTier('starter', 'beta')).toBe('builder');
    expect(normalizeRateLimitTier('pro', 'beta')).toBe('pro');

    const id = deriveIdentity(makeReq({ auth: { sub: 'u2', plan: 'free', cohort: 'founder' } }));
    expect(id).toEqual({ key: 'u:u2', tier: 'builder' });
  });

  it('falls back to IP + anon tier when unauthenticated', () => {
    const id = deriveIdentity(makeReq({ ip: '9.9.9.9' }));
    expect(id).toEqual({ key: 'ip:9.9.9.9', tier: 'anon' });
  });

  it('ignores client-supplied X-Forwarded-For and keys on the trusted req.ip', () => {
    // Anti-evasion: keying on the leftmost XFF let a client rotate the header
    // to mint unlimited fresh anon buckets. deriveIdentity now uses req.ip
    // (Express-derived from the trusted `trust proxy` hop) and ignores XFF.
    const id = deriveIdentity(
      makeReq({ ip: '9.9.9.9', headers: { 'x-forwarded-for': '5.5.5.5, 10.0.0.1' } }),
    );
    expect(id.key).toBe('ip:9.9.9.9');
  });
});

describe('deriveBuildCreationIdentity', () => {
  it('makes only verified admin QA builds unlimited', () => {
    expect(deriveBuildCreationIdentity(makeReq({
      userId: 'qa-admin',
      headers: { 'x-codebase-qa': 'true' },
      apiKey: { scopes: ['admin:*'] },
    }))).toEqual({ key: 'u:qa-admin', tier: 'pro' });

    expect(deriveBuildCreationIdentity(makeReq({
      userId: 'normal-user',
      headers: { 'x-codebase-qa': 'true' },
      apiKey: { scopes: ['builds:write'], plan: 'free' },
    }))).toEqual({ key: 'u:normal-user', tier: 'free' });

    expect(deriveBuildCreationIdentity(makeReq({
      userId: 'admin',
      apiKey: { scopes: ['admin:*'], plan: 'free' },
    }))).toEqual({ key: 'u:admin', tier: 'free' });
  });
});

// ── Middleware — distributed path (Q-26b) ────────────────────────────
//
// rateLimit.js uses a static import of convexClient.js. In Vitest's native-ESM
// mode, vi.mock hoisting does not update the live binding inside the already-
// loaded .js module.  The workaround (same pattern as apiKeyAuth.test.ts):
//
//  1. vi.mock registers mocks before any module loads (hoisted).
//  2. vi.resetModules() clears the module registry so the next import of
//     rateLimit.js gets a fresh load — this time with the mocked convexClient.
//  3. Dynamic import() inside beforeEach loads the fresh module, which now
//     sees the mocked convexMutation.
//  4. The '/convex/_generated/api.js' mock (absolute virtual path) ensures
//     the middleware's computed dynamic import also lands on the mock api.

describe('rateLimit middleware — distributed', () => {
  // Lazily-loaded after module reset so the Convex mock is wired in.
  let rateLimit: (...args: unknown[]) => unknown;
  let resetBucketsLocal: () => void;

  beforeEach(async () => {
    mockConvexMutation.mockReset();
    vi.resetModules();
    // Re-register the mocks after resetModules so they survive the reset.
    vi.doMock('../lib/convexClient.js', () => ({
      convexMutation: (...args: unknown[]) => mockConvexMutation(...args),
    }));
    vi.doMock('/convex/_generated/api.js', () => ({ internal: mockApi }));
    vi.doMock('../../convex/_generated/api.js', () => ({ internal: mockApi }));
    const mod = await import('../middleware/rateLimit.js') as any;
    rateLimit = mod.rateLimit;
    resetBucketsLocal = mod.resetBuckets;
    resetBucketsLocal();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('delegates to Convex when available and passes on allowed', async () => {
    mockConvexMutation.mockResolvedValue({ allowed: true, remaining: 59 });
    const mw = rateLimit({ family: 'test' });
    const req = makeReq({ auth: { sub: 'uA', plan: 'free' } });
    const next = vi.fn();
    await (mw as Function)(req, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(mockConvexMutation).toHaveBeenCalledWith(
      mockApi.rateLimits.check,
      expect.objectContaining({
        userId: 'u:uA',
        scope: 'test',
        capacity: 60,
      }),
    );
  });

  it('returns 429 when Convex says denied', async () => {
    mockConvexMutation.mockResolvedValue({ allowed: false, remaining: 0, retryAfterMs: 5000 });
    const mw = rateLimit({ family: 'test' });
    const req = makeReq({ auth: { sub: 'uB', plan: 'free' } });
    const next = vi.fn();
    const res = mockRes();
    await (mw as Function)(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBe(5);
    expect(res.body!.error).toBe('rate_limited');
  });

  it('falls back to in-memory when Convex throws', async () => {
    mockConvexMutation.mockRejectedValue(new Error('ECONNREFUSED'));
    const mw = rateLimit({
      family: 'test',
      limits: { free: { capacity: 2, refillPerSec: 0.01 } },
    });
    const req = makeReq({ auth: { sub: 'uC', plan: 'free' } });
    const next = vi.fn();
    // First two pass via in-memory fallback.
    await (mw as Function)(req, mockRes(), next);
    await (mw as Function)(req, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(2);
    // Third is denied by in-memory.
    const res = mockRes();
    await (mw as Function)(req, res, next);
    expect(res.statusCode).toBe(429);
    expect(next).toHaveBeenCalledTimes(2);
  });

  it('falls back to in-memory when Convex returns null', async () => {
    mockConvexMutation.mockResolvedValue(null);
    const mw = rateLimit({
      family: 'test',
      limits: { free: { capacity: 1, refillPerSec: 0.01 } },
    });
    const req = makeReq({ auth: { sub: 'uD', plan: 'free' } });
    const next = vi.fn();
    await (mw as Function)(req, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    const res = mockRes();
    await (mw as Function)(req, res, next);
    expect(res.statusCode).toBe(429);
  });

  it('never 429s an unlimited (pro) tier user — skips Convex call', async () => {
    const mw = rateLimit({ family: 'test' }); // default limits (pro: -1)
    const req = makeReq({ auth: { sub: 'uPro', plan: 'pro' } });
    const next = vi.fn();
    for (let i = 0; i < 50; i++) await (mw as Function)(req, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(50);
    // Pro bypass is handled before Convex call — no mutations needed.
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('buckets anonymous traffic by IP under the anon tier', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({ allowed: true, remaining: 0 })
      .mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfterMs: 3000 });
    const mw = rateLimit({
      family: 'test',
      limits: { anon: { capacity: 1, refillPerSec: 0.1 }, free: { capacity: 999, refillPerSec: 1 } },
    });
    const req = makeReq({ ip: '7.7.7.7' });
    const next = vi.fn();
    await (mw as Function)(req, mockRes(), next);
    const res = mockRes();
    await (mw as Function)(req, res, next);
    expect(res.statusCode).toBe(429);
    expect(res.headers['x-ratelimit-tier']).toBe('anon');
    // Verify Convex was called with the IP-based key.
    expect(mockConvexMutation).toHaveBeenCalledWith(
      mockApi.rateLimits.check,
      expect.objectContaining({ userId: 'ip:7.7.7.7', scope: 'test' }),
    );
  });

  it('separate families get separate buckets in Convex', async () => {
    mockConvexMutation.mockResolvedValue({ allowed: true, remaining: 1 });
    const mwA = rateLimit({ family: 'a' });
    const mwB = rateLimit({ family: 'b' });
    const req = makeReq({ auth: { sub: 'uX', plan: 'free' } });
    const next = vi.fn();
    await (mwA as Function)(req, mockRes(), next);
    await (mwB as Function)(req, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(2);
    const scopes = mockConvexMutation.mock.calls.map((c: unknown[]) => (c[1] as Record<string, unknown>).scope);
    expect(scopes).toEqual(['a', 'b']);
  });

  it("store: 'memory' never touches Convex and still enforces the bucket", async () => {
    const mw = rateLimit({ family: 'api', store: 'memory', limits: { anon: { capacity: 2, refillPerSec: 0.0001 } } });
    const codes: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = mockRes();
      await (mw as Function)(makeReq(), res, vi.fn());
      codes.push(res.statusCode);
    }
    expect(codes).toEqual([200, 200, 429]);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('a pre-auth identity gets its own user bucket, not the shared IP bucket', async () => {
    const mw = rateLimit({
      family: 'api',
      store: 'memory',
      limits: {
        anon: { capacity: 1, refillPerSec: 0.0001 },
        free: { capacity: 5, refillPerSec: 0.0001 },
      },
    });
    const anonRes = mockRes();
    await (mw as Function)(makeReq(), anonRes, vi.fn());
    const blockedAnon = mockRes();
    await (mw as Function)(makeReq(), blockedAnon, vi.fn());
    expect(blockedAnon.statusCode).toBe(429);

    const signedIn = mockRes();
    const next = vi.fn();
    await (mw as Function)(makeReq({ rateLimitIdentity: { sub: 'user-1' } }), signedIn, next);
    expect(signedIn.statusCode).toBe(200);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

// ── Misc ─────────────────────────────────────────────────────────────

describe('local bucket store bound', () => {
  beforeEach(() => resetBuckets());

  it('evicts the least recently used buckets past MAX_LOCAL_BUCKETS', () => {
    const limit = { capacity: 5, refillPerSec: 1 };
    for (let i = 0; i < MAX_LOCAL_BUCKETS + 10; i += 1) consume(`k${i}`, limit, 1);
    expect(localBucketCount()).toBe(MAX_LOCAL_BUCKETS);
  });
});

describe('DEFAULT_LIMITS', () => {
  it('exposes a sane table', () => {
    expect(DEFAULT_LIMITS.pro.capacity).toBe(-1);
    expect(DEFAULT_LIMITS.free.capacity).toBeGreaterThan(0);
    expect(DEFAULT_LIMITS.anon.capacity).toBeLessThan(DEFAULT_LIMITS.free.capacity);
  });
});
