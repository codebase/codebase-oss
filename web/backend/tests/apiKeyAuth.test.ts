/**
 * API Key Auth middleware — contract tests (Q-79)
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  internal: {
    apiKeys: {
      getByHash: 'apiKeys.getByHash',
      touch: 'apiKeys.touch',
    },
  },
}));

// The middleware does a computed dynamic import:
//   import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))
// Vitest cannot statically intercept computed strings, so it resolves the
// module id relative to its own virtual root, yielding '/convex/_generated/api.js'.
// Register a second mock for that id so the unit path reaches convexQuery.
vi.mock('/convex/_generated/api.js', () => ({
  internal: {
    apiKeys: {
      getByHash: 'apiKeys.getByHash',
      touch: 'apiKeys.touch',
    },
  },
}));

// @ts-expect-error — plain JS module
import { hashKey } from '../middleware/apiKeyAuth.js';
// @ts-expect-error — plain JS module
import { createJWT } from '../routes/oauth.js';

/** Minimal Express req/res doubles for driving the middleware directly. */
function mkReqRes(headers: Record<string, string>) {
  let statusCode = 0;
  let body: Record<string, unknown> = {};
  const req = { headers } as Record<string, unknown>;
  const res = {
    status: (code: number) => { statusCode = code; return res; },
    json: (data: Record<string, unknown>) => { body = data; return res; },
  } as Record<string, unknown>;
  return { req, res, get statusCode() { return statusCode; }, get body() { return body; } };
}

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockConvexMutation.mockReset();
});

describe('hashKey', () => {
  it('returns a 64-char hex SHA-256 digest', () => {
    const hash = hashKey('cb_live_testkey123');
    expect(hash).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(hash)).toBe(true);
  });

  it('is deterministic', () => {
    const a = hashKey('cb_live_abc');
    const b = hashKey('cb_live_abc');
    expect(a).toBe(b);
  });

  it('different keys produce different hashes', () => {
    const a = hashKey('cb_live_key1');
    const b = hashKey('cb_live_key2');
    expect(a).not.toBe(b);
  });
});

describe('requireApiKey — static GATEWAY_API_KEY', () => {
  it('accepts a matching static key and sets req.userId to admin', async () => {
    const origEnv = process.env.GATEWAY_API_KEY;
    process.env.GATEWAY_API_KEY = 'test-static-key';
    try {
      // Re-import to pick up env
      const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
      const middleware = requireApiKey();

      let nextCalled = false;
      const req = { headers: { 'x-api-key': 'test-static-key' } } as Record<string, unknown>;
      const res = {
        status: () => res,
        json: () => res,
      } as Record<string, unknown>;
      await middleware(req, res, () => { nextCalled = true; });

      expect(nextCalled).toBe(true);
      expect(req.userId).toBe('admin');
      expect((req.apiKey as { scopes: string[] }).scopes).toContain('admin:*');
    } finally {
      if (origEnv === undefined) delete process.env.GATEWAY_API_KEY;
      else process.env.GATEWAY_API_KEY = origEnv;
    }
  });

  it('rejects missing key with 401', async () => {
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const middleware = requireApiKey();

    let statusCode = 0;
    let body: Record<string, string> = {};
    const req = { headers: {} } as Record<string, unknown>;
    const res = {
      status: (code: number) => { statusCode = code; return res; },
      json: (data: Record<string, string>) => { body = data; return res; },
    } as Record<string, unknown>;
    await middleware(req, res, () => {});

    expect(statusCode).toBe(401);
    expect(body.error).toContain('API key required');
  });
});

