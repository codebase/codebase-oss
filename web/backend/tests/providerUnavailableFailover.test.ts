/**
 * A provider whose account is dead (expired plan, no credit, revoked key)
 * fails over once, without retries, and stays out of later turns until its
 * cooldown passes. Evidence: prod 2026-09-27, every glm-5.2 call returned
 * Zhipu 429 code 1309 and was retried 4x with backoff on every turn.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const opsAlerts = vi.hoisted(() => ({ sendOpsAlert: vi.fn(async () => ({ sent: true })) }));
vi.mock('../services/discordAlerts.js', () => ({
  sendOpsAlert: opsAlerts.sendOpsAlert,
  resolveOpsAlert: vi.fn(async () => ({ sent: false })),
  sendProviderAlert: vi.fn(async () => {}),
  sendStatusDashboard: vi.fn(async () => {}),
  isConfigured: () => false,
}));

const ZHIPU_1309 = JSON.stringify({
  error: {
    code: '1309',
    message: 'Your GLM Coding Plan package has expired and is temporarily unavailable. You can resume using it after renewing the subscription',
  },
});

const ENV_KEYS = ['ZHIPU_API_KEY', 'MINIMAX_API_KEY', 'MINIMAX_PROTOCOL'];
const savedEnv: Record<string, string | undefined> = {};

let providers: typeof import('../agent/providers.js');
let providerErrors: typeof import('../agent/providerErrors.js');
let availability: typeof import('../providers/providerAvailability.js');
let fallback: typeof import('../agent/providerFallback.js');

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.ZHIPU_API_KEY = 'test-zhipu';
  process.env.MINIMAX_API_KEY = 'test-minimax';
  process.env.MINIMAX_PROTOCOL = 'openai';
  providers = await import('../agent/providers.js');
  providerErrors = await import('../agent/providerErrors.js');
  availability = await import('../providers/providerAvailability.js');
  fallback = await import('../agent/providerFallback.js');
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

function sse(text: string) {
  const chunk = { choices: [{ index: 0, delta: { content: text }, finish_reason: null }] };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function routedFetch() {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (url: string) => {
    const target = String(url);
    if (target.includes('bigmodel') || target.includes('z.ai') || target.includes('zhipu')) {
      calls.push('zhipu');
      return new Response(ZHIPU_1309, { status: 429 });
    }
    calls.push('minimax');
    return sse('built by minimax');
  });
  return { fetchMock, calls };
}

async function drain(stream: AsyncIterable<any>) {
  const out: string[] = [];
  for await (const chunk of stream) {
    const text = chunk?.choices?.[0]?.delta?.content;
    if (text) out.push(text);
  }
  return out;
}

beforeEach(() => {
  availability._resetProviderAvailabilityForTests();
  opsAlerts.sendOpsAlert.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('detectProviderExhaustion', () => {
  it('treats the Zhipu expired-plan 429 as a dead account', () => {
    expect(providerErrors.detectProviderExhaustion(429, ZHIPU_1309)).toEqual({ reason: 'billing' });
  });

  it('recognises OpenAI, Anthropic and 402 billing failures', () => {
    const openai = JSON.stringify({ error: { type: 'insufficient_quota', message: 'You exceeded your current quota, please check your plan and billing details.' } });
    expect(providerErrors.detectProviderExhaustion(429, openai)).toEqual({ reason: 'quota' });
    const anthropic = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } });
    expect(providerErrors.detectProviderExhaustion(400, anthropic)).toEqual({ reason: 'billing' });
    expect(providerErrors.detectProviderExhaustion(402, 'Payment Required')).toEqual({ reason: 'billing' });
  });

  it('treats a revoked third-party key as a credential failure but not an in-house one', () => {
    expect(providerErrors.detectProviderExhaustion(401, '{"error":"invalid api key"}')).toEqual({ reason: 'credential' });
    expect(providerErrors.detectProviderExhaustion(401, 'bad key', { credentialsCount: false })).toBeNull();
  });

  it('leaves ordinary rate limits and outages retryable', () => {
    expect(providerErrors.detectProviderExhaustion(429, 'Rate limit reached: you have exceeded 60 requests per minute')).toBeNull();
    expect(providerErrors.detectProviderExhaustion(503, 'Service Unavailable')).toBeNull();
  });

  it('redacts the expired-plan body as billing rather than a rate limit', () => {
    expect(providerErrors.classifyProviderError(`zhipu API error 429: ${ZHIPU_1309}`).category).toBe('billing');
  });
});

describe('provider client on a dead account', () => {
  it('does not retry an expired-plan 429', async () => {
    const { fetchMock } = routedFetch();
    vi.stubGlobal('fetch', fetchMock);
    const client = providers.createProviderClient('zhipu');
    await expect(drain(client.streamChat({ model: 'glm-5.2', messages: [{ role: 'user', content: 'hi' }] })))
      .rejects.toMatchObject({ providerUnavailable: { reason: 'billing' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails over once, then starts later turns on the fallback', async () => {
    const { fetchMock, calls } = routedFetch();
    vi.stubGlobal('fetch', fetchMock);
    const onFallback = vi.fn();
    const client = providers.createProviderClientWithFallback('zhipu', { onFallback });
    const params = { model: 'glm-5.2', messages: [{ role: 'user', content: 'build' }] };

    expect(await drain(client.streamChat(params))).toEqual(['built by minimax']);
    expect(calls).toEqual(['zhipu', 'minimax']);
    expect(availability.isProviderUnavailable('zhipu')).toBe(true);

    expect(await drain(client.streamChat(params))).toEqual(['built by minimax']);
    expect(calls).toEqual(['zhipu', 'minimax', 'minimax']);
    expect(onFallback).toHaveBeenLastCalledWith(expect.objectContaining({
      fromModel: 'glm-5.2',
      toModel: 'MiniMax-M3',
      skipped: true,
    }));

    await new Promise((r) => setTimeout(r, 0));
    expect(opsAlerts.sendOpsAlert).toHaveBeenCalledTimes(1);
    expect(opsAlerts.sendOpsAlert).toHaveBeenCalledWith(expect.objectContaining({
      code: 'PROVIDER_UNAVAILABLE_ZHIPU',
    }));
  });
});

describe('provider availability breaker', () => {
  it('closes after the cooldown and pages only once per outage', () => {
    const alert = vi.fn(async () => ({ sent: true }));
    const now = 1_000_000;
    expect(availability.markProviderUnavailable('zhipu', { now, cooldownMs: 60_000, alert })).toBe(true);
    expect(availability.markProviderUnavailable('zhipu', { now: now + 1_000, cooldownMs: 60_000, alert })).toBe(false);
    expect(availability.isProviderUnavailable('zhipu', { now: now + 30_000 })).toBe(true);
    expect(availability.isProviderUnavailable('zhipu', { now: now + 61_001 })).toBe(false);
  });

  it('honours the env cooldown override with a floor', () => {
    expect(availability.providerUnavailableCooldownMs({})).toBe(15 * 60_000);
    expect(availability.providerUnavailableCooldownMs({ PROVIDER_UNAVAILABLE_COOLDOWN_MS: '120000' })).toBe(120_000);
    expect(availability.providerUnavailableCooldownMs({ PROVIDER_UNAVAILABLE_COOLDOWN_MS: '5' })).toBe(10_000);
  });

  it('skips an unavailable fallback when a healthy one remains', async () => {
    const dead = vi.fn(async function* () { yield { choices: [{ delta: { content: 'dead' } }] }; });
    const healthy = vi.fn(async function* () { yield { choices: [{ delta: { content: 'healthy' } }] }; });
    const primary = async function* () {
      throw Object.assign(new Error('primary down'), { statusCode: 503 });
    };
    const out = await drain(fallback.streamChatWithFallback(
      { model: 'm0', messages: [] },
      { streamChat: primary },
      [
        { provider: 'dead', model: 'm1', streamChat: dead },
        { provider: 'ok', model: 'm2', streamChat: healthy },
      ],
      { primaryProvider: 'p0', isProviderUnavailable: (p: string) => p === 'dead' },
    ));
    expect(out).toEqual(['healthy']);
    expect(dead).not.toHaveBeenCalled();
  });
});
