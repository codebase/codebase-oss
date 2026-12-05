/**
 * Approving a plan asks the scaffold router once. It used to ask twice with
 * two cache keys (prompt alone for the game check, then prompt + plan + Q&A),
 * so every Advanced-mode build paid for two routing calls and the second one
 * read the plan's own prose as a framework request.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: null as any,
  glueChat: vi.fn(),
}));

vi.mock('../agent/sessionManager.js', () => ({
  getSession: vi.fn(() => mocks.session),
  persistSession: vi.fn(async () => {}),
}));

vi.mock('../lib/buildQueue.js', () => ({
  BuildQueueAdmissionError: class extends Error {},
  checkBuildAdmission: vi.fn(async () => ({ allowed: true })),
  enqueueBuild: vi.fn(async () => ({ id: 'job-1' })),
  getBuildQueueStats: vi.fn(async () => ({ active: 0, waiting: 0, delayed: 0 })),
  getQueuedBuildPosition: vi.fn(),
  summarizeBuildQueueStatus: vi.fn(() => ({ queued: false, message: 'Build starting' })),
}));

vi.mock('../glue/glueClient.js', () => ({
  glueChat: mocks.glueChat,
  glueRevisePlan: vi.fn(),
  glueBuildSummary: vi.fn(),
  isGlueAvailable: vi.fn(() => true),
}));

vi.mock('../ws/agentsmd.js', () => ({ writeAgentsMd: vi.fn(async () => {}) }));

vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  planNeedsBackend: vi.fn(() => false),
  detectBackendNeeds: vi.fn(() => false),
  isBackendProvisioningAvailable: vi.fn(() => false),
  probeTrailbaseAdminRoute: vi.fn(async () => ({ usable: false, reason: 'test' })),
  provisionBackend: vi.fn(),
}));

vi.mock('../lib/env.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  flag: vi.fn(() => false),
}));

import { startBuildFromQA } from '../ws/planHandlers.js';
import { resolveScaffoldFromQA } from '../services/scaffoldResolver.js';
import { _clearScaffoldRouterCache } from '../services/scaffoldRouter.js';

const PROMPT = 'a 3D racing game where you drift around a city at night';
const QA = [{ questionText: 'Camera?', answer: 'chase cam behind the car' }];
const PLAN = '# Plan\n\nBuild it with vanilla JS + Three.js: a city track, a drifting car, a lap timer.';

function makeSession() {
  return {
    sessionId: 'route-once',
    userId: 'user-1',
    projectId: '29d65877',
    projectDir: null,
    state: 'idle',
    model: 'd4f',
    originalPrompt: PROMPT,
    qaHistory: QA,
    currentPlan: PLAN,
    wsClients: new Set([{ readyState: 1, send: vi.fn() }]),
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  _clearScaffoldRouterCache();
  mocks.glueChat.mockResolvedValue({
    content: JSON.stringify({ scaffoldId: 'scaffold-3d-drive', reason: 'driving game', confidence: 0.9 }),
  });
});

describe('scaffold routing on plan approval', () => {
  it('asks the router once, on the user prompt and answers, never on the plan', async () => {
    mocks.session = makeSession();

    await startBuildFromQA({ readyState: 1, send: vi.fn() }, mocks.session, 'route-once', null, {
      generateAssistantSummary: false,
    });

    expect(mocks.glueChat).toHaveBeenCalledTimes(1);
    const routerInput = mocks.glueChat.mock.calls[0][0][1].content as string;
    expect(routerInput).toContain(PROMPT);
    expect(routerInput).toContain('chase cam behind the car');
    expect(routerInput).not.toContain('a lap timer');
    expect(mocks.session.scaffoldId).toBe('scaffold-3d-drive');
  });

  it('leaves a decision the build preparation stage finds in the cache', async () => {
    mocks.session = makeSession();
    await startBuildFromQA({ readyState: 1, send: vi.fn() }, mocks.session, 'route-once', null, {
      generateAssistantSummary: false,
    });

    const again = await resolveScaffoldFromQA(mocks.session.originalPrompt, mocks.session.qaHistory);

    expect(again.scaffoldId).toBe('scaffold-3d-drive');
    expect(mocks.glueChat).toHaveBeenCalledTimes(1);
  });

  it('routes an uploaded plan on the plan itself, since those are the user\'s words', async () => {
    mocks.session = makeSession();
    mocks.session.originalPrompt = 'Build from uploaded plan: Night Drift';
    mocks.session.qaHistory = [];

    await startBuildFromQA({ readyState: 1, send: vi.fn() }, mocks.session, 'route-once', null, {
      generateAssistantSummary: false,
      routingPrompt: `Build from uploaded plan: Night Drift\n\n${PLAN}`,
    });

    expect(mocks.glueChat).toHaveBeenCalledTimes(1);
    expect(mocks.glueChat.mock.calls[0][0][1].content).toContain('a lap timer');
  });

  it('keeps an explicit scaffold pin out of the router', async () => {
    mocks.session = makeSession();
    mocks.session.scaffoldId = 'scaffold-vanilla';

    await startBuildFromQA({ readyState: 1, send: vi.fn() }, mocks.session, 'route-once', null, {
      generateAssistantSummary: false,
    });

    expect(mocks.glueChat).not.toHaveBeenCalled();
    expect(mocks.session.scaffoldId).toBe('scaffold-vanilla');
  });
});
