/**
 * How long to back off after the backend answers 429.
 *
 * The backend's limiter sends Retry-After (seconds) with every 429. Pollers
 * and retry policies use this so a rate-limited tab waits instead of asking
 * again on its normal cadence.
 */
export const DEFAULT_RATE_LIMIT_BACKOFF_MS = 30_000;

export class RateLimitedError extends Error {
  readonly status = 429;

  constructor(readonly retryAfterMs: number) {
    super('Too many requests');
    this.name = 'RateLimitedError';
  }
}

function retryAfterMs(value: string | null | undefined): number {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_RATE_LIMIT_BACKOFF_MS;
}

/** A RateLimitedError for a 429 fetch Response, otherwise null. */
export function rateLimitedErrorFrom(res: Response): RateLimitedError | null {
  return res.status === 429 ? new RateLimitedError(retryAfterMs(res.headers.get('retry-after'))) : null;
}

/**
 * Milliseconds to wait when `error` is a 429 (from a RateLimitedError or a
 * tRPC client error carrying the HTTP response), otherwise null.
 */
export function rateLimitBackoffMs(error: unknown): number | null {
  if (error instanceof RateLimitedError) return error.retryAfterMs;
  const response = (error as { meta?: { response?: { status?: number; headers?: Headers } } } | null)
    ?.meta?.response;
  if (response?.status !== 429) return null;
  return retryAfterMs(response.headers?.get?.('retry-after'));
}
