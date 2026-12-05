/**
 * The headless POST /api/agent/build surface accepts self-serve dashboard
 * keys too, so it must honour the same owner controls as /api/v1/builds:
 * the key's spending limit, the account's credit gate, and billing the
 * key's owner — never a userId the caller names in the body.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  checkBuildAllowed: vi.fn(),
  createSession: vi.fn(),
  runBuildTurn: vi.fn(),
}));

vi.mock('../lib/env.js', () => ({ env: {}, isProd: false, isDev: false, isTest: false }));
vi.mock('../agent/sessionManager.js', () => ({
  createSession: (...a: unknown[]) => mocks.createSession(...a),
  persistSession: vi.fn(),
}));
vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: (...a: unknown[]) => mocks.runBuildTurn(...a),
}));
vi.mock('../agent/buildEventSink.js', () => ({ createCollectingBuildEventSink: () => ({ events: [] }) }));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'test-model' }));
vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  planNeedsBackend: () => false,
  detectBackendNeeds: () => false,
  provisionBackend: vi.fn(),
}));
vi.mock('../lib/backendCapability.js', () => ({ ensureBackendCapability: async () => false }));
vi.mock('../lib/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../services/projectService.js', () => ({ projectService: {} }));
vi.mock('../services/scaffoldResolver.js', () => ({
  resolveScaffoldFromQA: async () => ({ scaffoldId: 'scaffold-vanilla' }),
}));
vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...a: unknown[]) => mocks.checkBuildAllowed(...a),
}));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...a: unknown[]) => mocks.convexQuery(...a),
  convexMutation: (...a: unknown[]) => mocks.convexMutation(...a),
}));
vi.mock('../lib/inlineAttachments.js', () => ({ inlineAttachments: (prompt: string) => ({ prompt }) }));
vi.mock('../services/projectExportService.js', () => ({ appendProjectSource: vi.fn() }));
vi.mock('../ws/agentsmd.js', () => ({ writeAgentsMd: vi.fn(async () => {}) }));
vi.mock('../middleware/apiKeyAuth.js', () => ({ hashKey: (k: string) => `hash:${k}` }));
const generatedApi = {
  internal: { apiKeys: { getByHash: 'apiKeys.getByHash', recordBuild: 'apiKeys.recordBuild' } },
};
vi.mock('../../convex/_generated/api.js', () => generatedApi);
vi.mock('/convex/_generated/api.js', () => generatedApi);

import agentApiRoutes from '../routes/agentApi.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(agentApiRoutes);

function keyRecord(over: Record<string, unknown> = {}) {
  return {
    userId: 'owner-1', prefix: 'cb_live_agent', scopes: ['builds:write'],
    revokedAt: null, expiresAt: null, budgetCredits: 500, creditsSpent: 100,
    ...over,
  };
}

let session: Record<string, any>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.convexQuery.mockResolvedValue(keyRecord());
  mocks.convexMutation.mockResolvedValue(undefined);
  mocks.checkBuildAllowed.mockResolvedValue({ allowed: true });
  mocks.createSession.mockImplementation(async ({ userId }: { userId: string }) => {
    session = { sessionId: 's1', userId };
    return { entry: session, project: { id: 'proj-1' } };
  });
  mocks.runBuildTurn.mockResolvedValue(undefined);
});

function build(body: Record<string, unknown> = { prompt: 'Make a todo app' }) {
  return invokeJson(app, 'POST', '/agent/build', {
    headers: { authorization: 'Bearer cb_live_agent_secret' },
    body,
  });
}

describe('POST /agent/build with a dashboard key', () => {
  it('refuses with 402 key-budget-exhausted before creating anything', async () => {
    // Its own prefix: a key's settled spend only ever rises, and the
    // in-process ledger remembers it for the life of the process.
    mocks.convexQuery.mockResolvedValue(keyRecord({ prefix: 'cb_live_agent_spent', creditsSpent: 500 }));
    const res = await build();
    expect(res.status).toBe(402);
    expect(res.json).toMatchObject({
      code: 'key-budget-exhausted',
      error: 'key-budget-exhausted',
      keyBudget: { budgetCredits: 500, creditsRemaining: 0 },
    });
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.runBuildTurn).not.toHaveBeenCalled();
  });

  it('refuses with 402 when the owner account cannot cover the build', async () => {
    mocks.checkBuildAllowed.mockResolvedValue({
      allowed: false, code: 'insufficient-credits',
      reason: 'A build with this model needs about 60 credits and you have 3.', creditsRemaining: 3,
    });
    const res = await build();
    expect(res.status).toBe(402);
    expect(res.json).toEqual({
      error: 'insufficient-credits',
      error_description: 'A build with this model needs about 60 credits and you have 3.',
      code: 'insufficient-credits',
      creditsRemaining: 3,
    });
    expect(mocks.checkBuildAllowed).toHaveBeenCalledWith('owner-1', 'test-model', { prospectiveProject: true });
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it('refuses with 503 when the billing check itself is down', async () => {
    mocks.checkBuildAllowed.mockRejectedValue(new Error('convex down'));
    const res = await build();
    expect(res.status).toBe(503);
    expect(res.json).toMatchObject({ code: 'billing_unavailable' });
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it('builds as the key owner, ignoring a userId in the body, bound to the key', async () => {
    let bound: any = null;
    mocks.runBuildTurn.mockImplementation(async (_p: string, s: any) => { bound = s.apiKeyBudget; });
    const res = await build({ prompt: 'Make a todo app', userId: 'victim-user' });
    expect(res.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner-1' }));
    expect(bound).toMatchObject({ prefix: 'cb_live_agent', budgetCredits: 500, creditsSpent: 100, creditsRemaining: 400 });
    expect(session.apiKeyBudget ?? null).toBeNull();
  });
});

describe('POST /agent/build — key budget under concurrent builds', () => {
  async function flush() {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it('lets exactly one of two simultaneous builds through when only one fits, then frees it', async () => {
    // 15 credits left: room for one smallest build (10), not two.
    mocks.convexQuery.mockResolvedValue(keyRecord({ prefix: 'cb_live_agent_tight', budgetCredits: 100, creditsSpent: 85 }));
    const finishers: Array<() => void> = [];
    mocks.runBuildTurn.mockImplementation(() => new Promise<void>((resolve) => { finishers.push(resolve); }));

    const first = build();
    const second = build();
    const refused = await Promise.race([first, second]);
    expect(refused.status).toBe(402);
    expect(refused.json).toMatchObject({
      code: 'key-budget-exhausted',
      error_description: expect.stringContaining('still running on this API key'),
    });
    await flush();
    expect(finishers).toHaveLength(1);
    finishers[0]();
    const done = await Promise.all([first, second]);
    expect(done.map((r) => r.status).sort()).toEqual([200, 402]);

    // Released on completion: the next build fits again.
    mocks.runBuildTurn.mockResolvedValue(undefined);
    expect((await build()).status).toBe(200);
  });

  it('releases the hold when the build fails or setup throws', async () => {
    mocks.convexQuery.mockResolvedValue(keyRecord({ prefix: 'cb_live_agent_fail', budgetCredits: 100, creditsSpent: 85 }));
    mocks.runBuildTurn.mockRejectedValueOnce(new Error('stream crashed'));
    expect((await build()).status).toBe(500);
    mocks.createSession.mockRejectedValueOnce(new Error('disk full'));
    expect((await build()).status).toBe(500);
    mocks.checkBuildAllowed.mockResolvedValueOnce({ allowed: false, code: 'insufficient-credits', reason: 'no' });
    expect((await build()).status).toBe(402);
    expect((await build()).status).toBe(200);
  });
});
