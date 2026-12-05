import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const {
  mockCreateSession,
  mockGetSession,
  mockRestoreSession,
  mockSwitchModel,
  mockGetProject,
  mockRunBuildTurn,
  mockStopBuild,
  mockSessions,
  mockConvexMutation,
  mockCheckBuildAllowed,
  mockEnsurePreviewRunning,
  mockStopServer,
  mockCancelBuildJobs,
  mockPersistSession,
} = vi.hoisted(() => ({
  mockCreateSession: vi.fn(),
  mockGetSession: vi.fn(),
  mockRestoreSession: vi.fn(),
  mockSwitchModel: vi.fn(),
  mockGetProject: vi.fn(),
  mockRunBuildTurn: vi.fn(),
  mockStopBuild: vi.fn(),
  mockSessions: new Map<string, any>(),
  mockConvexMutation: vi.fn(),
  mockCheckBuildAllowed: vi.fn(),
  mockEnsurePreviewRunning: vi.fn(),
  mockStopServer: vi.fn(),
  mockCancelBuildJobs: vi.fn(),
  mockPersistSession: vi.fn(),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    const key = String(req.headers['x-api-key'] || '');
    const records: Record<string, { userId: string; scopes: string[] }> = {
      'writer-key': { userId: 'api-user', scopes: ['builds:read', 'builds:write'] },
      'reader-key': { userId: 'api-user', scopes: ['builds:read'] },
      'other-key': { userId: 'other-user', scopes: ['builds:read', 'builds:write'] },
      'admin-key': { userId: 'admin-user', scopes: ['admin:*'] },
    };
    const record = records[key];
    if (!record) return res.status(401).json({ error: 'API key required' });

    const granted = new Set(record.scopes);
    for (const scope of opts.scopes || []) {
      if (!granted.has('admin:*') && !granted.has(scope)) {
        return res.status(403).json({ error: `Missing required scope: ${scope}` });
      }
    }
    req.userId = record.userId;
    req.apiKey = { scopes: record.scopes };
    return next();
  },
}));

vi.mock('../middleware/rateLimit.js', () => ({
  deriveBuildCreationIdentity: (req: any) => ({
    key: `u:${req.userId || req.ip || 'unknown'}`,
    tier: 'free',
  }),
  normalizeRateLimitTier: (tier: string) => tier,
  rateLimit: (opts: any = {}) => Object.assign(
    (_req: any, _res: any, next: any) => next(),
    { family: opts.family },
  ),
}));

vi.mock('../agent/sessionManager.js', () => ({
  createSession: (...args: any[]) => mockCreateSession(...args),
  getSession: (...args: any[]) => mockGetSession(...args),
  restoreSession: (...args: any[]) => mockRestoreSession(...args),
  persistSession: (...args: any[]) => mockPersistSession(...args),
  switchModel: (...args: any[]) => mockSwitchModel(...args),
  sessions: mockSessions,
}));

vi.mock('../lib/buildQueue.js', async (original) => ({
  ...(await original<any>()), cancelBuildJobs: (...args: any[]) => mockCancelBuildJobs(...args),
}));

vi.mock('../services/projectService.js', () => ({
  projectService: {
    getProject: (...args: any[]) => mockGetProject(...args),
  },
}));

vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: (...args: any[]) => mockRunBuildTurn(...args),
  stopBuild: (...args: any[]) => mockStopBuild(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...args: any[]) => mockCheckBuildAllowed(...args),
}));

vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: (...args: any[]) => mockEnsurePreviewRunning(...args),
  stopServer: (...args: any[]) => mockStopServer(...args),
}));

vi.mock('../providers/registry.js', () => ({
  DEFAULT_MODEL: 'gpt-test',
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: new Proxy({}, { get: () => new Proxy({}, { get: () => null }) }),
  internal: {
    projects: {
      setPreviewState: 'internal.projects.setPreviewState',
    },
  },
}));

