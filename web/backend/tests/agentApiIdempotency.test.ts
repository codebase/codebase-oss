/**
 * Idempotency-Key on the synchronous headless build (POST /agent/build).
 * The request holds the connection for the whole build, so a client timeout
 * followed by a retry is the common case this has to absorb.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createFakeRedis } from './helpers/fakeRedis.js';

const mocks = vi.hoisted(() => {
  // agentApi reads its partner keys at import time.
  process.env.AGENT_API_KEYS = 'partner-a,partner-b';
  return {
    redis: null as any,
    createSession: vi.fn(),
    runBuildTurn: vi.fn(),
  };
});

vi.mock('../lib/redis.js', () => ({ getRedisClient: () => mocks.redis }));
vi.mock('../lib/env.js', () => ({ env: {}, isProd: false, isDev: false, isTest: true }));
vi.mock('../agent/sessionManager.js', () => ({
  createSession: (...a: any[]) => mocks.createSession(...a),
  persistSession: vi.fn(),
}));
vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: (...a: any[]) => mocks.runBuildTurn(...a),
}));
vi.mock('../agent/buildEventSink.js', () => ({
  createCollectingBuildEventSink: () => ({ events: [{ type: 'file-created', filePath: 'index.html' }] }),
}));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'test-model' }));
vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  planNeedsBackend: () => false,
  detectBackendNeeds: () => false,
  provisionBackend: vi.fn(),
}));
vi.mock('../lib/backendCapability.js', () => ({ ensureBackendCapability: vi.fn(async () => false) }));
vi.mock('../lib/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../services/projectService.js', () => ({ projectService: {} }));
vi.mock('../lib/convexClient.js', () => ({ convexQuery: vi.fn(async () => null) }));
vi.mock('../middleware/apiKeyAuth.js', () => ({ hashKey: (k: string) => `hash:${k}` }));
vi.mock('../services/projectExportService.js', () => ({ appendProjectSource: vi.fn() }));
vi.mock('../ws/agentsmd.js', () => ({ writeAgentsMd: vi.fn(async () => undefined) }));
vi.mock('../services/scaffoldResolver.js', () => ({
  resolveScaffoldFromQA: vi.fn(async () => ({ scaffoldId: 'scaffold-static' })),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import agentApiRoutes from '../routes/agentApi.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(agentApiRoutes);

let built = 0;

beforeEach(() => {
  mocks.redis = createFakeRedis();
  built = 0;
  mocks.createSession.mockReset();
  mocks.createSession.mockImplementation(async () => {
    built += 1;
    return { entry: { sessionId: `s-${built}`, projectDir: null }, project: { id: `proj-${built}` } };
  });
  mocks.runBuildTurn.mockReset();
  mocks.runBuildTurn.mockResolvedValue(undefined);
});

const build = (body: unknown, key?: string, partner = 'partner-a') => invokeJson(app, 'POST', '/agent/build', {
  headers: { authorization: `Bearer ${partner}`, ...(key ? { 'idempotency-key': key } : {}) },
  body,
});

describe('POST /agent/build with Idempotency-Key', () => {
  it('returns the finished build instead of building again', async () => {
    const first = await build({ prompt: 'Landing page' }, 'job-42');
    const second = await build({ prompt: 'Landing page' }, 'job-42');

    expect(first.status).toBe(200);
    expect((first.json as any).projectId).toBe('proj-1');
    expect(second.status).toBe(200);
    expect(second.json).toEqual(first.json);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(mocks.runBuildTurn).toHaveBeenCalledTimes(1);
  });

  it('409s a duplicate that arrives while the first build is still running', async () => {
    let finish!: () => void;
    mocks.runBuildTurn.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));

    const first = build({ prompt: 'Landing page' }, 'job-42');
    await new Promise((r) => setTimeout(r, 5));
    const dup = await build({ prompt: 'Landing page' }, 'job-42');

    expect(dup.status).toBe(409);
    expect(dup.json).toMatchObject({ error: 'idempotency_request_in_progress' });
    finish();
    expect((await first).status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
  });

  it('409s a reused key with a different prompt', async () => {
    await build({ prompt: 'Landing page' }, 'job-42');
    const res = await build({ prompt: 'Chess game' }, 'job-42');

    expect(res.status).toBe(409);
    expect(res.json).toMatchObject({ error: 'idempotency_key_reused' });
  });

  it('scopes keys to the calling API key', async () => {
    await build({ prompt: 'Landing page' }, 'job-42', 'partner-a');
    const other = await build({ prompt: 'Landing page' }, 'job-42', 'partner-b');

    expect(other.status).toBe(200);
    expect(other.headers['idempotent-replayed']).toBeUndefined();
    expect(mocks.createSession).toHaveBeenCalledTimes(2);
  });

  it('lets a failed build be retried with the same key', async () => {
    mocks.runBuildTurn.mockRejectedValueOnce(new Error('provider down'));
    const failed = await build({ prompt: 'Landing page' }, 'job-42');
    expect(failed.status).toBe(500);

    const retried = await build({ prompt: 'Landing page' }, 'job-42');
    expect(retried.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledTimes(2);
  });

  it('advertises the header in the tool schema', async () => {
    const res = await invokeJson(app, 'GET', '/agent/schema');
    expect(JSON.stringify(res.json)).toContain('Idempotency-Key');
  });
});
