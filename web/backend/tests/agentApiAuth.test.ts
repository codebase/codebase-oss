/**
 * Agent API auth gate.
 *
 * The open-when-unconfigured path used to key on `NODE_ENV !== 'production'`,
 * so a production host booted without NODE_ENV read as "not production". Since
 * self-serve dashboard keys are the normal path, AGENT_API_KEYS is routinely
 * empty — that combination served the whole headless-build API unauthenticated.
 * Safety must never be inferred from an absent variable (bd code-yk5s).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  nodeEnv: undefined as string | undefined,
  convexQuery: vi.fn(async () => null as Record<string, unknown> | null),
}));

vi.mock('../lib/env.js', () => ({
  env: {},
  get isProd() {
    return mocks.nodeEnv === 'production';
  },
  get isDev() {
    return mocks.nodeEnv === 'development';
  },
  get isTest() {
    return mocks.nodeEnv === 'test';
  },
}));

// Heavy build-path dependencies the auth gate never touches.
vi.mock('../agent/sessionManager.js', () => ({ createSession: vi.fn(), persistSession: vi.fn() }));
vi.mock('../agent/nativeStreamProcessor.js', () => ({ runBuildTurn: vi.fn() }));
vi.mock('../agent/buildEventSink.js', () => ({ createCollectingBuildEventSink: vi.fn() }));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'test-model' }));
vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  planNeedsBackend: vi.fn(),
  detectBackendNeeds: vi.fn(),
  provisionBackend: vi.fn(),
}));
vi.mock('../lib/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../services/projectService.js', () => ({ projectService: {} }));
vi.mock('../lib/convexClient.js', () => ({ convexQuery: (...a: unknown[]) => mocks.convexQuery(...(a as [])) }));
vi.mock('../lib/inlineAttachments.js', () => ({ inlineAttachments: vi.fn() }));
vi.mock('../services/projectExportService.js', () => ({ appendProjectSource: vi.fn() }));
vi.mock('../middleware/apiKeyAuth.js', () => ({ hashKey: (k: string) => `hash:${k}` }));
// verifyDashboardKey resolves this through a dynamically-built import path.
vi.mock('../../convex/_generated/api.js', () => ({
  internal: { apiKeys: { getByHash: 'apiKeys.getByHash' } },
}));

async function loadGate({ envKeys }: { envKeys?: string } = {}) {
  vi.resetModules();
  if (envKeys === undefined) delete process.env.AGENT_API_KEYS;
  else process.env.AGENT_API_KEYS = envKeys;
  const mod = await import('../routes/agentApi.js');
  return mod.authMiddleware as (req: any, res: any, next: any) => Promise<unknown>;
}

function fakeReqRes() {
  const res: any = {
    statusCode: 0,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return { req: { headers: {}, body: {}, query: {} } as any, res, next: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.nodeEnv = undefined;
  mocks.convexQuery.mockResolvedValue(null);
});

describe('agent API auth gate', () => {
  it('rejects an unkeyed request when NODE_ENV is unset', async () => {
    // The defect: unset NODE_ENV + empty AGENT_API_KEYS opened everything.
    const gate = await loadGate();
    const { req, res, next } = fakeReqRes();

    await gate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it('rejects an unkeyed request on an unrecognised NODE_ENV', async () => {
    mocks.nodeEnv = 'staging';
    const gate = await loadGate();
    const { req, res, next } = fakeReqRes();

    await gate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it('rejects an unkeyed request in production', async () => {
    mocks.nodeEnv = 'production';
    const gate = await loadGate();
    const { req, res, next } = fakeReqRes();

    await gate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it('opens only on an explicit dev declaration with no keys configured', async () => {
    mocks.nodeEnv = 'development';
    const gate = await loadGate();
    const { req, res, next } = fakeReqRes();

    await gate(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.agentKeyId).toBe('dev');
  });

  it('does not open in dev once env keys are configured', async () => {
    mocks.nodeEnv = 'development';
    const gate = await loadGate({ envKeys: 'secret-key' });
    const { req, res, next } = fakeReqRes();

    await gate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it('accepts a configured env partner key with NODE_ENV unset', async () => {
    const gate = await loadGate({ envKeys: 'secret-key' });
    const { req, res, next } = fakeReqRes();
    req.headers.authorization = 'Bearer secret-key';

    await gate(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.agentKeyId).toBeTruthy();
  });

  it('accepts a valid self-serve dashboard key with NODE_ENV unset', async () => {
    mocks.convexQuery.mockResolvedValue({ userId: 'u1', scopes: ['builds:write'] });
    const gate = await loadGate();
    const { req, res, next } = fakeReqRes();
    req.headers.authorization = 'Bearer dashboard-key';

    await gate(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.apiKeyUserId).toBe('u1');
  });

  it('ignores a key in the query string, where it would land in access logs', async () => {
    const gate = await loadGate({ envKeys: 'partner-secret' });
    const { req, res, next } = fakeReqRes();
    req.query = { apiKey: 'partner-secret' };

    await gate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });
});

describe('agent build owner', () => {
  it('uses the dashboard key owner and ignores the body', async () => {
    await loadGate();
    const { resolveAgentUserId } = await import('../routes/agentApi.js');
    expect(resolveAgentUserId({ userId: 'owner@example.com' }, 'someone-else')).toEqual({ userId: 'owner@example.com' });
  });

  it('accepts a well-formed partner-named user and defaults to agent', async () => {
    await loadGate();
    const { resolveAgentUserId } = await import('../routes/agentApi.js');
    expect(resolveAgentUserId(null, 'user@example.com')).toEqual({ userId: 'user@example.com' });
    expect(resolveAgentUserId(null, undefined)).toEqual({ userId: 'agent' });
  });

  it.each(['../../etc', 'a/b', '', 'x'.repeat(200), 'anon_victim', { $ne: 1 }])('refuses partner-named user %j', async (userId) => {
    await loadGate();
    const { resolveAgentUserId } = await import('../routes/agentApi.js');
    expect(resolveAgentUserId(null, userId)).toHaveProperty('error');
  });
});