// persistCanceledBuildState uses a computed dynamic import:
//   import(['..','..','..','convex','_generated','api.js'].join('/'))
// Vitest resolves computed import strings relative to the test runner CWD
// (/home/half/polyvibe-poc/web/backend), not the source file's directory.
// Going up three levels from the backend CWD lands at the filesystem root,
// so Vitest looks for /convex/_generated/api.js — mirror the mock there.
vi.mock('/convex/_generated/api.js', () => ({
  api: new Proxy({}, { get: () => new Proxy({}, { get: () => null }) }),
  internal: {
    projects: {
      setPreviewState: 'internal.projects.setPreviewState',
    },
  },
}));

import buildsRoutes from '../routes/v1/builds.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';
// @ts-expect-error JS module without types
import { clearBuildEvents, getBuildEvents } from '../agent/buildEventSink.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(buildsRoutes);

const idleSession = {
  sessionId: 'sess-1',
  userId: 'api-user',
  projectId: 'proj-1',
  currentBuildId: 'build-1',
  model: 'gpt-test',
  originalPrompt: 'Build the dashboard',
  state: 'idle',
  isGenerating: false,
  buildStartPending: false,
};

beforeEach(() => {
  clearBuildEvents('sess-1');
  idleSession.buildStartPending = false;
  delete (idleSession as any).lastBuildOutcome;
  delete (idleSession as any).lastFollowUpPrompt;
  mockSessions.clear();
  mockSessions.set('sess-1', idleSession);
  mockCreateSession.mockReset();
  mockGetSession.mockReset();
  mockRestoreSession.mockReset();
  mockSwitchModel.mockReset();
  mockGetProject.mockReset();
  mockRunBuildTurn.mockReset();
  mockStopBuild.mockReset();
  mockConvexMutation.mockReset();
  mockConvexMutation.mockResolvedValue(undefined);
  mockCheckBuildAllowed.mockReset();
  mockCheckBuildAllowed.mockResolvedValue({ allowed: true });
  mockEnsurePreviewRunning.mockReset();
  mockEnsurePreviewRunning.mockResolvedValue({
    ok: true,
    restarted: false,
    needed: true,
    port: 9001,
  });
  mockStopServer.mockReset();
  mockStopServer.mockResolvedValue(undefined);
  mockGetSession.mockReturnValue(idleSession);
  mockGetProject.mockResolvedValue({ id: 'proj-1', userId: 'api-user', sessionId: 'sess-1' });
  mockRunBuildTurn.mockResolvedValue(undefined);
  mockStopBuild.mockReturnValue(true);
  mockCancelBuildJobs.mockReset().mockResolvedValue({ removed: 1, active: false });
  mockPersistSession.mockReset().mockResolvedValue(undefined);
});

function eventTypes(sessionId = 'sess-1') {
  return getBuildEvents(sessionId).map((event: any) => event.type);
}

