/**
 * The inference proxy aborts the upstream model call when the client hangs
 * up — and only then. Node emits `close` on the request as soon as its body
 * has been read, so listening there aborted every POST before the model
 * answered.
 */
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockStreamChat } = vi.hoisted(() => ({ mockStreamChat: vi.fn() }));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requirePlatformAuth: () => (req: any, _res: any, next: any) => {
    req.apiKey = { scopes: ['inference'], authType: 'oauth' };
    req.userId = 'user-1';
    req.auth = { sub: 'user-1', scopes: ['inference'], client_id: 'cli' };
    next();
  },
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: (_ctx: unknown, fn: () => unknown) => fn(),
}));
vi.mock('../lib/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: async () => ({ allowed: true, creditsRemaining: 1_000_000,
    retailPricing: { retailInputRate: 1.5, retailOutputRate: 15 } }),
  isCreditSystemAvailable: async () => true,
  debitCredits: async () => ({ costMicrodollars: 0, creditsCharged: 0 }),
  logUsage: async () => undefined,
}));
vi.mock('../agent/providers.js', () => ({
  createProviderClientWithFallback: () => ({ streamChat: (...args: any[]) => mockStreamChat(...args) }),
}));
vi.mock('../providers/registry.js', () => ({
  resolveModel: () => ({ provider: 'p', protocol: 'openai', model: { id: 'upstream', costTier: 'standard' } }),
  isModelUserSelectable: () => true,
  getAllModels: () => [],
  getProviderEndpoint: () => null,
}));

// @ts-expect-error — plain JS module
const { default: inferenceRoutes } = await import('../routes/inference.js');

let server: ReturnType<ReturnType<typeof express>['listen']>;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(inferenceRoutes);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => mockStreamChat.mockReset());

const body = JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });

describe('inference upstream abort', () => {
  it('lets a slow model answer a POST whose body was already read', async () => {
    let signal: AbortSignal | undefined;
    mockStreamChat.mockImplementation(async function* (params: { signal: AbortSignal }) {
      signal = params.signal;
      await new Promise((resolve) => setTimeout(resolve, 50));
      yield { id: 'c', choices: [{ delta: { content: 'hello' } }] };
      yield { id: 'c', choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } };
    });

    const res = await fetch(`${baseUrl}/inference/chat`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
    });

    expect(res.status).toBe(200);
    expect((await res.json()).choices[0].message.content).toBe('hello');
    expect(signal?.aborted).toBe(false);
  });

  it('aborts the upstream call when the client disconnects mid-stream', async () => {
    let signal: AbortSignal | undefined;
    mockStreamChat.mockImplementation(async function* (params: { signal: AbortSignal }) {
      signal = params.signal;
      yield { id: 'c', choices: [{ delta: { content: 'first' } }] };
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    });

    const client = new AbortController();
    const res = await fetch(`${baseUrl}/inference/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...JSON.parse(body), stream: true }),
      signal: client.signal,
    });
    const reader = res.body!.getReader();
    await reader.read();
    client.abort();

    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
  });
});
