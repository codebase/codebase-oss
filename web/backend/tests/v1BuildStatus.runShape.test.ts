/**
 * The v1 build status endpoint read a build's progress, timeline and routing
 * off per-build session fields. Those now live on the session's BuildRun
 * (agent/buildRun.js) while a build is in flight and are published back by
 * finalize(). The response must be byte-identical either way.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const { mockGetSession, mockRestoreSession, mockSessions } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRestoreSession: vi.fn(),
  mockSessions: new Map<string, any>(),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, _res: any, next: any) => {
    req.userId = 'api-user';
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
  createSession: vi.fn(),
  getSession: (...args: any[]) => mockGetSession(...args),
  restoreSession: (...args: any[]) => mockRestoreSession(...args),
  switchModel: vi.fn(),
  sessions: mockSessions,
}));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: vi.fn() } }));
vi.mock('../agent/nativeStreamProcessor.js', () => ({ runBuildTurn: vi.fn(), stopBuild: vi.fn() }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../lib/convexClient.js', () => ({ convexMutation: vi.fn(async () => undefined) }));
vi.mock('../services/creditService.js', () => ({ checkBuildAllowed: vi.fn() }));
vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: vi.fn(),
  stopServer: vi.fn(async () => undefined),
}));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'gpt-test' }));

import buildsRoutes from '../routes/v1/builds.js';
import { invokeJson } from './helpers/expressHarness.js';
// @ts-expect-error JS module without types
import { createBuildRun } from '../agent/buildRun.js';
// @ts-expect-error JS module without types
import { createSessionShape } from '../agent/sessionShape.js';
// @ts-expect-error JS module without types
import { createBuildTimeline } from '../agent/buildTimeline.js';
// @ts-expect-error JS module without types
import { createBuildPhase } from '../agent/buildPhase.js';

const app = express();
app.use(express.json());
app.use(buildsRoutes);

const identity = {
  sessionId: 'sess-run',
  userId: 'api-user',
  projectId: 'proj-run',
  projectDir: '/tmp/proj-run',
  model: 'gpt-test',
  originalPrompt: 'Build the dashboard',
};

function timelineWithBuildPhase() {
  let tick = 1_000;
  const timeline = createBuildTimeline({ now: () => (tick += 500), baseMeta: { model: 'gpt-test' } });
  timeline.start('model-stream', { isFollowUp: false })({ success: true, fileCount: 2 });
  return timeline;
}

const routing = { routerMode: 'auto', selectedModel: 'gpt-test', actualModel: 'gpt-test' };

/** The session as every module wrote it before the BuildRun existed. */
function legacyRunningSession() {
  return {
    ...identity,
    state: 'running',
    phase: createBuildPhase('turn'),
    buildQueued: false,
    buildStartedAt: 1_700_000_000_000,
    buildProgress: { lastStep: 'Creating index.html', filesCreated: ['index.html', 'app.js'], turn: 3 },
    currentRoutingReceipt: { ...routing },
    buildTimeline: timelineWithBuildPhase(),
    lastBuildOutcome: null,
  };
}

/** The same build with its state on the run. */
function liveRunningSession() {
  const session = createSessionShape({
    ...identity,
    state: 'running',
    buildQueued: false,
    buildStartedAt: 1_700_000_000_000,
    currentRoutingReceipt: { ...routing },
  });
  const run = createBuildRun({
    model: 'gpt-test',
    startedAt: session.buildStartedAt,
    routingReceipt: session.currentRoutingReceipt,
    timeline: timelineWithBuildPhase(),
  });
  run.progress.lastStep = 'Creating index.html';
  run.progress.filesCreated.push('index.html', 'app.js');
  run.progress.turn = 3;
  session.currentRun = run;
  return session;
}

const status = () => invokeJson(app, 'GET', '/api/v1/builds/sess-run/status', {
  headers: { 'x-api-key': 'reader-key' },
});

beforeEach(() => {
  mockSessions.clear();
  mockGetSession.mockReset();
  mockRestoreSession.mockReset();
  mockRestoreSession.mockResolvedValue(null);
});

describe('v1 build status reads the build run', () => {
  it('answers a running build identically whether its state is on the run or on the session', async () => {
    mockGetSession.mockReturnValue(legacyRunningSession());
    const legacy = await status();
    mockGetSession.mockReturnValue(liveRunningSession());
    const live = await status();

    expect(legacy.status).toBe(200);
    expect(live.json).toEqual(legacy.json);
    expect(live.json).toMatchObject({
      status: 'building',
      queued: false,
      buildStartedAt: 1_700_000_000_000,
      filesCreated: ['index.html', 'app.js'],
      routing,
      timeline: [expect.objectContaining({ phase: 'model-stream', fileCount: 2 })],
    });
    expect(legacy.json).toMatchSnapshot();
  });

  it('answers a finished build identically from the published outcome', async () => {
    const session = liveRunningSession();
    const run = session.currentRun;
    run.verdict.settle({ ok: true });
    run.completionSummary = 'Built the dashboard.';
    run.finalize(session, {
      status: 'completed',
      files: ['index.html', 'app.js'],
      finishedAt: 1_700_000_060_000,
    });
    session.state = 'idle';
    expect(session.currentRun).toBeNull();

    mockGetSession.mockReturnValue(session);
    const live = await status();
    mockGetSession.mockReturnValue({
      ...identity,
      state: 'idle',
      // Every in-process session carried the phase machine; restores used to
      // omit it (which made `queued` read null instead of false).
      phase: createBuildPhase(),
      buildQueued: false,
      buildStartedAt: 1_700_000_000_000,
      buildProgress: null,
      currentRoutingReceipt: { ...routing },
      buildTimeline: session.buildTimeline,
      lastBuildOutcome: session.lastBuildOutcome,
    });
    const legacy = await status();

    expect(live.json).toEqual(legacy.json);
    expect(live.json).toMatchObject({
      status: 'completed',
      filesCreated: ['index.html', 'app.js'],
      fileCount: 2,
      finishedAt: 1_700_000_060_000,
      summary: 'Built the dashboard.',
      changedFiles: ['index.html', 'app.js'],
      timeline: [expect.objectContaining({ phase: 'model-stream' })],
    });
    expect(live.json).toMatchSnapshot();
  });
});
