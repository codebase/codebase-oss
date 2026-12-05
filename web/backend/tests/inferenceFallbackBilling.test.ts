import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { check, debit, ledger, primary, fallback, fallbackIds } = vi.hoisted(() => ({
  check: vi.fn(), debit: vi.fn(), ledger: vi.fn(), primary: vi.fn(), fallback: vi.fn(),
  fallbackIds: ['cloud-model'],
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requirePlatformAuth: () => (req: any, _res: any, next: any) => {
    req.auth = { sub: 'owner', scopes: ['inference'] };
    req.apiKey = { authType: 'oauth', scopes: ['inference'] };
    next();
  },
}));
vi.mock('../middleware/rateLimit.js', () => ({ rateLimit: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: (_ctx: unknown, fn: () => unknown) => fn(),
}));
vi.mock('../lib/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...args: any[]) => check(...args),
  isCreditSystemAvailable: async () => true,
  debitCredits: (...args: any[]) => debit(...args),
  logUsage: (...args: any[]) => ledger(...args),
}));
vi.mock('../providers/registry.js', () => ({
  resolveModel: (id: string) => {
    if (id === 'cheap' || id === 'cheap-upstream') return {
      provider: 'house', protocol: 'openai',
      model: { id: 'cheap-upstream', costTier: 'cheap', inputCostPerMTok: 0.1, outputCostPerMTok: 0.2 },
    };
    if (id === 'cloud-model') return {
      provider: 'openrouter', protocol: 'openai',
      model: { id, costTier: 'standard', inputCostPerMTok: 2, outputCostPerMTok: 10, providerCostMultiplier: 1.055 },
    };
    return null;
  },
  isModelUserSelectable: (id: string) => id === 'cheap',
  getAllModels: () => [],
}));
vi.mock('../agent/providers.js', async () => {
  const { streamChatWithFallback } = await import('../agent/providerFallback.js');
  return {
    createProviderClientWithFallback: (_provider: string, options: object) => ({
      streamChat: (params: any) => streamChatWithFallback(params, { streamChat: primary },
        fallbackIds.map((model) => ({ model, provider: 'openrouter', streamChat: fallback })), options),
    }),
  };
});

