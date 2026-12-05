/**
 * Provider retry loops may only re-send a request whose response has not
 * reached the consumer yet. A stream that dies after yielding output must
 * surface the error so the fallback wrapper resets the turn.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const savedKey = process.env.ZHIPU_API_KEY;
let providers: typeof import('../agent/providers.js');
let anthropic: typeof import('../agent/anthropicProvider.js');

beforeAll(async () => {
  process.env.ZHIPU_API_KEY = 'test-zhipu';
  providers = await import('../agent/providers.js');
  anthropic = await import('../agent/anthropicProvider.js');
});

afterAll(() => {
  if (savedKey === undefined) delete process.env.ZHIPU_API_KEY;
  else process.env.ZHIPU_API_KEY = savedKey;
});

afterEach(() => vi.unstubAllGlobals());

/** A 200 response whose body delivers `first`, then errors mid-stream. */
function dyingResponse(first: string) {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(first));
      setTimeout(() => controller.error(new TypeError('terminated')), 5);
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

async function drain(stream: AsyncIterable<any>) {
  const text: string[] = [];
  let error: any = null;
  try {
    for await (const chunk of stream) {
      const t = chunk?.choices?.[0]?.delta?.content;
      if (t) text.push(t);
    }
  } catch (err) {
    error = err;
  }
  return { text, error };
}

const openaiChunk = (content: string) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`;
const anthropicText = (text: string) => `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })}\n\n`;

const anthropicEndpoint = {
  providerId: 'anthropic',
  providerName: 'Anthropic',
  baseUrl: 'https://api.anthropic.test',
  apiKey: 'k',
  defaultParams: {},
  streamOptions: { timeoutMs: 60_000, idleTimeoutMs: 60_000, headers: {} },
};

describe('mid-stream provider failure', () => {
  it('OpenAI path rethrows instead of re-sending after output was yielded', async () => {
    const fetchMock = vi.fn(async () => dyingResponse(openaiChunk('Hello ')));
    vi.stubGlobal('fetch', fetchMock);
    const client = providers.createProviderClient('zhipu');
    const { text, error } = await drain(client.streamChat({ model: 'glm-5.2', messages: [{ role: 'user', content: 'hi' }] }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(text).toEqual(['Hello ']);
    expect(error?.message).toContain('terminated');
  });

  it('Anthropic path rethrows instead of re-sending after output was yielded', async () => {
    const fetchMock = vi.fn(async () => dyingResponse(anthropicText('Hello ')));
    vi.stubGlobal('fetch', fetchMock);
    const { text, error } = await drain(anthropic.streamChatAnthropic(anthropicEndpoint, {
      model: 'claude-test', messages: [{ role: 'user', content: 'hi' }],
    }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(text).toEqual(['Hello ']);
    expect(error?.message).toContain('terminated');
  });

  it('still retries a stream that failed before yielding anything', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return dyingResponse('');
      return new Response(anthropicText('ok') + 'data: {"type":"message_stop"}\n\n', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { text, error } = await drain(anthropic.streamChatAnthropic(anthropicEndpoint, {
      model: 'claude-test', messages: [{ role: 'user', content: 'hi' }],
    }));
    expect(error).toBeNull();
    expect(text).toEqual(['ok']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