describe('v1 build control endpoints', () => {
  it('returns a stable preview path after a cold start finishes', async () => {
    const session = {
      ...idleSession,
      projectDir: '/tmp/proj-1',
      scaffoldId: 'scaffold-next',
    };
    mockGetSession.mockReturnValue(session);

    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/preview', {
      headers: { 'x-api-key': 'reader-key' },
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      ok: true,
      status: 'ready',
      previewPath: '/preview/proj-1',
      reason: null,
    });
  });

  it('returns the polling preview path before a cold start hits the edge timeout', async () => {
    vi.useFakeTimers();
    try {
      const session = {
        ...idleSession,
        projectDir: '/tmp/proj-1',
        scaffoldId: 'scaffold-next',
      };
      mockGetSession.mockReturnValue(session);
      mockEnsurePreviewRunning.mockReturnValue(new Promise(() => {}));

      const response = invokeJson(app, 'POST', '/api/v1/builds/sess-1/preview', {
        headers: { 'x-api-key': 'reader-key' },
      });
      await vi.advanceTimersByTimeAsync(4_000);
      const res = await response;

      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({
        ok: true,
        status: 'starting',
        previewPath: '/preview/proj-1',
        reason: null,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases a preview without deleting its project', async () => {
    const res = await invokeJson(app, 'DELETE', '/api/v1/builds/sess-1/preview', {
      headers: { 'x-api-key': 'reader-key' },
    });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, status: 'released' });
    expect(mockStopServer).toHaveBeenCalledWith('proj-1');
  });

  it('does not release another user preview', async () => {
    const res = await invokeJson(app, 'DELETE', '/api/v1/builds/sess-1/preview', {
      headers: { 'x-api-key': 'other-key' },
    });

    expect(res.status).toBe(404);
    expect(mockStopServer).not.toHaveBeenCalled();
  });

  it('documents preview release in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    expect(spec.paths['/api/v1/builds/{sessionId}/preview']?.delete?.summary)
      .toBe('Release a build preview');
  });

  it('returns a failed build reason from the terminal outcome', async () => {
    (idleSession as any).lastBuildOutcome = {
      status: 'failed',
      filesCreated: [],
      error: 'active-project cap reached (1)',
    };

    const res = await invokeJson(app, 'GET', '/api/v1/builds/sess-1/status', {
      headers: { 'x-api-key': 'reader-key' },
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      sessionId: 'sess-1',
      status: 'failed',
      error: 'active-project cap reached (1)',
    });
  });

  it('distinguishes queued builds from executing builds', async () => {
    mockGetSession.mockReturnValue({
      ...idleSession,
      state: 'running',
      buildStartPending: true,
      buildQueued: true,
      buildProgress: {
        lastStep: 'Waiting for an available model slot',
        filesCreated: [],
        queueDepth: 2,
      },
      buildStartedAt: undefined,
    });

    const queued = await invokeJson(app, 'GET', '/api/v1/builds/sess-1/status', {
      headers: { 'x-api-key': 'reader-key' },
    });
    expect(queued.json).toMatchObject({
      status: 'building',
      queued: true,
      queueDepth: 2,
    });
    expect((queued.json as any).buildStartedAt).toBeUndefined();

    mockGetSession.mockReturnValue({
      ...idleSession,
      state: 'running',
      isGenerating: true,
      buildQueued: false,
      buildStartedAt: 1_785_291_431_847,
    });
    const executing = await invokeJson(app, 'GET', '/api/v1/builds/sess-1/status', {
      headers: { 'x-api-key': 'reader-key' },
    });
    expect(executing.json).toMatchObject({
      status: 'building',
      queued: false,
      buildStartedAt: 1_785_291_431_847,
    });
  });

  it('normalizes created sessions before starting a v1 build', async () => {
    const created = { ...idleSession, sessionId: 'new-session', projectId: 'proj-new' };
    mockCreateSession.mockResolvedValue({ entry: created, project: { id: 'proj-new' } });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Ship it', model: 'gpt-test' },
    });

    expect(res.status, JSON.stringify(res.json)).toBe(202);
    expect((res.json as any).projectId).toBe('proj-new');
    expect((res.json as any).continued).toBe(false);
    expect(mockCheckBuildAllowed).toHaveBeenCalledWith('api-user', 'gpt-test', {
      prospectiveProject: true,
    });
    expect(mockRunBuildTurn).toHaveBeenCalledWith(
      'Ship it',
      created,
      expect.any(Object),
      { trafficClass: 'organic' },
    );
    expect(created.buildStartedAt).toBeNull();
    expect(created.buildQueued).toBe(true);
    expect(created.lastActivity).toEqual(expect.any(Number));
    expect(eventTypes('new-session')).toContain('accepted');
  });

  it('refuses a v1 build with 503 when the billing preflight itself fails (T1.8)', async () => {
    mockCheckBuildAllowed.mockRejectedValue(new Error('ECONNREFUSED convex'));

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Ship it', model: 'gpt-test' },
    });

    expect(res.status, JSON.stringify(res.json)).toBe(503);
    expect((res.json as any).error).toBe('billing_unavailable');
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });

  it('marks an explicitly requested admin build as a QA session', async () => {
    const created = { ...idleSession, sessionId: 'qa-session', projectId: 'qa-project' };
    mockCreateSession.mockResolvedValue({ entry: created, project: { id: 'qa-project' } });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: {
        'x-api-key': 'admin-key',
        'x-codebase-qa': 'true',
      },
      body: { prompt: 'Run production QA', model: 'gpt-test' },
    });

    expect(res.status, JSON.stringify(res.json)).toBe(202);
    expect(created).toMatchObject({
      isQaSession: true,
      qaUserId: 'api:admin-user',
    });
    expect(mockRunBuildTurn).toHaveBeenCalledWith(
      'Run production QA',
      created,
      expect.any(Object),
      { trafficClass: 'qa' },
    );
  });

  it('ignores the QA header for a non-admin API key', async () => {
    const created = { ...idleSession, sessionId: 'normal-session', projectId: 'normal-project' };
    mockCreateSession.mockResolvedValue({ entry: created, project: { id: 'normal-project' } });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: {
        'x-api-key': 'writer-key',
        'x-codebase-qa': 'true',
      },
      body: { prompt: 'Normal billed build', model: 'gpt-test' },
    });

    expect(res.status, JSON.stringify(res.json)).toBe(202);
    expect(created).not.toHaveProperty('isQaSession');
    expect(created).not.toHaveProperty('qaUserId');
    expect(mockRunBuildTurn).toHaveBeenCalledWith(
      'Normal billed build',
      created,
      expect.any(Object),
      { trafficClass: 'organic' },
    );
  });

  it('passes an explicit scaffold through session creation', async () => {
    const created = {
      ...idleSession,
      sessionId: 'new-session',
      projectId: 'proj-new',
      scaffoldId: 'scaffold-2d-platformer',
    };
    mockCreateSession.mockResolvedValue({ entry: created, project: { id: 'proj-new' } });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: {
        prompt: 'Build a precision platformer',
        model: 'gpt-test',
        scaffold: 'scaffold-2d-platformer',
      },
    });

    expect(res.status, JSON.stringify(res.json)).toBe(202);
    expect(mockCreateSession).toHaveBeenCalledWith(expect.objectContaining({
      prompt: 'Build a precision platformer',
      scaffoldId: 'scaffold-2d-platformer',
    }));
  });

  it('rejects a build the credits cannot cover before creating a project', async () => {
    mockCheckBuildAllowed.mockResolvedValue({
      allowed: false,
      code: 'insufficient-credits',
      reason: 'A build with this model needs about 563 credits and you have 37.',
      creditsRemaining: 37,
    });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Ship it', model: 'gpt-test' },
    });

    expect(res.status).toBe(402);
    expect(res.json).toMatchObject({
      error: 'insufficient-credits',
      error_description: 'A build with this model needs about 563 credits and you have 37.',
      code: 'insufficient-credits',
      creditsRemaining: 37,
    });
    expect(res.json).not.toHaveProperty('buildsRemaining');
    expect(mockCreateSession).not.toHaveBeenCalled();
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });

  it('continues an owned project through its existing build session', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Fix the checklist icons', projectId: 'proj-1' },
    });

    expect(res.status, JSON.stringify(res.json)).toBe(202);
    expect(res.json).toMatchObject({
      sessionId: 'sess-1',
      projectId: 'proj-1',
      status: 'building',
      continued: true,
    });
    expect(mockCreateSession).not.toHaveBeenCalled();
    expect(mockRunBuildTurn).toHaveBeenCalledWith(
      'Fix the checklist icons', idleSession, expect.any(Object), { trafficClass: 'organic' },
    );
    expect(eventTypes()).toContain('continued');
    // The completion summary and follow-up history describe this request.
    expect((idleSession as any).lastFollowUpPrompt).toBe('Fix the checklist icons');
  });

  it('does not switch models when a continued build hits the concurrent-build cap', async () => {
    mockCheckBuildAllowed.mockResolvedValue({
      allowed: false,
      code: 'concurrent-builds',
      reason: 'You already have 3 builds running.',
    });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Continue later', projectId: 'proj-1', model: 'other-model' },
    });

    expect(res.status).toBe(429);
    expect(mockSwitchModel).not.toHaveBeenCalled();
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });

  it('restores an owned project session before continuing when needed', async () => {
    mockGetSession.mockReturnValue(null);
    mockRestoreSession.mockResolvedValue({ entry: idleSession });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Continue the build', projectId: 'proj-1' },
    });

    expect(res.status, JSON.stringify(res.json)).toBe(202);
    expect(mockRestoreSession).toHaveBeenCalledWith('sess-1', 'api-user');
    expect(mockRunBuildTurn).toHaveBeenCalledWith(
      'Continue the build', idleSession, expect.any(Object), { trafficClass: 'organic' },
    );
  });

  it('restores an admin-selected project as its persisted owner', async () => {
    mockGetSession.mockReturnValue(null);
    mockRestoreSession.mockResolvedValue({ entry: idleSession });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'admin-key' },
      body: { prompt: 'Continue the build', projectId: 'proj-1' },
    });

    expect(res.status, JSON.stringify(res.json)).toBe(202);
    expect(mockRestoreSession).toHaveBeenCalledWith('sess-1', 'api-user');
  });

  it('does not leak or continue another user\'s project', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'other-key' },
      body: { prompt: 'Continue the build', projectId: 'proj-1' },
    });

    expect(res.status).toBe(404);
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });

  it('rejects continuing a project that is already building', async () => {
    mockGetSession.mockReturnValue({ ...idleSession, state: 'running', isGenerating: true });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Continue the build', projectId: 'proj-1' },
    });

    expect(res.status).toBe(409);
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });

  it('rejects an immediate duplicate while the first build is still queued', async () => {
    mockRunBuildTurn.mockImplementation(() => new Promise(() => {}));

    const first = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Continue the build', projectId: 'proj-1' },
    });
    const second = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Continue it again', projectId: 'proj-1' },
    });

    expect(first.status).toBe(202);
    expect(second.status).toBe(409);
    expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
  });

  it('cancels a visible running build session', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/cancel', {
      headers: { 'x-api-key': 'writer-key' },
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ sessionId: 'sess-1', status: 'cancelled', stopped: true, persisted: true });
    expect(mockStopBuild).toHaveBeenCalledWith('sess-1', mockSessions);
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.projects.setPreviewState', {
      projectId: 'proj-1',
      previewState: expect.objectContaining({
        status: 'canceled',
        reason: 'user-cancelled',
        buildId: 'build-1',
        validatedAt: expect.any(Number),
      }),
    });
    expect(eventTypes()).toContain('cancelled');
  });

  it('cancels a queued GUI follow-up without discarding its existing preview', async () => {
    const ws = { readyState: 1, send: vi.fn() };
    const session = { ...idleSession, state: 'running', buildQueued: true, buildCompleted: true,
      wsClients: new Set([ws]), lastBuildOutcome: { status: 'completed' } };
    mockGetSession.mockReturnValue(session);
    mockStopBuild.mockReturnValue(false);
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/cancel', { headers: { 'x-api-key': 'writer-key' } });
    expect(res.json).toMatchObject({ stopped: true, status: 'cancelled', persisted: false });
    expect(mockCancelBuildJobs).toHaveBeenCalledWith('sess-1');
    expect(mockPersistSession).toHaveBeenCalledWith('sess-1');
    expect(session).toMatchObject({ state: 'idle', buildQueued: false, buildCompleted: true,
      lastBuildOutcome: { status: 'cancelled' } });
    expect(JSON.parse(ws.send.mock.calls[0][0])).toMatchObject({ type: 'stopped', preservePreview: true });
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('does not claim queued cancellation if queue removal cannot be confirmed', async () => {
    const session = { ...idleSession, state: 'running', buildQueued: true };
    mockGetSession.mockReturnValue(session);
    mockStopBuild.mockReturnValue(false);
    mockCancelBuildJobs.mockRejectedValue(new Error('job locked by unknown worker'));
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/cancel', { headers: { 'x-api-key': 'writer-key' } });
    expect(res.status).toBe(503);
    expect(res.json).toMatchObject({ error: 'cancel_unconfirmed' });
    expect(session.state).toBe('running');
    expect(mockPersistSession).not.toHaveBeenCalled();
  });

  it('retries an idle build with the original prompt by default', async () => {
    (idleSession as any).lastFollowUpPrompt = 'Make the header sticky';
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/retry', {
      headers: { 'x-api-key': 'writer-key' },
    });

    expect(res.status).toBe(202);
    expect(res.json).toMatchObject({ sessionId: 'sess-1', status: 'building' });
    expect(mockRunBuildTurn).toHaveBeenCalledWith(
      'Build the dashboard', idleSession, expect.any(Object), { trafficClass: 'organic' },
    );
    expect(eventTypes()).toContain('retry-started');
    // A retry without new instructions keeps the request it is retrying.
    expect((idleSession as any).lastFollowUpPrompt).toBe('Make the header sticky');
  });

  it('does not retry while the build is already running', async () => {
    mockGetSession.mockReturnValue({ ...idleSession, isGenerating: true, state: 'running' });

    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/retry', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Try again' },
    });

    expect(res.status).toBe(409);
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });

  it('attaches resume requests to an active build without starting a duplicate turn', async () => {
    mockGetSession.mockReturnValue({ ...idleSession, isGenerating: true, state: 'running' });

    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/resume', {
      headers: { 'x-api-key': 'writer-key' },
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ sessionId: 'sess-1', status: 'building' });
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
    expect(eventTypes()).toContain('resume-attached');
  });

  it('resumes an idle build with replacement instructions when provided', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/resume', {
      headers: { 'x-api-key': 'writer-key' },
      body: { prompt: 'Continue from the last checkpoint' },
    });

    expect(res.status).toBe(202);
    expect(mockRunBuildTurn).toHaveBeenCalledWith(
      'Continue from the last checkpoint', idleSession, expect.any(Object), { trafficClass: 'organic' },
    );
    expect(eventTypes()).toContain('resume-started');
    expect((idleSession as any).lastFollowUpPrompt).toBe('Continue from the last checkpoint');
  });

  it('requires builds:write and does not leak cross-user sessions', async () => {
    const missingScope = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/cancel', {
      headers: { 'x-api-key': 'reader-key' },
    });
    expect(missingScope.status).toBe(403);

    const crossUser = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/cancel', {
      headers: { 'x-api-key': 'other-key' },
    });
    expect(crossUser.status).toBe(404);
  });

  it.each(['retry', 'resume'])('starts only one build when two %s calls race', async (action) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mockCheckBuildAllowed.mockImplementation(async () => { await gate; return { allowed: true }; });
    mockRunBuildTurn.mockImplementation(() => new Promise(() => {}));

    const first = invokeJson(app, 'POST', `/api/v1/builds/sess-1/${action}`, { headers: { 'x-api-key': 'writer-key' } });
    const second = invokeJson(app, 'POST', `/api/v1/builds/sess-1/${action}`, { headers: { 'x-api-key': 'writer-key' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    const results = await Promise.all([first, second]);

    expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.status === 202)).toHaveLength(1);
  });

  it('clears the pending marker when the retry preflight refuses', async () => {
    mockCheckBuildAllowed.mockResolvedValue({ allowed: false, reason: 'No credits', code: 'insufficient-credits' });
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/retry', { headers: { 'x-api-key': 'writer-key' } });
    expect(res.status).toBe(402);
    expect(idleSession.buildStartPending).toBe(false);
  });

  it.each(['retry', 'resume'])('mounts the build-creation limiter on %s', (action) => {
    const layer = (buildsRoutes as any).stack.find((entry: any) => entry.route?.path === `/api/v1/builds/:sessionId/${action}`);
    const families = layer.route.stack.map((entry: any) => entry.handle.family).filter(Boolean);
    expect(families).toContain('builds.create');
  });

  it('documents cancel, retry, and resume endpoints in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    expect(spec.paths['/api/v1/builds/{sessionId}/cancel']?.post.summary).toBe('Cancel a running build');
    expect(spec.paths['/api/v1/builds/{sessionId}/retry']?.post.summary).toBe('Retry a build turn');
    expect(spec.paths['/api/v1/builds/{sessionId}/resume']?.post.summary).toBe('Resume or attach to a build');
  });
});
