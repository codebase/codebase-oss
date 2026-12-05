/**
 * Direct inference calls pay like builds do: the account credit gate runs
 * first, the actual cost is debited after, and an API key's owner-set limit
 * both refuses calls once used up and receives the debit (apiKeyPrefix).
 */
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCheckBuildAllowed,
  mockIsCreditSystemAvailable,
  mockDebitCredits,
  mockLogUsage,
  mockStreamChat,
} = vi.hoisted(() => ({
  mockCheckBuildAllowed: vi.fn(),
  mockIsCreditSystemAvailable: vi.fn(),
  mockDebitCredits: vi.fn(),
  mockLogUsage: vi.fn(),
  mockStreamChat: vi.fn(),
}));

const KEYS: Record<string, Record<string, unknown>> = {
  'budget-key': {
    userId: 'owner', prefix: 'cb_live_budget', scopes: ['inference', 'builds:write'],
    budgetCredits: 500, creditsSpent: 120,
  },
  'spent-key': {
    userId: 'owner', prefix: 'cb_live_spent', scopes: ['inference', 'builds:write'],
    budgetCredits: 500, creditsSpent: 500,
  },
  // 15 credits left: one call fits, and the debit decides whether a second does.
  'tight-key': {
    userId: 'owner', prefix: 'cb_live_tight', scopes: ['inference', 'builds:write'],
    budgetCredits: 100, creditsSpent: 85,
  },
  'tight-key-2': {
    userId: 'owner', prefix: 'cb_live_tight2', scopes: ['inference', 'builds:write'],
    budgetCredits: 100, creditsSpent: 85,
  },
  // A first-party session token (browser / CLI): no key, no key limit.
  'session-token': {
    userId: 'browser-user', scopes: ['inference'], authType: 'oauth',
  },
  'segment-key': { userId: 'owner', prefix: 'cb_live_segments', scopes: ['inference'], budgetCredits: 15, creditsSpent: 0 },
};

vi.mock('../middleware/apiKeyAuth.js', () => {
  const requireApiKey = () => (req: any, res: any, next: any) => {
    const record = KEYS[String(req.headers['x-api-key'] || '')];
    if (!record) return res.status(401).json({ error: 'API key required' });
    req.userId = record.userId;
    req.apiKey = { ...record };
    return next();
  };
  return {
    requireApiKey,
    requirePlatformAuth: () => (req: any, res: any, next: any) => requireApiKey()(req, res, () => {
      req.auth = { sub: req.userId, scopes: req.apiKey.scopes, client_id: 'api-key' };
      next();
    }),
  };
});

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: (_ctx: unknown, fn: () => unknown) => fn(),
}));

vi.mock('../lib/sentry.js', () => ({ captureError: vi.fn() }));

vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...args: any[]) => mockCheckBuildAllowed(...args),
  isCreditSystemAvailable: (...args: any[]) => mockIsCreditSystemAvailable(...args),
  debitCredits: (...args: any[]) => mockDebitCredits(...args),
  logUsage: (...args: any[]) => mockLogUsage(...args),
}));

vi.mock('../agent/providers.js', () => ({
  createProviderClientWithFallback: () => ({ streamChat: (...args: any[]) => mockStreamChat(...args) }),
}));

vi.mock('../providers/registry.js', () => ({
  resolveModel: (id: string) => (id === 'test-model'
    ? { provider: 'test-provider', protocol: 'openai', model: { id: 'upstream-model', costTier: 'standard' } }
    : null),
  isModelUserSelectable: (id: string) => id === 'test-model',
  getAllModels: () => [],
  getProviderEndpoint: () => ({ baseUrl: 'http://127.0.0.1:9', apiKey: 'x' }),
}));

// @ts-expect-error — plain JS modules
const { default: inferenceRoutes } = await import('../routes/inference.js');
// @ts-expect-error — plain JS modules
const { default: v1InferenceRoutes } = await import('../routes/v1/inference.js');

async function* completion() {
  yield { id: 'c1', choices: [{ delta: { content: 'hello' } }] };
  yield { id: 'c1', choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } };
}

let server: ReturnType<ReturnType<typeof express>['listen']>;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(inferenceRoutes);
  app.use(v1InferenceRoutes);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.clearAllMocks();
  mockIsCreditSystemAvailable.mockResolvedValue(true);
  mockCheckBuildAllowed.mockResolvedValue({ allowed: true, creditsRemaining: 1_000_000,
    retailPricing: { retailInputRate: 1.5, retailOutputRate: 15 } });
  mockDebitCredits.mockResolvedValue({ costMicrodollars: 900, creditsCharged: 1 });
  mockLogUsage.mockResolvedValue(undefined);
  mockStreamChat.mockImplementation(() => completion());
});

function chat(path: string, key: string, body: Record<string, unknown> = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }], max_tokens: 100, ...body }),
  });
}

const CHAT_ROUTES = ['/api/v1/inference/chat', '/inference/chat', '/inference/chat/completions'];

