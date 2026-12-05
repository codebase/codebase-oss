/**
 * A reconnecting API agent must be able to read a build's final state after
 * the in-memory session is gone (backend restart, eviction). The v1 build
 * routes fall back to restoreSession — the same durable path the WebSocket
 * reconnect and /sessions/:id/attach use — and keep the ownership rule.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const {
  mockGetSession,
  mockRestoreSession,
  mockRunBuildTurn,
  mockStopBuild,
  mockSessions,
  mockCheckBuildAllowed,
  mockEnsurePreviewRunning,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRestoreSession: vi.fn(),
  mockRunBuildTurn: vi.fn(),
  mockStopBuild: vi.fn(),
  mockSessions: new Map<string, any>(),
  mockCheckBuildAllowed: vi.fn(),
  mockEnsurePreviewRunning: vi.fn(),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    const key = String(req.headers['x-api-key'] || '');
    const records: Record<string, { userId: string; scopes: string[] }> = {
      'writer-key': { userId: 'api-user', scopes: ['builds:read', 'builds:write'] },
      'reader-key': { userId: 'api-user', scopes: ['builds:read'] },
      'other-key': { userId: 'other-user', scopes: ['builds:read', 'builds:write'] },
    };
    const record = records[key];
    if (!record) return res.status(401).json({ error: 'API key required' });
    for (const scope of opts.scopes || []) {
      if (!record.scopes.includes(scope)) return res.status(403).json({ error: `Missing required scope: ${scope}` });
    }
    req.userId = record.userId;
    req.apiKey = { scopes: record.scopes };
    return next();
  },
}));

vi.mock('../middleware/rateLimit.js', () => ({
  deriveBuildCreationIdentity: () => ({ key: 'u:test', tier: 'free' }),
  normalizeRateLimitTier: (tier: string) => tier,
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../agent/sessionManager.js', () => ({
  createSession: vi.fn(),
  getSession: (...args: any[]) => mockGetSession(...args),
  restoreSession: (...args: any[]) => mockRestoreSession(...args),
  switchModel: vi.fn(),
  sessions: mockSessions,
}));

vi.mock('../services/projectService.js', () => ({ projectService: { getProject: vi.fn() } }));

vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: (...args: any[]) => mockRunBuildTurn(...args),
  stopBuild: (...args: any[]) => mockStopBuild(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../lib/convexClient.js', () => ({ convexMutation: vi.fn(async () => undefined) }));

vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...args: any[]) => mockCheckBuildAllowed(...args),
}));

vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: (...args: any[]) => mockEnsurePreviewRunning(...args),
  stopServer: vi.fn(async () => undefined),
}));

vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'gpt-test' }));

import buildsRoutes from '../routes/v1/builds.js';
// @ts-expect-error JS module without types
import { clearBuildEvents } from '../agent/buildEventSink.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(buildsRoutes);

function persistedSession(overrides: Record<string, unknown> = {}) {
  return {
    sessionId: 'sess-gone',
    userId: 'api-user',
    projectId: 'proj-gone',
    projectDir: '/tmp/proj-gone',
    model: 'gpt-test',
    originalPrompt: 'Build the dashboard',
    state: 'idle',
    buildCompleted: true,
    lastBuildOutcome: {
      status: 'completed',
      filesCreated: ['index.html', 'app.js'],
      fileCount: 2,
      finishedAt: 1_785_000_000_000,
    },
    ...overrides,
  };
}

/** restoreSession puts the entry into the live map, as the real one does. */
function restoresTo(entry: any, { buildInterrupted = false } = {}) {
  mockRestoreSession.mockImplementation(async () => {
    mockGetSession.mockImplementation((id: string) => (id === entry.sessionId ? entry : undefined));
    return { entry, metadata: {}, buildInterrupted };
  });
}

