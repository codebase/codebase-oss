/**
 * Per-turn request-body overrides on the OpenAI-protocol path. The one user
 * is thinkingPolicy.js, which flips d4f's chat_template_kwargs.enable_thinking
 * after the first write; the merge must keep the endpoint's other kwargs.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const savedKey = process.env.CODEBASE_API_KEY;
let providers: typeof import('../agent/providers.js');

beforeAll(async () => {
  process.env.CODEBASE_API_KEY = 'test-codebase';
  providers = await import('../agent/providers.js');
});
afterAll(() => {
  if (savedKey === undefined) delete process.env.CODEBASE_API_KEY;
  else process.env.CODEBASE_API_KEY = savedKey;
});
afterEach(() => vi.unstubAllGlobals());

function okStream() {
  return new Response('data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

async function capturedBody(params: Record<string, unknown>) {
  const fetchMock = vi.fn(async () => okStream());
  vi.stubGlobal('fetch', fetchMock);
  const client = providers.createProviderClient('codebase');
  for await (const _ of client.streamChat({ model: 'd4f', messages: [{ role: 'user', content: 'hi' }], ...params })) { /* drain */ }
  expect(fetchMock).toHaveBeenCalledTimes(1);
  return JSON.parse((fetchMock.mock.calls[0] as any)[1].body);
}

describe('applyParamOverrides', () => {
  it('merges chat_template_kwargs and replaces anything else', () => {
    const body = { max_tokens: 1, chat_template_kwargs: { enable_thinking: true, preserve_thinking: true } };
    providers.applyParamOverrides(body, { chat_template_kwargs: { enable_thinking: false }, reasoning_effort: 'low' });
    expect(body).toEqual({
      max_tokens: 1,
      chat_template_kwargs: { enable_thinking: false, preserve_thinking: true },
      reasoning_effort: 'low',
    });
    expect(providers.applyParamOverrides({ a: 1 }, null)).toEqual({ a: 1 });
  });
});

describe('streamChat paramOverrides', () => {
  it('sends the endpoint defaults when no overrides are given', async () => {
    const body = await capturedBody({});
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: true });
    expect(body.max_tokens).toBe(32768);
  });

  it('applies the turn overrides over the endpoint defaults', async () => {
    const body = await capturedBody({ paramOverrides: { chat_template_kwargs: { enable_thinking: false } } });
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(body.max_tokens).toBe(32768);
    expect(body.stream).toBe(true);
  });
});
