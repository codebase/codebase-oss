/**
 * A build refused or failed before it reached the queue must reach the user
 * even when the socket that asked for it is gone, and must survive a reload.
 * Production incident 2026-09-27: project creation navigated the browser,
 * the originating socket closed, the account-level admission check refused
 * the build, and the refusal was sent to that closed socket and dropped.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: null as any,
  otherSession: null as any,
  persistSession: vi.fn(async () => {}),
  enqueueBuild: vi.fn(),
  checkBuildAdmission: vi.fn(),
  getBuildQueueStats: vi.fn(async () => ({ active: 0, waiting: 1, delayed: 0 })),
  provisionBackend: vi.fn(),
  planNeedsBackend: vi.fn(() => false),
  detectBackendNeeds: vi.fn(() => false),
  probeTrailbaseAdminRoute: vi.fn(async () => ({ usable: true, reason: 'test' })),
}));

vi.mock('../agent/sessionManager.js', () => ({
  getSession: vi.fn((id: string) => (id === 'other-session' ? mocks.otherSession : mocks.session)),
  persistSession: mocks.persistSession,
}));

vi.mock('../lib/buildQueue.js', async () => {
  class BuildQueueAdmissionError extends Error {
    code: string;
    admission: unknown;
    retryAfterSeconds: number;
    constructor(admission: any) {
      super(admission.message);
      this.code = admission.reason;
      this.admission = admission;
      this.retryAfterSeconds = admission.retryAfterSeconds || 120;
    }
  }
  return {
    BuildQueueAdmissionError,
    checkBuildAdmission: mocks.checkBuildAdmission,
    enqueueBuild: mocks.enqueueBuild,
    getBuildQueueStats: mocks.getBuildQueueStats,
    getQueuedBuildPosition: vi.fn(),
    summarizeBuildQueueStatus: vi.fn(() => ({ queued: true, position: 1, queueDepth: 1, message: 'Build queued — position 1 of 1.' })),
  };
});

vi.mock('../services/scaffoldResolver.js', () => ({
  resolveScaffoldFromQA: vi.fn(async () => ({ scaffoldId: 'scaffold-react', reason: 'test' })),
  resolveGameScaffoldFromPrompt: vi.fn(async () => null),
}));

vi.mock('../glue/glueClient.js', () => ({
  glueRevisePlan: vi.fn(),
  glueBuildSummary: vi.fn(),
  isGlueAvailable: vi.fn(() => false),
}));

vi.mock('../ws/agentsmd.js', () => ({ writeAgentsMd: vi.fn(async () => {}) }));

vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  planNeedsBackend: mocks.planNeedsBackend,
  detectBackendNeeds: mocks.detectBackendNeeds,
  isBackendProvisioningAvailable: vi.fn(() => true),
  probeTrailbaseAdminRoute: mocks.probeTrailbaseAdminRoute,
  provisionBackend: mocks.provisionBackend,
}));

vi.mock('../lib/env.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  flag: vi.fn(() => false),
}));

import { BuildQueueAdmissionError } from '../lib/buildQueue.js';
import { startBuildFromQA, handleApprovePlan } from '../ws/planHandlers.js';
import { buildSessionRestoredPayload } from '../ws/handler.js';
import { getBuildEvents, clearBuildEvents } from '../agent/buildEventSink.js';
import { recordPreQueueOutcome } from '../ws/preQueueOutcome.js';
import { _resetBackendCapabilityForTests } from '../lib/backendCapability.js';

const ACTIVE_LIMIT = {
  allowed: false,
  reason: 'user_active_limit',
  message: 'A build is already running for this account. Please wait for it to finish or cancel it first.',
  retryAfterSeconds: 120,
  user: { active: 1, waiting: 0, delayed: 0, activeSessionIds: ['other-session'] },
};

function socket(readyState = 1) {
  return { readyState, send: vi.fn() } as any;
}

function sentTo(ws: any) {
  return ws.send.mock.calls.map((call: [string]) => JSON.parse(call[0]));
}

function makeSession(originalWs: any) {
  return {
    sessionId: 'rejected-session',
    userId: 'user-1',
    projectId: '29d65877',
    projectUuid: 'uuid-rejected',
    projectDir: null,
    state: 'idle',
    model: 'd4f',
    originalPrompt: 'Build a coffee roaster storefront in React',
    qaHistory: [],
    wsClients: new Set([originalWs]),
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetBackendCapabilityForTests();
  mocks.probeTrailbaseAdminRoute.mockResolvedValue({ usable: true, reason: 'test' });
  clearBuildEvents('rejected-session');
  mocks.checkBuildAdmission.mockResolvedValue({ allowed: true });
  mocks.enqueueBuild.mockResolvedValue({ id: 'job-1' });
  mocks.planNeedsBackend.mockReturnValue(false);
  mocks.detectBackendNeeds.mockReturnValue(false);
  mocks.otherSession = { sessionId: 'other-session', projectUuid: 'uuid-running', appName: 'Coffee Roaster' };
});

describe('pre-queue build refusal', () => {
  it('settles a suppressed duplicate without claiming that a job started, including on reload', async () => {
    const ws = socket();
    mocks.session = makeSession(ws);
    mocks.enqueueBuild.mockRejectedValue(new BuildQueueAdmissionError({
      reason: 'recent_build_completed',
      message: 'This request just finished. No new build was started.',
      retryAfterSeconds: 30,
    }));

    await expect(startBuildFromQA(ws, mocks.session, 'rejected-session', null)).rejects.toThrow();

    expect(mocks.session.state).toBe('idle');
    expect(mocks.session.buildQueued).toBe(false);
    expect(mocks.session.lastBuildOutcome).toMatchObject({ status: 'rejected', reason: 'recent_build_completed' });
    expect(sentTo(ws).some((m: any) => m.data === 'Build starting')).toBe(false);
    expect(sentTo(ws).find((m: any) => m.type === 'error')).toMatchObject({
      errorType: 'build_rejected', retryAfterSeconds: 30,
    });
    expect(buildSessionRestoredPayload(mocks.session)?.buildRunning).toBe(false);
  });

  it('reaches the next reconnect when the original and replacement sockets have both closed', async () => {
    const original = socket();
    mocks.session = makeSession(original);
    const replacement = socket();
    // While the queue decides, the route handoff closes the original socket
    // and a replacement connects and closes again: no clients remain.
    mocks.enqueueBuild.mockImplementation(async () => {
      original.readyState = 3;
      mocks.session.wsClients = new Set([replacement]);
      replacement.readyState = 3;
      mocks.session.wsClients = new Set();
      throw new BuildQueueAdmissionError(ACTIVE_LIMIT);
    });

    await expect(startBuildFromQA(original, mocks.session, 'rejected-session', null, {
      generateAssistantSummary: false,
      userPrompt: 'Build a coffee roaster storefront in React',
    })).rejects.toMatchObject({ code: 'user_active_limit' });

    // Nobody was connected to hear it live.
    expect(sentTo(original).filter((m: any) => m.type === 'error')).toEqual([]);
    expect(replacement.send).not.toHaveBeenCalled();
    expect(mocks.persistSession).toHaveBeenCalledWith('rejected-session');
    expect(mocks.session.state).toBe('idle');
    expect(mocks.session.lastBuildOutcome).toMatchObject({
      status: 'rejected',
      reason: 'user_active_limit',
      prompt: 'Build a coffee roaster storefront in React',
      activeBuild: { projectUuid: 'uuid-running', appName: 'Coffee Roaster' },
    });

    // The next reconnect is told what happened by its session snapshot.
    const restored = buildSessionRestoredPayload(mocks.session);
    expect(restored?.buildRunning).toBe(false);
    expect(restored?.buildOutcome).toBe('rejected');
    expect(restored?.preQueueOutcome).toMatchObject({
      status: 'rejected',
      reason: 'user_active_limit',
      prompt: 'Build a coffee roaster storefront in React',
      message: expect.stringContaining('already have a build running'),
      activeBuild: { projectUuid: 'uuid-running' },
    });
    // Session ids are credentials; only the project handle is exposed.
    expect(JSON.stringify(restored?.preQueueOutcome)).not.toContain('other-session');

    // The build replay buffer records it for API consumers too.
    expect(getBuildEvents('rejected-session')).toEqual([
      expect.objectContaining({ type: 'error', payload: expect.objectContaining({ errorType: 'build_rejected' }) }),
    ]);
  });

  it('delivers the refusal to the live replacement socket, not the closed original', async () => {
    const original = socket();
    mocks.session = makeSession(original);
    const replacement = socket();
    mocks.enqueueBuild.mockImplementation(async () => {
      original.readyState = 3;
      mocks.session.wsClients = new Set([replacement]);
      throw new BuildQueueAdmissionError(ACTIVE_LIMIT);
    });

    await expect(startBuildFromQA(original, mocks.session, 'rejected-session', null))
      .rejects.toThrow();

    const errors = sentTo(replacement).filter((m: any) => m.type === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      errorType: 'build_rejected',
      reason: 'user_active_limit',
      prompt: 'Build a coffee roaster storefront in React',
      activeBuild: { projectUuid: 'uuid-running' },
    });
  });

  it('records a queue outage as a failure, distinct from a refusal', async () => {
    const ws = socket();
    mocks.session = makeSession(ws);
    mocks.enqueueBuild.mockRejectedValue(new Error('Connection is closed.'));

    await expect(startBuildFromQA(ws, mocks.session, 'rejected-session', null)).rejects.toThrow();

    expect(mocks.session.lastBuildOutcome).toMatchObject({
      status: 'failed',
      reason: 'enqueue_failed',
      error: 'Build failed: Connection is closed.',
    });
    expect(buildSessionRestoredPayload(mocks.session)?.buildOutcome).toBe('failed');
    expect(sentTo(ws).find((m: any) => m.type === 'error')).toMatchObject({ errorType: 'build_failed' });
  });

  it('sends each outcome once even when several catches see the same error', async () => {
    const ws = socket();
    mocks.session = makeSession(ws);
    const error = Object.assign(new Error('refused'), { code: 'user_active_limit' });

    await recordPreQueueOutcome(mocks.session, ws, error);
    await recordPreQueueOutcome(mocks.session, ws, error);

    expect(sentTo(ws).filter((m: any) => m.type === 'error')).toHaveLength(1);
  });

  it('keeps the previous build quality signal for model routing', async () => {
    const ws = socket();
    mocks.session = makeSession(ws);
    mocks.session.lastBuildOutcome = { status: 'failed', qaFailures: 1 };

    await recordPreQueueOutcome(mocks.session, ws, Object.assign(new Error('x'), { code: 'user_queue_limit' }));

    expect(mocks.session.lastBuildOutcome.qaFailures).toBe(2);
  });

  it('lets the user approve the plan again right after a refusal', async () => {
    const ws = socket();
    mocks.session = makeSession(ws);
    mocks.session.currentPlan = '# Plan\nBuild it.';
    mocks.session.lastBuildOutcome = { status: 'rejected', finishedAt: Date.now() - 100, id: 'o1' };

    await handleApprovePlan(ws, 'rejected-session');

    expect(mocks.enqueueBuild).toHaveBeenCalledTimes(1);
  });
});

describe('reconnect while backend provisioning completes', () => {
  it('sends the rest of the build start to the socket that is live when provisioning finishes', async () => {
    const original = socket();
    mocks.session = makeSession(original);
    mocks.detectBackendNeeds.mockReturnValue(true);
    let finishProvisioning!: (value: { publicUrl: string }) => void;
    mocks.provisionBackend.mockImplementation(() => new Promise((resolve) => { finishProvisioning = resolve; }));

    const pending = startBuildFromQA(original, mocks.session, 'rejected-session', null, {
      generateAssistantSummary: false,
    });
    await vi.waitFor(() => expect(mocks.provisionBackend).toHaveBeenCalled());

    original.readyState = 3;
    const replacement = socket();
    mocks.session.wsClients = new Set([replacement]);
    finishProvisioning({ publicUrl: 'https://codebase.design/app-api/29d65877' });
    await pending;

    const progress = sentTo(replacement).filter((m: any) => m.type === 'progress').map((m: any) => m.data);
    expect(progress).toContain('Backend provisioned');
    expect(progress).toContain('Build queued');
    expect(mocks.session.backendUrl).toBe('https://codebase.design/app-api/29d65877');
    expect(mocks.enqueueBuild).toHaveBeenCalledTimes(1);
  });
});

describe('app backend capability', () => {
  it('skips provisioning, and never says it is setting one up, when the admin route is broken', async () => {
    const ws = socket();
    mocks.session = makeSession(ws);
    mocks.detectBackendNeeds.mockReturnValue(true);
    mocks.probeTrailbaseAdminRoute.mockResolvedValue({
      usable: false,
      reason: 'TrailBase admin table route answered 404',
    });

    await startBuildFromQA(ws, mocks.session, 'rejected-session', null, { generateAssistantSummary: false });

    const progress = sentTo(ws).filter((m: any) => m.type === 'progress');
    expect(mocks.provisionBackend).not.toHaveBeenCalled();
    expect(progress.map((m: any) => m.message).join('\n')).not.toContain('Setting up your app backend');
    expect(progress.map((m: any) => m.data)).toContain('Backend skipped');
    expect(mocks.session.backendUrl).toBeUndefined();
    expect(mocks.enqueueBuild).toHaveBeenCalledTimes(1);
  });

  it('probes once and reuses the verdict for the next build in the process', async () => {
    mocks.detectBackendNeeds.mockReturnValue(true);
    mocks.provisionBackend.mockResolvedValue({ publicUrl: 'https://codebase.design/app-api/29d65877' });

    mocks.session = makeSession(socket());
    await startBuildFromQA(socket(), mocks.session, 'rejected-session', null, { generateAssistantSummary: false });
    mocks.session = makeSession(socket());
    await startBuildFromQA(socket(), mocks.session, 'rejected-session', null, { generateAssistantSummary: false });

    expect(mocks.probeTrailbaseAdminRoute).toHaveBeenCalledTimes(1);
    expect(mocks.provisionBackend).toHaveBeenCalledTimes(2);
  });
});

describe('admission pre-check', () => {
  it('refuses before provisioning an app backend', async () => {
    const ws = socket();
    mocks.session = makeSession(ws);
    mocks.detectBackendNeeds.mockReturnValue(true);
    mocks.checkBuildAdmission.mockResolvedValue(ACTIVE_LIMIT);

    await expect(startBuildFromQA(ws, mocks.session, 'rejected-session', null)).rejects.toThrow();

    expect(mocks.provisionBackend).not.toHaveBeenCalled();
    expect(mocks.enqueueBuild).not.toHaveBeenCalled();
  });

  it('keeps the final admission decision in enqueueBuild when the pre-check is unavailable', async () => {
    const ws = socket();
    mocks.session = makeSession(ws);
    mocks.checkBuildAdmission.mockRejectedValue(new Error('redis down'));
    const refusal = new BuildQueueAdmissionError(ACTIVE_LIMIT);
    mocks.enqueueBuild.mockRejectedValue(refusal);

    await expect(startBuildFromQA(ws, mocks.session, 'rejected-session', null)).rejects.toBe(refusal);

    expect(mocks.enqueueBuild).toHaveBeenCalledTimes(1);
    expect(mocks.session.lastBuildOutcome).toMatchObject({ status: 'rejected', reason: 'user_active_limit' });
    expect(sentTo(ws).filter((m: any) => m.type === 'error')).toHaveLength(1);
  });
});
