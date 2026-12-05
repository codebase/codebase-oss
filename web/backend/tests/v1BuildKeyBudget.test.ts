/**
 * Owner-set API-key spending limits on the v1 build surface: a key that has
 * used its budget is refused before any work starts, a key with budget left
 * has its build bound to the key (so the debit and the in-flight stop see it),
 * and a key-started build never leaks that binding into later browser turns.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const {
  mockCreateSession,
  mockGetSession,
  mockRestoreSession,
  mockGetProject,
  mockRunBuildTurn,
  mockConvexMutation,
  mockCheckBuildAllowed,
  mockStopBuild,
} = vi.hoisted(() => ({
  mockCreateSession: vi.fn(),
  mockGetSession: vi.fn(),
  mockRestoreSession: vi.fn(),
  mockGetProject: vi.fn(),
  mockRunBuildTurn: vi.fn(),
  mockConvexMutation: vi.fn(),
  mockCheckBuildAllowed: vi.fn(),
  mockStopBuild: vi.fn(),
}));

const KEYS: Record<string, Record<string, unknown>> = {
  'spent-key': {
    userId: 'owner', prefix: 'cb_live_spent', scopes: ['builds:read', 'builds:write'],
    budgetCredits: 500, creditsSpent: 500,
  },
  'budget-key': {
    userId: 'owner', prefix: 'cb_live_budget', scopes: ['builds:read', 'builds:write'],
    budgetCredits: 500, creditsSpent: 120,
  },
  // 15 credits left: room for one smallest build (10), not two.
  'tight-key': {
    userId: 'owner', prefix: 'cb_live_tight', scopes: ['builds:read', 'builds:write'],
    budgetCredits: 100, creditsSpent: 85,
  },
  'unlimited-key': {
    userId: 'owner', prefix: 'cb_live_free', scopes: ['builds:read', 'builds:write'],
    budgetCredits: null, creditsSpent: 9000,
  },
  // An admin:* key still answers to its owner's limit.
  'admin-spent-key': {
    userId: 'owner', prefix: 'cb_live_admin', scopes: ['admin:*'],
    budgetCredits: 10, creditsSpent: 10,
  },
};

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, res: any, next: any) => {
    const record = KEYS[String(req.headers['x-api-key'] || '')];
    if (!record) return res.status(401).json({ error: 'API key required' });
    req.userId = record.userId;
    req.apiKey = { ...record };
    return next();
  },
}));

vi.mock('../middleware/rateLimit.js', () => ({
  deriveBuildCreationIdentity: () => ({ key: 'u:owner', tier: 'free' }),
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

vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...args: any[]) => mockGetProject(...args) },
}));

vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: (...args: any[]) => mockRunBuildTurn(...args),
  stopBuild: (...args: any[]) => mockStopBuild(...args),
}));

vi.mock('../services/scaffoldResolver.js', () => ({
  resolveScaffoldFromQA: async () => ({ scaffoldId: 'scaffold-vanilla' }),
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
  ensurePreviewRunning: vi.fn(),
  stopServer: vi.fn(),
}));

vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'gpt-test' }));

const generatedApi = {
  api: {},
  internal: {
    apiKeys: { recordBuild: 'internal.apiKeys.recordBuild' },
    projects: { setPreviewState: 'internal.projects.setPreviewState' },
  },
};
vi.mock('../../convex/_generated/api.js', () => generatedApi);
vi.mock('/convex/_generated/api.js', () => generatedApi);

import buildsRoutes from '../routes/v1/builds.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(buildsRoutes);

function idleSession(overrides: Record<string, unknown> = {}) {
  return {
    sessionId: 'sess-1',
    userId: 'owner',
    projectId: 'proj-1',
    model: 'gpt-test',
    originalPrompt: 'Build the dashboard',
    state: 'idle',
    isGenerating: false,
    buildStartPending: false,
    ...overrides,
  } as Record<string, any>;
}

let session: Record<string, any>;

beforeEach(() => {
  session = idleSession();
  mockCreateSession.mockReset();
  mockCreateSession.mockImplementation(async ({ sessionId }: { sessionId: string }) => {
    session = idleSession({ sessionId });
    return { entry: session };
  });
  mockGetSession.mockReset();
  mockGetSession.mockImplementation(() => session);
  mockRestoreSession.mockReset();
  mockGetProject.mockReset();
  mockGetProject.mockResolvedValue({ id: 'proj-1', userId: 'owner', sessionId: 'sess-1' });
  mockRunBuildTurn.mockReset();
  mockRunBuildTurn.mockResolvedValue(undefined);
  mockConvexMutation.mockReset();
  mockConvexMutation.mockResolvedValue(undefined);
  mockCheckBuildAllowed.mockReset();
  mockCheckBuildAllowed.mockResolvedValue({ allowed: true });
  mockStopBuild.mockReset();
  mockStopBuild.mockReturnValue(false);
});

async function flush() {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('v1 builds — API key spending limit', () => {
  it('refuses a new build with 402 key-budget-exhausted before any work starts', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'spent-key' },
      body: { prompt: 'Ship it' },
    });

    expect(res.status).toBe(402);
    expect(res.json).toMatchObject({
      error: 'key-budget-exhausted',
      code: 'key-budget-exhausted',
      error_description: expect.stringContaining('500-credit spending limit'),
      keyBudget: { prefix: 'cb_live_spent', budgetCredits: 500, creditsSpent: 500, creditsRemaining: 0 },
    });
    expect(mockCreateSession).not.toHaveBeenCalled();
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
    expect(mockCheckBuildAllowed).not.toHaveBeenCalled();
  });

  it('applies the owner limit to an admin:* key too', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'admin-spent-key' },
      body: { prompt: 'Ship it' },
    });
    expect(res.status).toBe(402);
    expect(res.json).toMatchObject({ code: 'key-budget-exhausted' });
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it('refuses follow-ups, retries, and resumes once the key is spent', async () => {
    const followUp = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'spent-key' },
      body: { prompt: 'Add a footer', projectId: 'proj-1' },
    });
    const retry = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/retry', {
      headers: { 'x-api-key': 'spent-key' },
    });
    const resume = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/resume', {
      headers: { 'x-api-key': 'spent-key' },
    });

    for (const res of [followUp, retry, resume]) {
      expect(res.status).toBe(402);
      expect(res.json).toMatchObject({ code: 'key-budget-exhausted' });
    }
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });

  it('binds a build to the key that started it and counts it', async () => {
    let boundDuringBuild: unknown = null;
    mockRunBuildTurn.mockImplementation(async (_prompt: string, s: any) => {
      boundDuringBuild = s.apiKeyBudget;
    });

    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'budget-key' },
      body: { prompt: 'Ship it' },
    });
    await flush();

    expect(res.status).toBe(202);
    expect(boundDuringBuild).toMatchObject({
      prefix: 'cb_live_budget', budgetCredits: 500, creditsSpent: 120, creditsRemaining: 380,
    });
    await vi.waitFor(() => {
      expect(mockConvexMutation).toHaveBeenCalledWith('internal.apiKeys.recordBuild', { prefix: 'cb_live_budget' });
    });
    // Released when the build ends, so a browser follow-up never bills the key.
    expect(session.apiKeyBudget ?? null).toBeNull();
  });

  it('binds follow-ups on an existing project to the key as well', async () => {
    let boundDuringBuild: any = null;
    mockRunBuildTurn.mockImplementation(async (_prompt: string, s: any) => {
      boundDuringBuild = s.apiKeyBudget;
    });
    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'budget-key' },
      body: { prompt: 'Add a footer', projectId: 'proj-1' },
    });
    await flush();
    expect(res.status).toBe(202);
    expect(boundDuringBuild?.prefix).toBe('cb_live_budget');
  });

  it('tracks usage on a key without a limit but never stops it', async () => {
    let boundDuringBuild: any = null;
    mockRunBuildTurn.mockImplementation(async (_prompt: string, s: any) => {
      boundDuringBuild = s.apiKeyBudget;
    });
    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'unlimited-key' },
      body: { prompt: 'Ship it' },
    });
    await flush();
    expect(res.status).toBe(202);
    expect(boundDuringBuild).toMatchObject({ prefix: 'cb_live_free', budgetCredits: null, creditsRemaining: null });
  });
});

/** A build that runs until the test ends it. */
function holdBuilds() {
  const running: Array<{ session: any, finish: () => void, fail: (err: Error) => void }> = [];
  mockRunBuildTurn.mockImplementation((_prompt: string, s: any) => new Promise<void>((resolve, reject) => {
    running.push({ session: s, finish: resolve, fail: reject });
  }));
  return running;
}

