/**
 * Idempotency-Key on the v1 build-starting routes: a retried POST must not
 * start or pre-charge a second build.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createFakeRedis } from './helpers/fakeRedis.js';

const {
  mockCreateSession,
  mockGetSession,
  mockRestoreSession,
  mockRunBuildTurn,
  mockCheckBuildAllowed,
  mockResolveScaffold,
  redisRef,
} = vi.hoisted(() => ({
  mockCreateSession: vi.fn(),
  mockGetSession: vi.fn(),
  mockRestoreSession: vi.fn(),
  mockRunBuildTurn: vi.fn(),
  mockCheckBuildAllowed: vi.fn(),
  mockResolveScaffold: vi.fn(),
  redisRef: { current: null as any },
}));

vi.mock('../lib/redis.js', () => ({ getRedisClient: () => redisRef.current }));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, res: any, next: any) => {
    const users: Record<string, string> = { 'writer-key': 'api-user', 'other-key': 'other-user' };
    const userId = users[String(req.headers['x-api-key'] || '')];
    if (!userId) return res.status(401).json({ error: 'API key required' });
    req.userId = userId;
    req.apiKey = { scopes: ['builds:read', 'builds:write'] };
    return next();
  },
}));

vi.mock('../middleware/rateLimit.js', () => ({
  deriveBuildCreationIdentity: () => ({ key: 'u:test', tier: 'free' }),
  normalizeRateLimitTier: (tier: string) => tier,
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../agent/sessionManager.js', () => ({
  createSession: (...args: any[]) => mockCreateSession(...args),
  getSession: (...args: any[]) => mockGetSession(...args),
  restoreSession: (...args: any[]) => mockRestoreSession(...args),
  switchModel: vi.fn(),
  sessions: new Map(),
}));

vi.mock('../services/projectService.js', () => ({ projectService: { getProject: vi.fn() } }));
vi.mock('../services/scaffoldResolver.js', () => ({
  resolveScaffoldFromQA: (...args: any[]) => mockResolveScaffold(...args),
}));

vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: (...args: any[]) => mockRunBuildTurn(...args),
  stopBuild: vi.fn(() => false),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../lib/convexClient.js', () => ({ convexMutation: vi.fn(async () => undefined) }));

vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...args: any[]) => mockCheckBuildAllowed(...args),
}));

vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: vi.fn(async () => ({ ok: true })),
  stopServer: vi.fn(async () => undefined),
}));

vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'gpt-test' }));

import buildsRoutes from '../routes/v1/builds.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(buildsRoutes);

let created = 0;
const idleSession = {
  sessionId: 'sess-1',
  userId: 'api-user',
  projectId: 'proj-1',
  model: 'gpt-test',
  originalPrompt: 'Build the dashboard',
  state: 'idle',
};

beforeEach(() => {
  redisRef.current = createFakeRedis();
  created = 0;
  mockCreateSession.mockReset();
  mockCreateSession.mockImplementation(async () => {
    created += 1;
    return {
      entry: { sessionId: `new-${created}`, projectId: `proj-new-${created}`, userId: 'api-user', model: 'gpt-test' },
    };
  });
  mockGetSession.mockReset();
  mockGetSession.mockImplementation((id: string) => (id === 'sess-1' ? { ...idleSession } : undefined));
  mockRestoreSession.mockReset();
  mockRestoreSession.mockResolvedValue(null);
  mockRunBuildTurn.mockReset();
  mockRunBuildTurn.mockResolvedValue(undefined);
  mockCheckBuildAllowed.mockReset();
  mockCheckBuildAllowed.mockResolvedValue({ allowed: true });
  mockResolveScaffold.mockReset();
  mockResolveScaffold.mockResolvedValue({ scaffoldId: 'scaffold-static' });
});

const create = (body: unknown, key?: string, apiKey = 'writer-key') => invokeJson(app, 'POST', '/api/v1/builds', {
  headers: { 'x-api-key': apiKey, ...(key ? { 'idempotency-key': key } : {}) },
  body,
});

describe('POST /api/v1/builds with Idempotency-Key', () => {
  it('returns the original session for a repeated request and starts one build', async () => {
    const first = await create({ prompt: 'Build a todo app' }, 'agent-req-1');
    const second = await create({ prompt: 'Build a todo app' }, 'agent-req-1');

    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(second.json).toEqual(first.json);
    expect((second.json as any).sessionId).toBe('new-1');
    expect(mockCreateSession).toHaveBeenCalledTimes(1);
    expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
    expect(mockCheckBuildAllowed).toHaveBeenCalledTimes(1);
  });

  it('answers 202 for a session created without a model, so a retry cannot start a second build', async () => {
    mockCreateSession.mockImplementationOnce(async () => {
      created += 1;
      return { entry: { sessionId: 'new-nomodel', projectId: 'proj-nomodel', userId: 'api-user', model: '' } };
    });
    const first = await create({ prompt: 'Build a todo app' }, 'agent-req-nomodel');
    const retry = await create({ prompt: 'Build a todo app' }, 'agent-req-nomodel');

    expect(first.status).toBe(202);
    expect((first.json as any).model).toBe('gpt-test');
    expect(retry.status).toBe(202);
    expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
  });

  it('409s a reused key with a different prompt', async () => {
    await create({ prompt: 'Build a todo app' }, 'agent-req-1');
    const res = await create({ prompt: 'Build a chess game' }, 'agent-req-1');

    expect(res.status).toBe(409);
    expect(res.json).toMatchObject({ error: 'idempotency_key_reused' });
    expect(mockCreateSession).toHaveBeenCalledTimes(1);
  });

  it('starts only one build for concurrent duplicates', async () => {
    const results = await Promise.all([
      create({ prompt: 'Build a todo app' }, 'agent-req-1'),
      create({ prompt: 'Build a todo app' }, 'agent-req-1'),
      create({ prompt: 'Build a todo app' }, 'agent-req-1'),
    ]);

    expect(mockCreateSession).toHaveBeenCalledTimes(1);
    expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.status === 202)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
  });

  it('does not share keys between users', async () => {
    await create({ prompt: 'Build a todo app' }, 'agent-req-1');
    const other = await create({ prompt: 'Build a todo app' }, 'agent-req-1', 'other-key');

    expect(other.status).toBe(202);
    expect(mockCreateSession).toHaveBeenCalledTimes(2);
  });

  it('lets a refused build be retried with the same key', async () => {
    mockCheckBuildAllowed.mockResolvedValueOnce({ allowed: false, code: 'insufficient-credits', reason: 'Top up' });
    const refused = await create({ prompt: 'Build a todo app' }, 'agent-req-1');
    expect(refused.status).toBe(402);

    const retried = await create({ prompt: 'Build a todo app' }, 'agent-req-1');
    expect(retried.status).toBe(202);
    expect(mockCreateSession).toHaveBeenCalledTimes(1);
  });

  it('builds every time without a key', async () => {
    await create({ prompt: 'Build a todo app' });
    await create({ prompt: 'Build a todo app' });
    expect(mockCreateSession).toHaveBeenCalledTimes(2);
  });

  it('refuses to start a build when the key cannot be recorded', async () => {
    redisRef.current.set = vi.fn(async () => { throw new Error('redis down'); });
    const res = await create({ prompt: 'Build a todo app' }, 'agent-req-1');

    expect(res.status).toBe(503);
    expect(mockCreateSession).not.toHaveBeenCalled();
  });
});

describe('build follow-up routes with Idempotency-Key', () => {
  for (const action of ['retry', 'resume']) {
    it(`replays POST /${action} instead of starting a second turn`, async () => {
      const send = () => invokeJson(app, 'POST', `/api/v1/builds/sess-1/${action}`, {
        headers: { 'x-api-key': 'writer-key', 'idempotency-key': `${action}-1` },
        body: { prompt: 'Fix the header' },
      });

      const first = await send();
      const second = await send();

      expect(first.status).toBe(202);
      expect(second.status).toBe(202);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
    });
  }
});
