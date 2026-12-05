/**
 * Direct inference must be paid for however the call ends: a client that
 * hangs up before the final usage chunk is billed the reserved estimate, and
 * a call whose worst case the balance cannot cover is refused up front.
 */
import type { AddressInfo } from 'node:net';
import http from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCheckBuildAllowed, mockDebitCredits, mockStreamChat, upstream } = vi.hoisted(() => ({
  mockCheckBuildAllowed: vi.fn(),
  mockDebitCredits: vi.fn(),
  mockStreamChat: vi.fn(),
  upstream: { url: '' },
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requirePlatformAuth: () => (req: any, _res: any, next: any) => {
    req.apiKey = { scopes: ['inference'], authType: 'oauth' };
    req.userId = String(req.headers['x-user'] || 'user-1');
    req.auth = { sub: req.userId, scopes: ['inference'], client_id: 'cli' };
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
  checkBuildAllowed: (...a: any[]) => mockCheckBuildAllowed(...a),
  isCreditSystemAvailable: async () => true,
  debitCredits: (...a: any[]) => mockDebitCredits(...a),
  logUsage: async () => undefined,
}));
vi.mock('../agent/providers.js', () => ({
  createProviderClientWithFallback: () => ({ streamChat: (...a: any[]) => mockStreamChat(...a) }),
}));
vi.mock('../providers/registry.js', () => ({
  // $1 in / $10 out per Mtok wholesale.
  resolveModel: () => ({
    provider: 'p', protocol: 'openai',
    model: { id: 'upstream', costTier: 'standard', inputCostPerMTok: 1, outputCostPerMTok: 10 },
  }),
  isModelUserSelectable: () => true,
  getAllModels: () => [],
  getProviderEndpoint: () => ({ baseUrl: upstream.url, apiKey: 'k', authStyle: 'bearer' }),
}));

// @ts-expect-error — plain JS module
const { default: inferenceRoutes } = await import('../routes/inference.js');

let server: http.Server;
let upstreamServer: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(inferenceRoutes);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Anthropic-style upstream: first event, then hangs (never sends usage).
  upstreamServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"text":"hi"}}\n\n');
  });
  await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
  upstream.url = `http://127.0.0.1:${(upstreamServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  upstreamServer.closeAllConnections();
  await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckBuildAllowed.mockResolvedValue({ allowed: true, creditsRemaining: 1_000_000,
    retailPricing: { retailInputRate: 1.5, retailOutputRate: 15 } });
  mockDebitCredits.mockResolvedValue({ costMicrodollars: 0, creditsCharged: 0 });
});

function post(path: string, body: Record<string, unknown>, init: RequestInit = {}, user = 'user-1') {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-user': user },
    body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }], ...body }),
    ...init,
  });
}

describe('streaming settlement', () => {
  it('bills the reserved estimate when the client hangs up before usage arrives', async () => {
    mockStreamChat.mockImplementation(async function* ({ signal }: { signal: AbortSignal }) {
      yield { id: 'c', choices: [{ delta: { content: 'first' } }] };
      // Like the real provider fetch: an aborted signal rejects the read.
      await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    const client = new AbortController();
    const res = await post('/inference/chat', { stream: true, max_tokens: 1000 }, { signal: client.signal });
    await res.body!.getReader().read();
    client.abort();

    await vi.waitFor(() => expect(mockDebitCredits).toHaveBeenCalledTimes(1));
    const [, args] = mockDebitCredits.mock.calls[0];
    expect(args.outputTokens).toBe(1000);
    expect(args.inputTokens).toBeGreaterThan(0);
  });

  it('bills usage seen so far when the upstream fails mid-stream', async () => {
    mockDebitCredits.mockResolvedValue({ costMicrodollars: 100, creditsCharged: 2 });
    mockStreamChat.mockImplementation(async function* () {
      yield { id: 'c', choices: [{ delta: { content: 'a' } }], usage: { prompt_tokens: 40, completion_tokens: 7 } };
      throw new Error('upstream exploded');
    });
    const text = await (await post('/inference/chat', { stream: true })).text();
    await vi.waitFor(() => expect(mockDebitCredits).toHaveBeenCalledTimes(1));
    expect(mockDebitCredits.mock.calls[0][1]).toMatchObject({ inputTokens: 40, outputTokens: 7 });
    const events = text.split('\n').filter((line) => line.startsWith('data: {')).map((line) => JSON.parse(line.slice(6)));
    const receiptIndex = events.findIndex((event) => event.choices?.length === 0 && event.codebase_billing);
    const errorIndex = events.findIndex((event) => event.error);
    expect(receiptIndex).toBeGreaterThanOrEqual(0);
    expect(receiptIndex).toBeLessThan(errorIndex);
    expect(events[receiptIndex].codebase_billing).toMatchObject({ credits_charged: 2, usage_estimated: false });
  });

  it('charges nothing when the upstream fails before producing anything', async () => {
    mockStreamChat.mockImplementation(async function* () {
      throw new Error('connect refused');
    });
    const res = await post('/inference/chat', {});
    expect(res.status).toBe(502);
    expect(mockDebitCredits).not.toHaveBeenCalled();
  });

  it('bills the estimate on /inference/messages when the client hangs up mid-stream', async () => {
    const client = new AbortController();
    const res = await post('/inference/messages', { stream: true, max_tokens: 500 }, { signal: client.signal });
    await res.body!.getReader().read();
    client.abort();

    await vi.waitFor(() => expect(mockDebitCredits).toHaveBeenCalledTimes(1));
    expect(mockDebitCredits.mock.calls[0][1].outputTokens).toBe(500);
  });
});

describe('estimate reservation', () => {
  it('refuses a call whose worst-case cost exceeds the balance', async () => {
    // 1M output tokens at $10/Mtok x1.5 = 15,000 credits.
    mockCheckBuildAllowed.mockResolvedValue({ allowed: true, creditsRemaining: 100,
      retailPricing: { retailInputRate: 1.5, retailOutputRate: 15 } });
    const res = await post('/inference/chat', { max_tokens: 1_000_000 });
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ error: 'insufficient_credits' });
    expect(mockStreamChat).not.toHaveBeenCalled();
  });

  it('holds a running call so a parallel one cannot spend the same balance', async () => {
    // Each call: 4000 output tokens -> 60 credits. Balance 100 fits one.
    mockCheckBuildAllowed.mockResolvedValue({ allowed: true, creditsRemaining: 100,
      retailPricing: { retailInputRate: 1.5, retailOutputRate: 15 } });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mockStreamChat.mockImplementationOnce(async function* () {
      await gate;
      yield { id: 'c', choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
    });
    const first = post('/inference/chat', { max_tokens: 4000 }, {}, 'parallel-user');
    await vi.waitFor(() => expect(mockStreamChat).toHaveBeenCalledTimes(1));

    const second = await post('/inference/chat', { max_tokens: 4000 }, {}, 'parallel-user');
    expect(second.status).toBe(402);

    release();
    expect((await first).status).toBe(200);
    mockStreamChat.mockImplementationOnce(async function* () {
      yield { id: 'c', choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
    });
    expect((await post('/inference/chat', { max_tokens: 4000 }, {}, 'parallel-user')).status).toBe(200);
  });
});