describe('requireApiKey — Convex-backed keys', () => {
  it('validates a stored key and records last-used activity', async () => {
    delete process.env.GATEWAY_API_KEY;
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'convex-user',
      scopes: ['projects:read'],
      revokedAt: null,
      expiresAt: null,
    });
    mockConvexMutation.mockResolvedValueOnce(undefined);

    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const middleware = requireApiKey({ scopes: ['projects:read'] });

    let nextCalled = false;
    let statusCode = 0;
    let body: Record<string, string> = {};
    const req = { headers: { 'x-api-key': 'cb_live_realKey' } } as Record<string, unknown>;
    const res = {
      status: (code: number) => { statusCode = code; return res; },
      json: (data: Record<string, string>) => { body = data; return res; },
    } as Record<string, unknown>;

    await middleware(req, res, () => { nextCalled = true; });

    expect(nextCalled).toBe(true);
    expect(statusCode).toBe(0);
    expect(body).toEqual({});
    expect(req.userId).toBe('convex-user');
    expect(mockConvexQuery).toHaveBeenCalledWith('apiKeys.getByHash', {
      keyHash: hashKey('cb_live_realKey'),
    });
    expect(mockConvexMutation).toHaveBeenCalledWith('apiKeys.touch', {
      keyHash: hashKey('cb_live_realKey'),
    });
  });
});

describe('requireApiKey — OAuth bearer bridge', () => {
  it('accepts a verified JWT bearer and authorizes off its scopes', async () => {
    delete process.env.GATEWAY_API_KEY;
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const token = createJWT({ sub: 'oauth-user', client_id: 'cli', scopes: ['builds:write'] }, 3600);
    const middleware = requireApiKey({ scopes: ['builds:write'] });

    let nextCalled = false;
    const h = mkReqRes({ authorization: `Bearer ${token}` });
    await middleware(h.req, h.res, () => { nextCalled = true; });

    expect(nextCalled).toBe(true);
    expect(h.statusCode).toBe(0);
    expect(h.req.userId).toBe('oauth-user');
    expect((h.req.apiKey as { authType: string }).authType).toBe('oauth');
    // The bridge must never hit the API-key table for a bearer token.
    expect(mockConvexQuery).not.toHaveBeenCalled();
  });

  it('rejects an invalid/garbage bearer with 401 invalid_token', async () => {
    delete process.env.GATEWAY_API_KEY;
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const middleware = requireApiKey({ scopes: ['builds:write'] });

    const h = mkReqRes({ authorization: 'Bearer not.a.jwt' });
    await middleware(h.req, h.res, () => {});

    expect(h.statusCode).toBe(401);
    expect(h.body.error).toBe('invalid_token');
  });

  it('rejects a valid JWT lacking the required scope with 403', async () => {
    delete process.env.GATEWAY_API_KEY;
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const token = createJWT({ sub: 'oauth-user', client_id: 'cli', scopes: ['builds:read'] }, 3600);
    const middleware = requireApiKey({ scopes: ['deploys:write'] });

    const h = mkReqRes({ authorization: `Bearer ${token}` });
    await middleware(h.req, h.res, () => {});

    expect(h.statusCode).toBe(403);
    expect(String(h.body.error)).toContain('deploys:write');
  });

  it('lets X-API-Key take precedence when both are present', async () => {
    delete process.env.GATEWAY_API_KEY;
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'key-user', scopes: ['builds:write'], revokedAt: null, expiresAt: null,
    });
    mockConvexMutation.mockResolvedValueOnce(undefined);
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const token = createJWT({ sub: 'oauth-user', client_id: 'cli', scopes: ['builds:write'] }, 3600);
    const middleware = requireApiKey({ scopes: ['builds:write'] });

    let nextCalled = false;
    const h = mkReqRes({ 'x-api-key': 'cb_live_realKey', authorization: `Bearer ${token}` });
    await middleware(h.req, h.res, () => { nextCalled = true; });

    expect(nextCalled).toBe(true);
    expect(h.req.userId).toBe('key-user'); // key path won, not the JWT
    expect(mockConvexQuery).toHaveBeenCalled();
  });

  it('accepts an OAuth JWT in X-API-Key for Anthropic-compatible clients', async () => {
    delete process.env.GATEWAY_API_KEY;
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const token = createJWT({ sub: 'oauth-user', client_id: 'cli', scopes: ['inference'] }, 3600);
    const middleware = requireApiKey({ scopes: ['inference'] });

    let nextCalled = false;
    const h = mkReqRes({ 'x-api-key': token });
    await middleware(h.req, h.res, () => { nextCalled = true; });

    expect(nextCalled).toBe(true);
    expect(h.req.userId).toBe('oauth-user');
    expect((h.req.apiKey as { authType: string }).authType).toBe('oauth');
    expect(mockConvexQuery).not.toHaveBeenCalled();
  });

  it('falls through to opaque API-key lookup when X-API-Key is not a JWT', async () => {
    delete process.env.GATEWAY_API_KEY;
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'key-user', scopes: ['inference'], revokedAt: null, expiresAt: null,
    });
    mockConvexMutation.mockResolvedValueOnce(undefined);
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const middleware = requireApiKey({ scopes: ['inference'] });

    let nextCalled = false;
    const h = mkReqRes({ 'x-api-key': 'cb_test_opaque' });
    await middleware(h.req, h.res, () => { nextCalled = true; });

    expect(nextCalled).toBe(true);
    expect(h.req.userId).toBe('key-user');
    expect(mockConvexQuery).toHaveBeenCalledWith('apiKeys.getByHash', {
      keyHash: hashKey('cb_test_opaque'),
    });
  });
});

