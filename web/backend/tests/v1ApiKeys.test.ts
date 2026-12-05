import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Router } from 'express';

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();
const mockRequireAuthOrSession = vi.fn();

vi.mock('../middleware/apiKeyAuth.js', async () => {
  const actual = await vi.importActual('../middleware/apiKeyAuth.js');
  return {
    ...actual,
    requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
      const rawKey = req.headers['x-api-key'];
      if (!['good-key', 'read-key'].includes(rawKey)) {
        return res.status(401).json({ error: 'API key required' });
      }
      const scopes = rawKey === 'good-key' ? ['admin:*'] : ['projects:read'];
      if (opts.scopes?.some((scope) => !scopes.includes(scope))) {
        return res.status(403).json({ error: `Missing required scope: ${opts.scopes[0]}` });
      }
      req.userId = 'api-user';
      req.apiKey = { scopes, prefix: rawKey === 'good-key' ? 'cb_live_self' : 'cb_live_read' };
      next();
    },
  };
});

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (...args: any[]) => mockRequireAuthOrSession(...args),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: {},
  internal: {
    apiKeys: {
      create: 'apiKeys.create',
      listByUser: 'apiKeys.listByUser',
      revoke: 'apiKeys.revoke',
      rotate: 'apiKeys.rotate',
      setBudget: 'apiKeys.setBudget',
    },
  },
}));

// The route uses a computed dynamic import (['..','..','..','convex','_generated','api.js'].join('/'))
// which Vitest on Node<22 resolves to '/convex/_generated/api.js' (broken relative resolution
// in the load-hook-transformed module). Register the mock under that absolute path so the
// route's runtime import is intercepted correctly.
vi.mock('/convex/_generated/api.js', () => ({
  api: {},
  internal: {
    apiKeys: {
      create: 'apiKeys.create',
      listByUser: 'apiKeys.listByUser',
      revoke: 'apiKeys.revoke',
      rotate: 'apiKeys.rotate',
      setBudget: 'apiKeys.setBudget',
    },
  },
}));

import apiKeysRoutes from '../routes/v1/apiKeys.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';

type RouteRequest = {
  headers: Record<string, string>;
  body?: unknown;
  params: Record<string, string>;
  auth?: { sub?: string };
  userId?: string | null;
  apiKey?: { scopes?: string[] };
  session?: { userId?: string };
  user?: { id?: string };
};

type RouteResponse = {
  statusCode: number;
  body: unknown;
  status: (code: number) => RouteResponse;
  json: (data: unknown) => RouteResponse;
};

function makeResponse(): RouteResponse {
  return {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this.body = data;
      return this;
    },
  };
}

function getRouteHandlers(router: Router, method: 'get' | 'post' | 'patch' | 'delete', path: string) {
  const layer = (router as any).stack.find((entry: any) =>
    entry.route?.path === path && entry.route.methods?.[method],
  );
  if (!layer) throw new Error(`Route not found: ${method.toUpperCase()} ${path}`);
  return layer.route.stack.map((entry: any) => entry.handle);
}

async function runRoute(
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  req: Partial<RouteRequest> = {},
) {
  const handlers = getRouteHandlers(apiKeysRoutes as unknown as Router, method, path);
  const request = {
    headers: {},
    body: undefined,
    params: {},
    ...req,
  } as RouteRequest;
  const response = makeResponse();

  async function dispatch(index: number): Promise<void> {
    const handler = handlers[index];
    if (!handler) return;
    await new Promise<void>((resolve, reject) => {
      let nextCalled = false;
      const next = (err?: unknown) => {
        if (err) {
          reject(err);
          return;
        }
        nextCalled = true;
        dispatch(index + 1).then(resolve, reject);
      };

      Promise.resolve(handler(request, response, next)).then(() => {
        if (!nextCalled) resolve();
      }, reject);
    });
  }

  await dispatch(0);
  return response;
}

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockConvexMutation.mockReset();
  mockRequireAuthOrSession.mockReset();
  mockRequireAuthOrSession.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = { sub: 'session-user', client_id: 'session' };
    next();
  });
});

