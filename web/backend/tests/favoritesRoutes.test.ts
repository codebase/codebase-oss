/**
 * Favorites routes — ownership policy (code-9frh Phase 1).
 *
 * favorites.add/remove are internal-only Convex mutations now; these
 * routes are the only path. Contract: anonymous ids pass, a real userId
 * must be proven by JWT or session cookie, and a caller can never write
 * into another user's favorites by naming them in the body.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';

const mockVerifyJWT = vi.fn();
const mockGetSessionExternalId = vi.fn();
const mockConvexMutation = vi.fn();

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  verifyJWT: (...args: any[]) => mockVerifyJWT(...args),
  getSessionExternalId: (...args: any[]) => mockGetSessionExternalId(...args),
  // routes/sessions.js (which exports requireSessionOwner) also imports this.
  requireAuthOrSession: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../lib/env.js', () => ({
  env: { QA_TOKEN: 'QA_TEST-1337-victim' },
  isProd: false,
}));
vi.mock('../services/sessionService.js', () => ({
  saveSession: vi.fn(),
  getUserSessions: vi.fn(async () => []),
  getSession: vi.fn(async () => null),
  deleteSession: vi.fn(async () => true),
}));
vi.mock('../services/projectService.js', () => ({
  projectService: {
    baseOutputDir: '/tmp/projects',
    getProjectById: vi.fn(() => null),
    toRelativePath: vi.fn((p: any) => p),
    toAbsolutePath: vi.fn((p: any) => p),
  },
}));
vi.mock('../lib/convexClient.js', () => ({
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
  convexQuery: vi.fn(),
  isConvexAvailable: () => true,
}));
vi.mock('../../convex/_generated/api.js', () => ({
  api: new Proxy({}, { get: () => new Proxy({}, { get: () => ({}) }) }),
  internal: new Proxy({}, { get: () => new Proxy({}, { get: () => ({}) }) }),
}));

import favoritesRoutes from '../routes/favorites.js';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(favoritesRoutes);
  return app;
}

async function request(
  app: express.Express,
  method: string,
  path: string,
  opts: { body?: any; headers?: Record<string, string> } = {},
) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address() as any;
      try {
        const res = await fetch(`http://localhost:${addr.port}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        });
        const json = await res.json().catch(() => null);
        resolve({ status: res.status, body: json });
      } finally {
        server.close();
      }
    });
  });
}

const ADD_BODY = {
  userId: 'victim',
  targetType: 'project',
  targetId: 'p1',
  label: 'My Project',
};

beforeEach(() => {
  vi.clearAllMocks();
  mockVerifyJWT.mockReturnValue(null);
  mockGetSessionExternalId.mockResolvedValue(null);
  mockConvexMutation.mockResolvedValue(undefined);
});

describe('favorites routes ownership (code-9frh)', () => {
  it('rejects a real userId without any proof of identity', async () => {
    const res = await request(createTestApp(), 'POST', '/favorites', { body: ADD_BODY });
    expect(res.status).toBe(403);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('rejects a session user naming someone else', async () => {
    mockGetSessionExternalId.mockResolvedValue('attacker');
    const res = await request(createTestApp(), 'POST', '/favorites', { body: ADD_BODY });
    expect(res.status).toBe(403);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('accepts the session user adding their own favorite', async () => {
    mockGetSessionExternalId.mockResolvedValue('victim');
    const res = await request(createTestApp(), 'POST', '/favorites', { body: ADD_BODY });
    expect(res.status).toBe(200);
    const args = mockConvexMutation.mock.calls[0]![1];
    expect(args).toMatchObject({ userId: 'victim', targetType: 'project', targetId: 'p1' });
  });

  it('lets anonymous ids through (no account behind them)', async () => {
    const res = await request(createTestApp(), 'POST', '/favorites', {
      body: { ...ADD_BODY, userId: 'anon_abc123' },
    });
    expect(res.status).toBe(200);
  });

  it('validates targetType', async () => {
    mockGetSessionExternalId.mockResolvedValue('victim');
    const res = await request(createTestApp(), 'POST', '/favorites', {
      body: { ...ADD_BODY, targetType: 'spaceship' },
    });
    expect(res.status).toBe(400);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('delete enforces the same ownership policy', async () => {
    const denied = await request(createTestApp(), 'DELETE', '/favorites/p1', {
      body: { userId: 'victim' },
    });
    expect(denied.status).toBe(403);

    mockGetSessionExternalId.mockResolvedValue('victim');
    const ok = await request(createTestApp(), 'DELETE', '/favorites/p1', {
      body: { userId: 'victim' },
    });
    expect(ok.status).toBe(200);
    const args = mockConvexMutation.mock.calls[0]![1];
    expect(args).toMatchObject({ userId: 'victim', targetId: 'p1' });
  });
});