beforeEach(() => {
  clearBuildEvents('sess-gone');
  mockSessions.clear();
  mockGetSession.mockReset();
  mockGetSession.mockReturnValue(undefined);
  mockRestoreSession.mockReset();
  mockRestoreSession.mockResolvedValue(null);
  mockRunBuildTurn.mockReset();
  mockRunBuildTurn.mockResolvedValue(undefined);
  mockStopBuild.mockReset();
  mockStopBuild.mockReturnValue(false);
  mockCheckBuildAllowed.mockReset();
  mockCheckBuildAllowed.mockResolvedValue({ allowed: true });
  mockEnsurePreviewRunning.mockReset();
  mockEnsurePreviewRunning.mockResolvedValue({ ok: true });
});

const status = (key = 'reader-key') => invokeJson(app, 'GET', '/api/v1/builds/sess-gone/status', {
  headers: { 'x-api-key': key },
});

describe('v1 build status after the in-memory session is gone', () => {
  it('returns the persisted completed outcome for the owner', async () => {
    restoresTo(persistedSession());

    const res = await status();

    expect(mockRestoreSession).toHaveBeenCalledWith('sess-gone', 'api-user');
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      sessionId: 'sess-gone',
      projectId: 'proj-gone',
      status: 'completed',
      filesCreated: ['index.html', 'app.js'],
      fileCount: 2,
      finishedAt: 1_785_000_000_000,
    });
  });

  it('returns the persisted completion summary and changed files for a completed build', async () => {
    restoresTo(persistedSession({
      lastBuildOutcome: {
        status: 'completed',
        filesCreated: ['index.html', 'app.js'],
        fileCount: 2,
        finishedAt: 1_785_000_000_000,
        summary: 'Built a dashboard with a revenue chart.',
        changedFiles: ['index.html', 'app.js'],
      },
    }));

    const res = await status();

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      status: 'completed',
      summary: 'Built a dashboard with a revenue chart.',
      changedFiles: ['index.html', 'app.js'],
    });
  });

  it('does not report a completion summary for a failed build', async () => {
    restoresTo(persistedSession({
      buildCompleted: false,
      lastBuildOutcome: {
        status: 'failed',
        filesCreated: [],
        fileCount: 0,
        error: 'QA failed',
        finishedAt: 5,
        summary: 'stale text',
        changedFiles: ['x.ts'],
      },
    }));

    const res = await status();

    expect(res.json).not.toHaveProperty('summary');
    expect(res.json).not.toHaveProperty('changedFiles');
  });

  it('omits the summary for an older completed outcome that never recorded one', async () => {
    restoresTo(persistedSession());

    const res = await status();

    expect(res.json).toMatchObject({ status: 'completed' });
    expect(res.json).not.toHaveProperty('summary');
  });

  it('returns the persisted failure with its error', async () => {
    restoresTo(persistedSession({
      buildCompleted: false,
      lastBuildOutcome: { status: 'failed', filesCreated: [], fileCount: 0, error: 'QA failed', finishedAt: 5 },
    }));

    const res = await status();

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ status: 'failed', error: 'QA failed', projectId: 'proj-gone' });
  });

  it('returns a persisted cancellation', async () => {
    restoresTo(persistedSession({
      lastBuildOutcome: { status: 'cancelled', filesCreated: [], fileCount: 0, finishedAt: 5 },
    }));

    const res = await status();

    expect(res.json).toMatchObject({ status: 'cancelled' });
  });

  it('reports a build cut off by a restart as failed and interrupted, not idle or completed', async () => {
    restoresTo(persistedSession({ lastBuildOutcome: null }), { buildInterrupted: true });

    const first = await status();
    const second = await status();

    for (const res of [first, second]) {
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({ status: 'failed', interrupted: true });
      expect(String((res.json as any).error)).toMatch(/interrupted/i);
    }
  });

  it('404s when the persisted session belongs to someone else', async () => {
    mockRestoreSession.mockRejectedValue(Object.assign(new Error('forbidden'), { code: 'FORBIDDEN' }));

    const res = await status('other-key');

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Session not found' });
  });

  it('re-checks ownership on the restored entry', async () => {
    restoresTo(persistedSession({ userId: 'someone-else' }));

    const res = await status();

    expect(res.status).toBe(404);
  });

  it('404s when nothing durable exists', async () => {
    const res = await status();

    expect(res.status).toBe(404);
  });

  it('answers 503 rather than 404 when the durable store errors', async () => {
    mockRestoreSession.mockRejectedValue(new Error('convex down'));

    const res = await status();

    expect(res.status).toBe(503);
    expect(res.json).toMatchObject({ error: 'session_store_unavailable' });
  });

  it('shares one restore between concurrent polls', async () => {
    const entry = persistedSession();
    let release!: () => void;
    mockRestoreSession.mockImplementation(() => new Promise((resolve) => {
      release = () => {
        mockGetSession.mockImplementation((id: string) => (id === 'sess-gone' ? entry : undefined));
        resolve({ entry, metadata: {}, buildInterrupted: false });
      };
    }));

    const a = status();
    const b = status();
    await new Promise((r) => setTimeout(r, 0));
    release();
    const [ra, rb] = await Promise.all([a, b]);

    expect(mockRestoreSession).toHaveBeenCalledTimes(1);
    expect(ra.json).toMatchObject({ status: 'completed' });
    expect(rb.json).toMatchObject({ status: 'completed' });
  });

  it('does not restore when a live session exists but is not the caller\'s', async () => {
    mockGetSession.mockReturnValue(persistedSession({ userId: 'someone-else' }));

    const res = await status();

    expect(res.status).toBe(404);
    expect(mockRestoreSession).not.toHaveBeenCalled();
  });
});