describe('bearer-token callers', () => {
  // A CLI / device-flow JWT reaches requireAuthOrSession as client_id !== 'session'.
  beforeEach(() => {
    mockRequireAuthOrSession.mockImplementation((req: any, _res: any, next: any) => {
      req.auth = { sub: 'session-user', client_id: 'codebase-cli', scopes: ['inference'] };
      next();
    });
  });

  it.each([
    ['post', '/api/v1/api-keys', { body: { name: 'x', scopes: ['builds:write'] } }],
    ['patch', '/api/v1/api-keys/:prefix', { params: { prefix: 'cb_live_other' }, body: { budgetCredits: null } }],
    ['delete', '/api/v1/api-keys/:prefix', { params: { prefix: 'cb_live_other' } }],
    ['post', '/api/v1/api-keys/:prefix/rotate', { params: { prefix: 'cb_live_other' } }],
  ] as const)('cannot %s %s', async (method, path, req) => {
    const res = await runRoute(method, path, req as any);
    expect(res.statusCode).toBe(403);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('may still list keys', async () => {
    mockConvexQuery.mockResolvedValueOnce([]);
    const res = await runRoute('get', '/api/v1/api-keys');
    expect(res.statusCode).toBe(200);
  });
});

describe('v1 api keys routes', () => {
  it('creates and persists a key for browser-backed settings auth', async () => {
    mockConvexMutation.mockResolvedValueOnce({ _id: 'key-1' });

    const res = await runRoute('post', '/api/v1/api-keys', {
      body: {
        name: 'Desktop automation',
        scopes: ['projects:read', 'projects:write'],
      },
    });

    expect(res.statusCode).toBe(201);
    expect(mockRequireAuthOrSession).toHaveBeenCalledTimes(1);
    expect(mockConvexMutation).toHaveBeenCalledTimes(1);
    expect(mockConvexMutation.mock.calls[0]?.[0]).toBe('apiKeys.create');
    expect(mockConvexMutation.mock.calls[0]?.[1]).toMatchObject({
      userId: 'session-user',
      name: 'Desktop automation',
      scopes: ['projects:read', 'projects:write'],
      environment: 'live',
    });
    expect(res.body).toMatchObject({
      name: 'Desktop automation',
      scopes: ['projects:read', 'projects:write'],
      environment: 'live',
    });
    expect(typeof (res.body as any).key).toBe('string');
    expect((res.body as any).key.startsWith('cb_live_')).toBe(true);
  });

  it('allows a narrow inference-only key for hosted agent services', async () => {
    mockConvexMutation.mockResolvedValueOnce({ _id: 'key-inference' });

    const res = await runRoute('post', '/api/v1/api-keys', {
      body: {
        name: 'Short-lived hosted search',
        scopes: ['inference'],
        environment: 'test',
        expiresInDays: 1,
      },
    });

    expect(res.statusCode).toBe(201);
    expect(mockConvexMutation.mock.calls[0]?.[1]).toMatchObject({
      userId: 'session-user',
      scopes: ['inference'],
      environment: 'test',
      expiresAt: expect.any(Number),
    });
    expect(res.body).toMatchObject({
      scopes: ['inference'],
      environment: 'test',
      expiresAt: expect.any(Number),
    });
  });

  it('blocks a session user from minting an admin:* key (C2)', async () => {
    const res = await runRoute('post', '/api/v1/api-keys', {
      body: { name: 'pwn', scopes: ['admin:*'] },
    });
    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({ error: expect.stringContaining('admin:*') });
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('blocks a session user from minting chat:admin (C2)', async () => {
    const res = await runRoute('post', '/api/v1/api-keys', {
      body: { name: 'pwn', scopes: ['chat:read', 'chat:admin'] },
    });
    expect(res.statusCode).toBe(403);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('lets an admin:* key holder mint privileged scopes', async () => {
    mockConvexMutation.mockResolvedValueOnce({ _id: 'key-admin' });
    const res = await runRoute('post', '/api/v1/api-keys', {
      headers: { 'x-api-key': 'good-key' },
      body: { name: 'service', scopes: ['admin:*'] },
    });
    expect(res.statusCode).toBe(201);
    expect(mockConvexMutation).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed create requests before minting a key', async () => {
    const res = await runRoute('post', '/api/v1/api-keys', {
      body: {
        name: 'Bad expiry',
        scopes: ['projects:read'],
        environment: 'live',
        expiresInDays: '90',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: 'expiresInDays must be an integer from 1 to 3650' });
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('requires admin scope for API-key-authenticated key management', async () => {
    const res = await runRoute('get', '/api/v1/api-keys', {
      headers: { 'x-api-key': 'read-key' },
    });

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Missing required scope: admin:*' });
    expect(mockConvexQuery).not.toHaveBeenCalled();
  });

  it('lists stored keys instead of returning an empty placeholder array', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        prefix: 'cb_live_1',
        name: 'Primary',
        scopes: ['projects:read'],
        environment: 'live',
        lastUsedAt: 123,
        expiresAt: null,
        createdAt: 111,
        revokedAt: null,
      },
      {
        prefix: 'cb_live_2',
        name: 'Revoked',
        scopes: ['projects:read'],
        environment: 'live',
        lastUsedAt: null,
        expiresAt: null,
        createdAt: 222,
        revokedAt: 999,
      },
    ]);

    const res = await runRoute('get', '/api/v1/api-keys', {
      headers: { 'x-api-key': 'good-key' },
    });

    expect(res.statusCode).toBe(200);
    expect(mockConvexQuery).toHaveBeenCalledWith('apiKeys.listByUser', { userId: 'api-user' });
    expect(res.body).toEqual({
      keys: [
        {
          prefix: 'cb_live_1',
          name: 'Primary',
          scopes: ['projects:read'],
          environment: 'live',
          lastUsedAt: 123,
          expiresAt: null,
          createdAt: 111,
          budgetCredits: null,
          creditsSpent: 0,
          creditsRemaining: null,
          buildCount: 0,
          lastBuildAt: null,
        },
      ],
    });
  });

  it('rotates an existing key using the stored key record', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        prefix: 'cb_live_old',
        name: 'Primary',
        scopes: ['projects:read'],
        environment: 'live',
        expiresAt: null,
        revokedAt: null,
      },
    ]);
    mockConvexMutation.mockResolvedValue({ ok: true });

    const res = await runRoute('post', '/api/v1/api-keys/:prefix/rotate', {
      headers: { 'x-api-key': 'good-key' },
      params: { prefix: 'cb_live_old' },
    });

    expect(res.statusCode).toBe(200);
    expect(mockConvexQuery).toHaveBeenCalledWith('apiKeys.listByUser', { userId: 'api-user' });
    // One atomic mutation builds the new key from the live old row and
    // revokes it, so spend recorded mid-rotation is not lost.
    expect(mockConvexMutation).toHaveBeenCalledTimes(1);
    expect(mockConvexMutation).toHaveBeenCalledWith('apiKeys.rotate', expect.objectContaining({
      userId: 'api-user',
      oldPrefix: 'cb_live_old',
      newPrefix: expect.stringMatching(/^cb_live_/),
      newKeyHash: expect.any(String),
    }));
    expect((res.body as any).revokedPrefix).toBe('cb_live_old');
    expect(typeof (res.body as any).newKey).toBe('string');
    expect((res.body as any).newKey.startsWith('cb_live_')).toBe(true);
  });

  it('marks MCP connector grants as connected apps in the list', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        prefix: 'cb_mcp_grant0001', name: 'Claude', scopes: ['builds:write'], environment: 'live',
        lastUsedAt: null, expiresAt: null, createdAt: 1, revokedAt: null, oauthClientId: 'mcp_client',
        budgetCredits: 5000, creditsSpent: 10,
      },
    ]);
    const res = await runRoute('get', '/api/v1/api-keys', { headers: { 'x-api-key': 'good-key' } });
    expect((res.body as any).keys[0]).toMatchObject({
      prefix: 'cb_mcp_grant0001', connectedApp: true, budgetCredits: 5000, creditsRemaining: 4990,
    });
    expect((res.body as any).keys[0].oauthClientId).toBeUndefined();
  });

  it('reports a key revoked mid-rotation as not found', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      { prefix: 'cb_live_old', name: 'Primary', scopes: [], environment: 'live', expiresAt: null, revokedAt: null },
    ]);
    mockConvexMutation.mockResolvedValue({ ok: false, reason: 'not_found' });
    const res = await runRoute('post', '/api/v1/api-keys/:prefix/rotate', {
      headers: { 'x-api-key': 'good-key' },
      params: { prefix: 'cb_live_old' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('refuses to rotate a connected app, which has no secret to replace', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        prefix: 'cb_mcp_grant0001', name: 'Claude', scopes: ['builds:write'], environment: 'live',
        expiresAt: null, revokedAt: null, oauthClientId: 'mcp_client',
      },
    ]);
    const res = await runRoute('post', '/api/v1/api-keys/:prefix/rotate', {
      headers: { 'x-api-key': 'good-key' },
      params: { prefix: 'cb_mcp_grant0001' },
    });
    expect(res.statusCode).toBe(400);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('documents rotate as session- or api-key-authenticated', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    const operation = spec.paths['/api/v1/api-keys/{prefix}/rotate']?.post;

    expect(operation).toBeTruthy();
    expect(operation.security).toEqual([
      { BearerAuth: [] },
      { ApiKeyAuth: [] },
    ]);
  });
});

