/**
 * A user Stop aborts the signal with a { code, message } reason, not a
 * DOMException, so the provider must check the signal itself before retrying.
 * Retry backoff must also not pile listeners onto a build's long-lived signal.
 */
import { getEventListeners } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { streamChatAnthropic } from '../agent/anthropicProvider.js';

afterEach(() => vi.unstubAllGlobals());

const endpoint = {
  providerId: 'anthropic',
  baseUrl: 'https://api.anthropic.test',
  apiKey: 'k',
  defaultParams: {},
  streamOptions: { timeoutMs: 1_000, idleTimeoutMs: 1_000, headers: {} },
};

async function drain(stream: AsyncIterable<unknown>) {
  for await (const _ of stream) { /* drain */ }
}

describe('Anthropic provider retries', () => {
  it('does not retry after the user stops the build', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      controller.abort({ code: 'user-cancelled', message: 'Build stopped by user.' });
      throw init.signal.reason;
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(drain(streamChatAnthropic(endpoint, {
      model: 'claude-test', messages: [{ role: 'user', content: 'hi' }], signal: controller.signal,
    }))).rejects.toMatchObject({ code: 'user-cancelled' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('removes its backoff abort listener once the wait is over', async () => {
    const controller = new AbortController();
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response('busy', { status: 503 });
      return new Response('data: {"type":"message_stop"}\n\n', { status: 200 });
    }));
    await drain(streamChatAnthropic(endpoint, {
      model: 'claude-test', messages: [{ role: 'user', content: 'hi' }], signal: controller.signal,
    }));
    expect(calls).toBe(2);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
  });
});

describe('OpenAI-compatible provider retries', () => {
  it('removes its backoff abort listener once the wait is over', async () => {
    const saved = process.env.ZHIPU_API_KEY;
    process.env.ZHIPU_API_KEY = 'test-zhipu';
    try {
      const { createProviderClient } = await import('../agent/providers.js');
      const controller = new AbortController();
      let calls = 0;
      vi.stubGlobal('fetch', vi.fn(async () => {
        calls += 1;
        if (calls === 1) return new Response('busy', { status: 503 });
        return new Response('data: [DONE]\n\n', { status: 200 });
      }));
      await drain(createProviderClient('zhipu').streamChat({
        model: 'glm-5.2', messages: [{ role: 'user', content: 'hi' }], signal: controller.signal,
      }));
      expect(calls).toBe(2);
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    } finally {
      if (saved === undefined) delete process.env.ZHIPU_API_KEY;
      else process.env.ZHIPU_API_KEY = saved;
    }
  });
});