function postBuild(key: string, body: Record<string, unknown> = { prompt: 'Ship it' }) {
  return invokeJson(app, 'POST', '/api/v1/builds', { headers: { 'x-api-key': key }, body });
}

describe('v1 builds — API key spending limit under concurrent builds', () => {
  it('lets exactly one of two simultaneous builds through when only one fits', async () => {
    const running = holdBuilds();
    const results = await Promise.all([postBuild('tight-key'), postBuild('tight-key')]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([202, 402]);
    const refused = results.find((r) => r.status === 402)!;
    expect(refused.json).toMatchObject({
      error: 'key-budget-exhausted',
      code: 'key-budget-exhausted',
      error_description: expect.stringContaining('still running on this API key'),
      keyBudget: { prefix: 'cb_live_tight', budgetCredits: 100, creditsRemaining: 15, creditsInFlight: 10 },
    });
    expect(mockCreateSession).toHaveBeenCalledTimes(1);

    await flush();
    running[0].finish();
    await flush();
    const later = await postBuild('tight-key');
    expect(later.status).toBe(202);
    await flush();
    running[1].finish();
    await flush();
  });

  it('releases the hold when a build fails', async () => {
    const running = holdBuilds();
    expect((await postBuild('tight-key')).status).toBe(202);
    await flush();
    expect((await postBuild('tight-key')).status).toBe(402);
    running[0].fail(new Error('provider exploded'));
    await flush();
    expect((await postBuild('tight-key')).status).toBe(202);
    await flush();
    running[1].finish();
    await flush();
  });

  it('releases the hold when the build is cancelled', async () => {
    const running = holdBuilds();
    mockStopBuild.mockImplementation(() => {
      // The runner ends its turn once stopped, as runBuildTurn does on abort.
      running[0].finish();
      return true;
    });
    const started = await postBuild('tight-key');
    expect(started.status).toBe(202);
    await flush();
    session = running[0].session;
    const cancel = await invokeJson(app, 'POST', `/api/v1/builds/${started.json.sessionId}/cancel`, {
      headers: { 'x-api-key': 'tight-key' },
    });
    expect(cancel.status).toBe(200);
    await flush();
    expect((await postBuild('tight-key')).status).toBe(202);
    await flush();
    running[1].finish();
    await flush();
  });

  it('releases the hold when the build aborts or the request fails before it starts', async () => {
    const running = holdBuilds();
    // Aborted mid-build (key budget, safety cap, stream crash): the runner
    // resolves or rejects; either way the hold goes.
    expect((await postBuild('tight-key')).status).toBe(202);
    await flush();
    running[0].session.abortController?.abort?.();
    running[0].fail(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await flush();

    // Refused after the key check reserved room: the account gate says no.
    mockCheckBuildAllowed.mockResolvedValueOnce({ allowed: false, code: 'insufficient-credits', reason: 'no credits' });
    expect((await postBuild('tight-key')).status).toBe(402);
    // Session setup throws after the reservation was taken.
    mockCreateSession.mockRejectedValueOnce(new Error('disk full'));
    expect((await postBuild('tight-key')).status).toBe(500);

    expect((await postBuild('tight-key')).status).toBe(202);
    await flush();
    running[1].finish();
    await flush();
  });

  it('never limits concurrent builds on a key without a budget', async () => {
    const running = holdBuilds();
    const results = await Promise.all([postBuild('unlimited-key'), postBuild('unlimited-key'), postBuild('unlimited-key')]);
    expect(results.map((r) => r.status)).toEqual([202, 202, 202]);
    await flush();
    for (const build of running) build.finish();
    await flush();
  });
});

describe('v1 builds — insufficient account credits on an API key', () => {
  const verdict = {
    allowed: false,
    code: 'insufficient-credits',
    reason: 'A build with this model needs about 563 credits and you have 37. Add credits, or pick a cheaper model.',
    creditsRemaining: 37,
  };

  it('refuses a follow-up cleanly with 402 before the build starts', async () => {
    mockCheckBuildAllowed.mockResolvedValue(verdict);
    const res = await invokeJson(app, 'POST', '/api/v1/builds', {
      headers: { 'x-api-key': 'budget-key' },
      body: { prompt: 'Add a footer', projectId: 'proj-1' },
    });
    expect(res.status).toBe(402);
    expect(res.json).toEqual({
      error: 'insufficient-credits',
      error_description: verdict.reason,
      code: 'insufficient-credits',
      creditsRemaining: 37,
    });
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
    expect(mockConvexMutation).not.toHaveBeenCalledWith('internal.apiKeys.recordBuild', expect.anything());
  });

  it('refuses a retry cleanly with 402 before the build starts', async () => {
    mockCheckBuildAllowed.mockResolvedValue(verdict);
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/retry', {
      headers: { 'x-api-key': 'budget-key' },
    });
    expect(res.status).toBe(402);
    expect(res.json).toMatchObject({ code: 'insufficient-credits', creditsRemaining: 37 });
    expect(mockRunBuildTurn).not.toHaveBeenCalled();
  });
});