describe('requirePlatformAuth', () => {
  it('maps an issued API key to the req.auth contract used by inference', async () => {
    delete process.env.GATEWAY_API_KEY;
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'key-user',
      clientId: 'key-client',
      scopes: ['inference'],
      revokedAt: null,
      expiresAt: null,
    });
    mockConvexMutation.mockResolvedValueOnce(undefined);
    const { requirePlatformAuth } = await import('../middleware/apiKeyAuth.js');
    const middleware = requirePlatformAuth({ scopes: ['inference'] });

    let nextCalled = false;
    const h = mkReqRes({ 'x-api-key': 'cb_test_inference' });
    await middleware(h.req, h.res, () => { nextCalled = true; });

    expect(nextCalled).toBe(true);
    expect(h.req.auth).toEqual({
      sub: 'key-user',
      scopes: ['inference'],
      client_id: 'key-client',
    });
  });

  it('rejects an issued API key without inference scope', async () => {
    delete process.env.GATEWAY_API_KEY;
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'key-user',
      scopes: ['projects:read'],
      revokedAt: null,
      expiresAt: null,
    });
    const { requirePlatformAuth } = await import('../middleware/apiKeyAuth.js');
    const middleware = requirePlatformAuth({ scopes: ['inference'] });

    const h = mkReqRes({ 'x-api-key': 'cb_test_wrong_scope' });
    await middleware(h.req, h.res, () => {});

    expect(h.statusCode).toBe(403);
    expect(String(h.body.error)).toContain('inference');
  });
});

describe('requireApiKey — expiry and revocation with a budget set', () => {
  it('rejects a revoked key even when it still has budget left', async () => {
    delete process.env.GATEWAY_API_KEY;
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'owner', prefix: 'cb_live_rev', scopes: ['builds:write'],
      revokedAt: Date.now() - 1000, expiresAt: null, budgetCredits: 500, creditsSpent: 0,
    });
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const h = mkReqRes({ 'x-api-key': 'cb_live_revokedKey' });
    let nextCalled = false;
    await requireApiKey({ scopes: ['builds:write'] })(h.req, h.res, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(h.statusCode).toBe(401);
    expect(h.body).toEqual({ error: 'Invalid or revoked API key' });
  });

  it('rejects an expired key even when it still has budget left', async () => {
    delete process.env.GATEWAY_API_KEY;
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'owner', prefix: 'cb_live_exp', scopes: ['builds:write'],
      revokedAt: null, expiresAt: Date.now() - 1, budgetCredits: 500, creditsSpent: 0,
    });
    const { requireApiKey } = await import('../middleware/apiKeyAuth.js');
    const h = mkReqRes({ 'x-api-key': 'cb_live_expiredKey' });
    let nextCalled = false;
    await requireApiKey({ scopes: ['builds:write'] })(h.req, h.res, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(h.statusCode).toBe(401);
    expect(h.body).toEqual({ error: 'API key expired' });
  });
});
