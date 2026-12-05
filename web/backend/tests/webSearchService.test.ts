import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — production service is plain JavaScript
import { searchWeb, WebSearchError } from '../services/webSearchService.js';

describe('searchWeb', () => {
  it('calls Tavily without exposing the API key in the result', async () => {
    const fetchFn = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        api_key: 'secret-key',
        query: 'AIPG',
        max_results: 3,
        search_depth: 'basic',
        include_answer: false,
      });
      return new Response(JSON.stringify({
        results: [
          { title: 'AI Power Grid', url: 'https://example.com/aipg', content: 'A public result.' },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const result = await searchWeb({
      apiKey: 'secret-key',
      query: '  AIPG  ',
      maxResults: 3,
      fetchFn,
    });

    expect(result).toMatchObject({
      query: 'AIPG',
      provider: 'tavily',
      results: [
        { title: 'AI Power Grid', url: 'https://example.com/aipg', snippet: 'A public result.' },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('secret-key');
  });

  it('rejects missing provider configuration', async () => {
    await expect(searchWeb({ query: 'AIPG' })).rejects.toMatchObject({
      code: 'search_unavailable',
      status: 503,
    });
  });

  it('rejects invalid queries before calling the provider', async () => {
    const fetchFn = vi.fn();
    await expect(searchWeb({ apiKey: 'key', query: '   ', fetchFn })).rejects.toMatchObject({
      code: 'invalid_request',
      status: 400,
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('normalizes result limits before calling the provider', async () => {
    const fetchFn = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body.max_results).toBe(10);
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await searchWeb({ apiKey: 'key', query: 'AIPG', maxResults: 10.9, fetchFn });
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it('maps provider failures without leaking the response body', async () => {
    const fetchFn = vi.fn(async () => new Response('sensitive upstream body', { status: 401 }));
    let error: WebSearchError | undefined;
    try {
      await searchWeb({ apiKey: 'key', query: 'AIPG', fetchFn });
    } catch (caught) {
      error = caught as WebSearchError;
    }

    expect(error).toMatchObject({ code: 'search_upstream_error', status: 502 });
    expect(error?.message).not.toContain('sensitive upstream body');
  });

  it('times out stalled provider calls', async () => {
    const fetchFn = vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    }));

    await expect(searchWeb({
      apiKey: 'key',
      query: 'AIPG',
      timeoutMs: 5,
      fetchFn,
    })).rejects.toMatchObject({
      code: 'search_timeout',
      status: 504,
    });
  });
});
