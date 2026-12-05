const DEFAULT_MAX_RESULTS = 5;
const MAX_RESULTS = 10;
const DEFAULT_TIMEOUT_MS = 15_000;

export class WebSearchError extends Error {
  constructor(message, { code = 'search_failed', status = 502 } = {}) {
    super(message);
    this.name = 'WebSearchError';
    this.code = code;
    this.status = status;
  }
}

export async function searchWeb({
  apiKey,
  query,
  maxResults = DEFAULT_MAX_RESULTS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchFn = fetch,
  signal,
}) {
  if (!apiKey) {
    throw new WebSearchError('Web search is not configured.', {
      code: 'search_unavailable',
      status: 503,
    });
  }

  const trimmedQuery = typeof query === 'string' ? query.trim() : '';
  if (!trimmedQuery || trimmedQuery.length > 500) {
    throw new WebSearchError('query must be between 1 and 500 characters.', {
      code: 'invalid_request',
      status: 400,
    });
  }

  const parsedMaxResults = Number(maxResults);
  const count = Number.isFinite(parsedMaxResults)
    ? Math.min(Math.max(Math.trunc(parsedMaxResults), 1), MAX_RESULTS)
    : DEFAULT_MAX_RESULTS;
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const startedAt = Date.now();

  try {
    const response = await fetchFn('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query: trimmedQuery,
        max_results: count,
        search_depth: 'basic',
        include_answer: false,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new WebSearchError(`Search provider returned ${response.status}.`, {
        code: 'search_upstream_error',
        status: 502,
      });
    }

    const data = await response.json();
    const results = Array.isArray(data?.results)
      ? data.results.slice(0, count).flatMap((result) => {
          if (!result || typeof result.title !== 'string' || typeof result.url !== 'string') return [];
          return [{
            title: result.title,
            url: result.url,
            snippet: typeof result.content === 'string' ? result.content : '',
          }];
        })
      : [];

    return {
      query: trimmedQuery,
      provider: 'tavily',
      results,
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    if (error instanceof WebSearchError) throw error;
    if (controller.signal.aborted && !signal?.aborted) {
      throw new WebSearchError(`Web search timed out after ${Math.round(timeoutMs / 1000)}s.`, {
        code: 'search_timeout',
        status: 504,
      });
    }
    if (signal?.aborted) throw error;
    throw new WebSearchError('Web search provider request failed.', {
      code: 'search_upstream_error',
      status: 502,
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