describe('v1 build controls after the in-memory session is gone', () => {
  it('retries a restored build', async () => {
    restoresTo(persistedSession());

    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-gone/retry', {
      headers: { 'x-api-key': 'writer-key' },
      body: {},
    });

    expect(res.status).toBe(202);
    expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
  });

  it('resumes a restored build', async () => {
    restoresTo(persistedSession());

    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-gone/resume', {
      headers: { 'x-api-key': 'writer-key' },
      body: {},
    });

    expect(res.status).toBe(202);
    expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
  });

  it('answers cancel on a restored idle build as a no-op instead of 404', async () => {
    restoresTo(persistedSession());

    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-gone/cancel', {
      headers: { 'x-api-key': 'writer-key' },
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ status: 'idle', stopped: false });
  });

  it('starts the preview of a restored build', async () => {
    restoresTo(persistedSession());

    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-gone/preview', {
      headers: { 'x-api-key': 'reader-key' },
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ previewPath: '/preview/proj-gone' });
  });

  it('keeps other users out of a restored build\'s controls', async () => {
    mockRestoreSession.mockRejectedValue(Object.assign(new Error('forbidden'), { code: 'FORBIDDEN' }));

    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-gone/retry', {
      headers: { 'x-api-key': 'other-key' },
      body: {},
    });

    expect(res.status).toBe(404);
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });
});

describe('v1 build event stream after the in-memory session is gone', () => {
  it('opens with a snapshot carrying the persisted terminal state', async () => {
    restoresTo(persistedSession({
      lastBuildOutcome: { status: 'failed', filesCreated: [], fileCount: 0, error: 'QA failed', finishedAt: 5 },
    }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const { port } = server.address() as any;
    const controller = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/builds/sess-gone/events`, {
        headers: { 'X-API-Key': 'reader-key' },
        signal: controller.signal,
      });
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      let body = '';
      for (let i = 0; i < 10; i += 1) {
        const chunk = await reader.read();
        if (chunk.done) break;
        body += new TextDecoder().decode(chunk.value);
        const at = body.indexOf('event: snapshot');
        if (at >= 0 && body.indexOf('\n\n', at) >= 0) break;
      }
      const line = body.split('\n').find((l) => l.startsWith('data: ') && l.includes('"snapshot"'))!;
      expect(JSON.parse(line.slice(6))).toMatchObject({
        status: 'failed',
        error: 'QA failed',
        projectId: 'proj-gone',
      });
    } finally {
      controller.abort();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
