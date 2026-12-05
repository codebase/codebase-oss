import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetch } from '../lib/fetchWithRetry.js';

const originalFetch = globalThis.fetch;

describe('fetchWithRetry', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns the first successful response', async () => {
    const response = new Response('ok', { status: 200 });
    const fetchMock = vi.fn().mockResolvedValue(response);
    globalThis.fetch = fetchMock;

    await expect(fetch('https://example.test')).resolves.toBe(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries transient HTTP responses', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock;

    const response = await fetch(
      'https://example.test',
      {},
      { attempts: 2, retryDelayMs: 1 },
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('aborts requests after the configured timeout', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn((_input, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal.reason);
        });
      });
    }) as typeof globalThis.fetch;

    const request = fetch(
      'https://example.test',
      {},
      { attempts: 1, timeoutMs: 10 },
    );
    const rejection = expect(request).rejects.toThrow(
      'fetch timed out after 10ms',
    );

    await vi.advanceTimersByTimeAsync(10);
    await rejection;
  });
});