describe('v1 api key spending budgets', () => {
  it('stores an owner-set budget on create', async () => {
    mockConvexMutation.mockResolvedValueOnce({ _id: 'key-1' });
    const res = await runRoute('post', '/api/v1/api-keys', {
      body: { name: 'Agent', scopes: ['builds:write'], budgetCredits: 500 },
    });
    expect(res.statusCode).toBe(201);
    expect(mockConvexMutation.mock.calls[0]?.[1]).toMatchObject({ budgetCredits: 500 });
    expect(res.body).toMatchObject({ budgetCredits: 500 });
  });

  it('creates an unlimited key when no budget is given', async () => {
    mockConvexMutation.mockResolvedValueOnce({ _id: 'key-1' });
    const res = await runRoute('post', '/api/v1/api-keys', {
      body: { name: 'Agent', scopes: ['builds:write'] },
    });
    expect(res.statusCode).toBe(201);
    expect(mockConvexMutation.mock.calls[0]?.[1]).toMatchObject({ budgetCredits: null });
    expect(res.body).toMatchObject({ budgetCredits: null });
  });

  it.each([-1, 1.5, '500', 1e10])('rejects budgetCredits=%s before minting', async (budgetCredits) => {
    const res = await runRoute('post', '/api/v1/api-keys', {
      body: { name: 'Agent', scopes: ['builds:write'], budgetCredits },
    });
    expect(res.statusCode).toBe(400);
    expect((res.body as any).error).toMatch(/budgetCredits/);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('lists per-key usage against the budget', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        prefix: 'cb_live_1', name: 'Agent', scopes: ['builds:write'], environment: 'live',
        lastUsedAt: 500, expiresAt: null, createdAt: 100, revokedAt: null,
        budgetCredits: 1000, creditsSpent: 1250, buildCount: 7, lastBuildAt: 450,
      },
    ]);
    const res = await runRoute('get', '/api/v1/api-keys');
    expect(res.statusCode).toBe(200);
    expect((res.body as any).keys[0]).toMatchObject({
      budgetCredits: 1000,
      creditsSpent: 1250,
      // Never negative: a build can finish a little past the line.
      creditsRemaining: 0,
      buildCount: 7,
      lastBuildAt: 450,
      lastUsedAt: 500,
    });
  });

  it('lets the owner change a budget', async () => {
    mockConvexMutation.mockResolvedValueOnce({ budgetCredits: 2000, creditsSpent: 300 });
    const res = await runRoute('patch', '/api/v1/api-keys/:prefix', {
      params: { prefix: 'cb_live_1' },
      body: { budgetCredits: 2000 },
    });
    expect(res.statusCode).toBe(200);
    expect(mockConvexMutation).toHaveBeenCalledWith('apiKeys.setBudget', {
      userId: 'session-user', prefix: 'cb_live_1', budgetCredits: 2000,
    });
    expect(res.body).toEqual({
      prefix: 'cb_live_1', budgetCredits: 2000, creditsSpent: 300, creditsRemaining: 1700,
    });
  });

  it('lets the owner remove a budget with null', async () => {
    mockConvexMutation.mockResolvedValueOnce({ budgetCredits: null, creditsSpent: 300 });
    const res = await runRoute('patch', '/api/v1/api-keys/:prefix', {
      params: { prefix: 'cb_live_1' },
      body: { budgetCredits: null },
    });
    expect(res.statusCode).toBe(200);
    expect((res.body as any).creditsRemaining).toBeNull();
  });

  it('requires budgetCredits in the patch body', async () => {
    const res = await runRoute('patch', '/api/v1/api-keys/:prefix', {
      params: { prefix: 'cb_live_1' },
      body: { name: 'x' },
    });
    expect(res.statusCode).toBe(400);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('returns 404 for a key the caller does not own or that is revoked', async () => {
    mockConvexMutation.mockResolvedValueOnce(null);
    const res = await runRoute('patch', '/api/v1/api-keys/:prefix', {
      params: { prefix: 'cb_live_other' },
      body: { budgetCredits: 10 },
    });
    expect(res.statusCode).toBe(404);
  });

  it('stops an agent from raising the budget of the key it is using', async () => {
    const res = await runRoute('patch', '/api/v1/api-keys/:prefix', {
      headers: { 'x-api-key': 'good-key' },
      params: { prefix: 'cb_live_self' },
      body: { budgetCredits: 999999 },
    });
    expect(res.statusCode).toBe(403);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('carries the budget and usage across rotation so a new secret is not a reset', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        prefix: 'cb_live_old', name: 'Agent', scopes: ['builds:write'], environment: 'live',
        expiresAt: null, revokedAt: null, budgetCredits: 800, creditsSpent: 120, buildCount: 3,
      },
    ]);
    mockConvexMutation.mockResolvedValue({ ok: true });
    const res = await runRoute('post', '/api/v1/api-keys/:prefix/rotate', {
      params: { prefix: 'cb_live_old' },
    });
    expect(res.statusCode).toBe(200);
    // Budget and usage are copied from the live row inside apiKeys.rotate
    // (convex/tests/apiKeys.touchRotate.test.ts), not from this stale read.
    expect(mockConvexMutation).toHaveBeenCalledWith('apiKeys.rotate', expect.objectContaining({
      oldPrefix: 'cb_live_old',
    }));
  });

  it('revokes a key and 404s an unknown one', async () => {
    mockConvexMutation.mockResolvedValueOnce({ revoked: true });
    const ok = await runRoute('delete', '/api/v1/api-keys/:prefix', { params: { prefix: 'cb_live_1' } });
    expect(ok.statusCode).toBe(200);
    expect(mockConvexMutation).toHaveBeenCalledWith('apiKeys.revoke', { userId: 'session-user', prefix: 'cb_live_1' });

    mockConvexMutation.mockResolvedValueOnce(null);
    const missing = await runRoute('delete', '/api/v1/api-keys/:prefix', { params: { prefix: 'nope' } });
    expect(missing.statusCode).toBe(404);
  });
});
