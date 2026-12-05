/**
 * The per-model timeoutMs bounds waiting for response headers only. A long,
 * healthy generation must not be cut off by it; body stalls belong to the
 * idle timeout.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../providers/registry.js', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    getProviderEndpoint: (id: string, model?: string) => {
      const endpoint = actual.getProviderEndpoint(id, model);
      return endpoint && {
        ...endpoint,
        streamOptions: { ...endpoint.streamOptions, timeoutMs: 40, idleTimeoutMs: 5_000 },
      };
    },
  };
});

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

/**
 * Headers arrive at once; the rest of the body follows after `delayMs`. The
 * body honours the fetch signal the way undici does.
 */
function slowBodyFetch(first: string, rest: string, delayMs: number) {
  return vi.fn(async (_url: string, init: any) => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(first));
        setTimeout(() => {
          if (init.signal?.aborted) {
            controller.error(init.signal.reason);
            return;
          }
          controller.enqueue(new TextEncoder().encode(rest));
          controller.close();
        }, delayMs);
      },
    });
    return new Response(body, { status: 200 });
  });
}

async function text(stream: AsyncIterable<any>) {
  let out = '';
  for await (const chunk of stream) out += chunk?.choices?.[0]?.delta?.content || '';
  return out;
}

const openaiChunk = (content: string) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`;
const anthropicText = (t: string) => `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })}\n\n`;

describe('provider connect timeout', () => {
  it('OpenAI path keeps reading a body that outlives the connect timeout', async () => {
    const fetchMock = slowBodyFetch(openaiChunk('a'), `${openaiChunk('b')}data: [DONE]\n\n`, 120);
    vi.stubGlobal('fetch', fetchMock);
    const client = providers.createProviderClient('zhipu');
    await expect(text(client.streamChat({ model: 'glm-5.2', messages: [{ role: 'user', content: 'hi' }] })))
      .resolves.toBe('ab');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('Anthropic path keeps reading a body that outlives the connect timeout', async () => {
    const fetchMock = slowBodyFetch(anthropicText('a'), `${anthropicText('b')}data: {"type":"message_stop"}\n\n`, 120);
    vi.stubGlobal('fetch', fetchMock);
    const endpoint = {
      providerId: 'anthropic',
      baseUrl: 'https://api.anthropic.test',
      apiKey: 'k',
      defaultParams: {},
      streamOptions: { timeoutMs: 40, idleTimeoutMs: 5_000, headers: {} },
    };
    await expect(text(anthropic.streamChatAnthropic(endpoint, {
      model: 'claude-test', messages: [{ role: 'user', content: 'hi' }],
    }))).resolves.toBe('ab');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('Anthropic path fails a body that stalls past the idle timeout', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(anthropicText('a')));
      },
    }), { status: 200 })));
    const endpoint = {
      providerId: 'anthropic',
      baseUrl: 'https://api.anthropic.test',
      apiKey: 'k',
      defaultParams: {},
      streamOptions: { timeoutMs: 1_000, idleTimeoutMs: 30, headers: {} },
    };
    await expect(text(anthropic.streamChatAnthropic(endpoint, {
      model: 'claude-test', messages: [{ role: 'user', content: 'hi' }],
    }))).rejects.toThrow(/idle/);
  });

  it('still aborts a request whose headers never arrive', async () => {
    const fetchMock = vi.fn((_url: string, init: any) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    const endpoint = {
      providerId: 'anthropic',
      baseUrl: 'https://api.anthropic.test',
      apiKey: 'k',
      defaultParams: {},
      streamOptions: { timeoutMs: 20, idleTimeoutMs: 5_000, headers: {} },
    };
    const controller = new AbortController();
    const done = text(anthropic.streamChatAnthropic(endpoint, {
      model: 'claude-test', messages: [{ role: 'user', content: 'hi' }], signal: controller.signal,
    }));
    await new Promise((r) => setTimeout(r, 60));
    const firstSignal = fetchMock.mock.calls[0][1].signal;
    expect(firstSignal.aborted).toBe(true);
    expect(firstSignal.reason?.name).toBe('TimeoutError');
    controller.abort();
    await expect(done).rejects.toBeTruthy();
  });
});