const { default: routes } = await import('../routes/inference.js');
let server: ReturnType<ReturnType<typeof express>['listen']>;
let url: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json(), routes);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/inference/chat`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  vi.resetAllMocks();
  fallbackIds.splice(0, fallbackIds.length, 'cloud-model');
  check.mockResolvedValue({ allowed: true, creditsRemaining: 1_000_000,
    retailPricing: { retailInputRate: 3, retailOutputRate: 15 } });
  ledger.mockResolvedValue(undefined);
  debit.mockImplementation(async (_user: string, usage: any) => ({
    costMicrodollars: 100,
    creditsCharged: usage.model === 'cheap' ? 1 : 8,
  }));
  primary.mockImplementation(async function* () { throw Object.assign(new Error('unavailable'), { status: 503 }); });
  fallback.mockImplementation(async function* () {
    yield { id: 'fallback', choices: [{ delta: { content: 'hello' } }] };
    yield { id: 'fallback', choices: [], usage: {
      prompt_tokens: 100, completion_tokens: 20, cost: 0.002,
      prompt_tokens_details: { cached_tokens: 80, cache_write_tokens: 5 },
    } };
    yield { id: 'fallback', choices: [{ delta: {}, finish_reason: 'stop' }] };
  });
});
function post(stream = false, init: RequestInit = {}, maxTokens = 100) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'cheap', messages: [{ role: 'user', content: 'hi' }], max_tokens: maxTokens, stream }), ...init });
}
function events(body: string) {
  return body.split('\n').filter((line) => line.startsWith('data: ') && !line.includes('[DONE]'))
    .map((line) => JSON.parse(line.slice(6)));
}

describe('CLI fallback billing', () => {
  it.each([false, true])('bills the served cloud model and returns usage/charged credits (stream=%s)', async (stream) => {
    const response = await post(stream);
    expect(response.status).toBe(200);
    const body = stream ? events(await response.text()).at(-1) : await response.json();
    expect(body).toMatchObject({ model: 'cloud-model',
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 80, cache_write_tokens: 5 } },
      codebase_billing: { credits_charged: 8, usage_estimated: false },
    });
    expect(debit).toHaveBeenCalledTimes(1);
    expect(debit).toHaveBeenCalledWith('owner', expect.objectContaining({
      model: 'cloud-model', inputTokens: 100, cachedInputTokens: 80, outputTokens: 20, providerCostMicrodollars: 2110,
    }));
    expect(debit.mock.calls[0][1].usageLog).toMatchObject({
      sessionId: expect.stringMatching(/^cli:/), provider: 'openrouter', isCheapModel: false, cacheWriteInputTokens: 5,
    });
    expect(ledger).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledWith('owner', 'cloud-model', { usageKind: 'inference' });
  });

  it('forwards usage-only SSE chunks without exposing upstream expense or internal fields', async () => {
    const body = events(await (await post(true)).text());
    const usage = body.find((event) => event.usage && !event.codebase_billing);
    expect(usage.choices).toEqual([]);
    expect(usage.usage).not.toHaveProperty('cost');
    expect(usage).not.toHaveProperty('servedModel');
  });

  it('keeps primary aliases for billing when there was no fallback', async () => {
    primary.mockImplementation(async function* () {
      yield { choices: [], usage: { prompt_tokens: 50, completion_tokens: 5 } };
    });
    const result = await (await post()).json();
    expect(result.model).toBe('cheap');
    expect(debit.mock.calls[0][1].model).toBe('cheap');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('does not double-charge repeated cumulative usage snapshots', async () => {
    fallback.mockImplementation(async function* () {
      yield { choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } };
      yield { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } };
      yield { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } };
    });
    await (await post()).text();
    expect(debit).toHaveBeenCalledTimes(1);
    expect(debit.mock.calls[0][1]).toMatchObject({ inputTokens: 100, outputTokens: 20 });
  });

  it('keeps metered failed attempts separate from the successful fallback', async () => {
    primary.mockImplementation(async function* () {
      yield { choices: [{ delta: { content: 'discarded' } }], usage: { prompt_tokens: 50, completion_tokens: 5 } };
      throw Object.assign(new Error('midstream failure'), { status: 503 });
    });
    const result = await (await post()).json();
    expect(result.choices[0].message.content).toBe('hello');
    expect(debit.mock.calls.map((call) => call[1].model)).toEqual(['cheap', 'cheap', 'cloud-model']);
    expect(result.codebase_billing.credits_charged).toBe(10);
    expect(result.usage).toMatchObject({ prompt_tokens: 200, completion_tokens: 30 });
    expect(new Set(debit.mock.calls.map((call) => call[1].debitKey)).size).toBe(3);
  });

  it.each(['balance', 'entitlement', 'unreachable'])('refuses an expensive fallback when its %s check fails', async (reason) => {
    check.mockResolvedValueOnce({ allowed: true, creditsRemaining: 100,
      retailPricing: { retailInputRate: 0.15, retailOutputRate: 0.3 } });
    if (reason === 'balance') check.mockResolvedValueOnce({ allowed: true, creditsRemaining: 1,
      retailPricing: { retailInputRate: 3, retailOutputRate: 15 } });
    if (reason === 'entitlement') check.mockResolvedValueOnce({ allowed: false, reason: 'Model unavailable on plan' });
    if (reason === 'unreachable') check.mockRejectedValueOnce(new Error('credit service unavailable'));
    expect((await post()).status).toBe(reason === 'unreachable' ? 503 : 402);
    expect(fallback).not.toHaveBeenCalled();
    expect(debit).not.toHaveBeenCalled();
  });

  it('refuses an unregistered fallback before any paid request', async () => {
    fallbackIds.splice(0, 1, 'unknown-model');
    expect((await post()).status).toBe(502);
    expect(fallback).not.toHaveBeenCalled();
    expect(debit).not.toHaveBeenCalled();
  });

  it('bills an interrupted fallback at its own rate when usage never arrives', async () => {
    fallback.mockImplementation(async function* ({ signal }: { signal: AbortSignal }) {
      yield { choices: [{ delta: { content: 'first' } }] };
      await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    const client = new AbortController();
    const response = await post(true, { signal: client.signal });
    await response.body!.getReader().read();
    client.abort();
    await vi.waitFor(() => expect(debit).toHaveBeenCalledTimes(1));
    expect(debit.mock.calls[0][1]).toMatchObject({ model: 'cloud-model', outputTokens: 100 });
    expect(debit.mock.calls[0][1].inputTokens).toBeGreaterThan(0);
  });

  it('never presents failed settlement as a zero-credit charge', async () => {
    debit.mockRejectedValueOnce(new Error('ledger unavailable'));
    const result = await (await post()).json();
    expect(result.codebase_billing.credits_charged).toBeNull();
    expect(debit).toHaveBeenCalledTimes(1);
  });

  it('does not mislabel an upstream 503 as a credit-service outage', async () => {
    fallback.mockImplementation(async function* () { throw Object.assign(new Error('cloud unavailable'), { statusCode: 503 }); });
    const response = await post(true);
    expect(response.status).toBe(502);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toMatchObject({ error: 'provider_error' });
  });

  it('holds the pricier fallback estimate against concurrent calls and releases it at settlement', async () => {
    check.mockImplementation(async (_user, model) => ({ allowed: true, creditsRemaining: 200,
      retailPricing: model === 'cheap'
        ? { retailInputRate: 0.15, retailOutputRate: 0.3 }
        : { retailInputRate: 3, retailOutputRate: 15 } }));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    fallback.mockImplementationOnce(async function* () {
      await gate;
      yield { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } };
    });
    const first = post(false, {}, 10_000);
    try {
      await vi.waitFor(() => expect(fallback).toHaveBeenCalledTimes(1));
      expect((await post(false, {}, 200_000)).status).toBe(402);
      expect(primary).toHaveBeenCalledTimes(1);
    } finally { release(); }
    expect((await first).status).toBe(200);
    expect((await post()).status).toBe(200);
  });
});