describe.each(CHAT_ROUTES)('%s with an API key', (path) => {
  it('runs the account gate and debits the actual cost to the key', async () => {
    const res = await chat(path, 'budget-key');

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.choices[0].message.content).toBe('hello');
    expect(mockCheckBuildAllowed).toHaveBeenCalledWith('owner', 'test-model', { usageKind: 'inference' });
    expect(mockDebitCredits).toHaveBeenCalledWith('owner', expect.objectContaining({
      model: 'test-model',
      inputTokens: 100,
      outputTokens: 20,
      chargeCredits: true,
      apiKeyPrefix: 'cb_live_budget',
    }));
  });

  it('refuses with 402 key-budget-exhausted before calling a model when the key limit is used', async () => {
    const res = await chat(path, 'spent-key');

    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({
      error: 'key-budget-exhausted',
      code: 'key-budget-exhausted',
      keyBudget: { prefix: 'cb_live_spent', budgetCredits: 500, creditsRemaining: 0 },
    });
    expect(mockStreamChat).not.toHaveBeenCalled();
    expect(mockDebitCredits).not.toHaveBeenCalled();
  });

  it('refuses with 402 when the account cannot pay', async () => {
    mockCheckBuildAllowed.mockResolvedValue({ allowed: false, reason: 'Out of credits', code: 'insufficient-credits' });
    const res = await chat(path, 'budget-key');

    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ error: 'insufficient_credits', error_description: 'Out of credits' });
    expect(mockStreamChat).not.toHaveBeenCalled();
  });

  it('refuses with 503 when the credit gate is unreachable', async () => {
    mockCheckBuildAllowed.mockRejectedValue(new Error('convex down'));
    const res = await chat(path, 'budget-key');

    expect(res.status).toBe(503);
    expect(mockStreamChat).not.toHaveBeenCalled();
  });

  it('debits streamed calls to the key too', async () => {
    const res = await chat(path, 'budget-key', { stream: true });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('[DONE]');
    await vi.waitFor(() => expect(mockDebitCredits).toHaveBeenCalledWith('owner', expect.objectContaining({
      apiKeyPrefix: 'cb_live_budget',
      inputTokens: 100,
      outputTokens: 20,
    })));
  });
});

describe('key spend across calls', () => {
  it('keeps the key hold until every retry segment settles', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mockStreamChat.mockImplementationOnce(async function* () {
      yield { choices: [{ delta: { content: 'discarded' } }], usage: { prompt_tokens: 50, completion_tokens: 5 } };
      yield { codebaseTurnReset: true };
      yield { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 10 } };
    });
    mockDebitCredits.mockResolvedValueOnce({ creditsCharged: 1, apiKeyCreditsSpent: 1 });
    mockDebitCredits.mockImplementationOnce(async () => {
      await gate;
      return { creditsCharged: 1, apiKeyCreditsSpent: 2 };
    });
    const first = chat('/inference/chat', 'segment-key');
    try {
      await vi.waitFor(() => expect(mockDebitCredits).toHaveBeenCalledTimes(2));
      expect((await chat('/inference/chat', 'segment-key')).status).toBe(402);
    } finally { release(); }
    expect((await first).status).toBe(200);
    expect((await chat('/inference/chat', 'segment-key')).status).toBe(200);
  });

  it('refuses the next call once the settled debit uses the rest of the limit', async () => {
    mockDebitCredits.mockResolvedValue({ costMicrodollars: 9000, creditsCharged: 10, apiKeyCreditsSpent: 95 });
    expect((await chat('/api/v1/inference/chat', 'tight-key')).status).toBe(200);

    // The stored record still says 85 spent; the settled debit says 95.
    const second = await chat('/api/v1/inference/chat', 'tight-key');
    expect(second.status).toBe(402);
    expect(await second.json()).toMatchObject({ code: 'key-budget-exhausted' });
  });

  it('releases the hold after each call so sequential small calls keep working', async () => {
    mockDebitCredits.mockResolvedValue({ costMicrodollars: 500, creditsCharged: 1, apiKeyCreditsSpent: 86 });
    expect((await chat('/inference/chat', 'tight-key-2')).status).toBe(200);
    expect((await chat('/inference/chat', 'tight-key-2')).status).toBe(200);
  });

  it('releases the hold when the account gate refuses', async () => {
    mockCheckBuildAllowed.mockResolvedValueOnce({ allowed: false, reason: 'Out of credits' });
    expect((await chat('/inference/chat', 'tight-key-2')).status).toBe(402);
    expect((await chat('/inference/chat', 'tight-key-2')).status).toBe(200);
  });
});

describe('first-party session inference', () => {
  it('is billed to the account with no key attribution', async () => {
    const res = await chat('/inference/chat', 'session-token');

    expect(res.status).toBe(200);
    expect(mockCheckBuildAllowed).toHaveBeenCalledWith('browser-user', 'test-model', { usageKind: 'inference' });
    const [, args] = mockDebitCredits.mock.calls[0];
    expect(args).toMatchObject({ chargeCredits: true, inputTokens: 100, outputTokens: 20 });
    expect(args).not.toHaveProperty('apiKeyPrefix');
  });
});

describe('/inference/messages with an API key', () => {
  it('refuses with 402 key-budget-exhausted when the key limit is used', async () => {
    const res = await chat('/inference/messages', 'spent-key');

    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ code: 'key-budget-exhausted' });
    expect(mockCheckBuildAllowed).not.toHaveBeenCalled();
  });
});
