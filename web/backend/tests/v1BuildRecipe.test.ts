/**
 * Agents target a Base recipe through POST /api/v1/builds the way the Base
 * builder does over WS: `recipe` is one of the backend's recipe ids, only
 * meaningful with scaffold-base, and lands on the session so the system
 * prompt and the publish checklist read the same intent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const { mockCreateSession, mockCheckBuildAllowed, mockRunBuildTurn } = vi.hoisted(() => ({
  mockCreateSession: vi.fn(),
  mockCheckBuildAllowed: vi.fn(),
  mockRunBuildTurn: vi.fn(),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, res: any, next: any) => {
    if (req.headers['x-api-key'] !== 'writer-key') return res.status(401).json({ error: 'API key required' });
    req.userId = 'api-user';
    req.apiKey = { scopes: ['builds:read', 'builds:write'] };
    return next();
  },
}));
vi.mock('../middleware/rateLimit.js', () => ({
  deriveBuildCreationIdentity: (req: any) => ({ key: `u:${req.userId || 'unknown'}`, tier: 'free' }),
  normalizeRateLimitTier: (tier: string) => tier,
  rateLimit: (opts: any = {}) => Object.assign((_req: any, _res: any, next: any) => next(), { family: opts.family }),
}));
vi.mock('../agent/sessionManager.js', () => ({
  createSession: (...args: any[]) => mockCreateSession(...args),
  getSession: vi.fn(),
  restoreSession: vi.fn(),
  switchModel: vi.fn(),
  sessions: new Map(),
}));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: vi.fn() } }));
vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: (...args: any[]) => mockRunBuildTurn(...args),
  stopBuild: vi.fn(),
}));
vi.mock('../lib/logger.js', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));
vi.mock('../lib/convexClient.js', () => ({ convexMutation: vi.fn() }));
vi.mock('../services/creditService.js', () => ({ checkBuildAllowed: (...args: any[]) => mockCheckBuildAllowed(...args) }));
vi.mock('../services/processManager.js', () => ({ ensurePreviewRunning: vi.fn(), stopServer: vi.fn() }));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'gpt-test' }));
vi.mock('../services/scaffoldResolver.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveScaffoldFromQA: async () => ({ scaffoldId: 'scaffold-react', reason: 'test', source: 'test', confidence: 1 }),
}));

import buildsRoutes from '../routes/v1/builds.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(buildsRoutes);

const post = (body: Record<string, unknown>) => invokeJson(app, 'POST', '/api/v1/builds', { headers: { 'x-api-key': 'writer-key' }, body });

beforeEach(() => {
  mockCreateSession.mockReset().mockImplementation(async ({ sessionId, scaffoldId, recipe }: any) => ({
    entry: { sessionId, userId: 'api-user', projectId: `proj-${sessionId.slice(0, 4)}`, scaffoldId, recipe, model: 'gpt-test', state: 'idle' },
    project: { id: 'proj' },
  }));
  mockCheckBuildAllowed.mockReset().mockResolvedValue({ allowed: true });
  mockRunBuildTurn.mockReset().mockResolvedValue(undefined);
});

describe('POST /api/v1/builds recipe', () => {
  it('rejects an unknown recipe before touching billing or the session store', async () => {
    const res = await post({ prompt: 'A tip jar', scaffold: 'scaffold-base', recipe: 'finance' });
    expect(res.status).toBe(400);
    expect((res.json as any).error).toMatch(/payments, social, game, mint/);
    expect(mockCheckBuildAllowed).not.toHaveBeenCalled();
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it('rejects a recipe without the Base scaffold, whether omitted or another scaffold', async () => {
    for (const body of [{ prompt: 'A tip jar', recipe: 'payments' }, { prompt: 'A tip jar', scaffold: 'scaffold-next', recipe: 'payments' }]) {
      const res = await post(body);
      expect(res.status, JSON.stringify(res.json)).toBe(400);
      expect((res.json as any).error).toMatch(/scaffold-base/);
    }
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it('carries a valid recipe to the new session with scaffold-base', async () => {
    const res = await post({ prompt: 'A tip jar for my music', scaffold: 'scaffold-base', recipe: 'payments' });
    expect(res.status, JSON.stringify(res.json)).toBe(202);
    expect(mockCreateSession).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'api-user',
      scaffoldId: 'scaffold-base',
      recipe: 'payments',
    }));
    expect(mockRunBuildTurn).toHaveBeenCalledWith('A tip jar for my music', expect.objectContaining({ recipe: 'payments' }), expect.any(Object), expect.any(Object));
  });

  it('stores no recipe when none is sent, for Base and non-Base builds alike', async () => {
    expect((await post({ prompt: 'A tip jar', scaffold: 'scaffold-base' })).status).toBe(202);
    expect((await post({ prompt: 'A todo list' })).status).toBe(202);
    for (const [args] of mockCreateSession.mock.calls) expect(args.recipe).toBeNull();
    expect(mockCreateSession.mock.calls.map(([args]) => args.scaffoldId)).toEqual(['scaffold-base', 'scaffold-react']);
  });

  it('documents scaffold and recipe on the build request in the OpenAPI spec', async () => {
    // @ts-expect-error JS module without types
    const { getSpec } = await import('../lib/openapi.js');
    const props = getSpec().paths['/api/v1/builds'].post.requestBody.content['application/json'].schema.properties;
    expect(props.scaffold).toMatchObject({ type: 'string' });
    expect(props.recipe).toMatchObject({ type: 'string', enum: ['payments', 'social', 'game', 'mint'] });
  });
});
