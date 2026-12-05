import { rateLimitBackoffMs } from '@/lib/rateLimitBackoff';

export const isNetworkError = (error: unknown) =>
  error instanceof Error && error.message === 'Failed to fetch';

/**
 * Default retry for tRPC queries: one retry for a server error, none for a
 * network failure (the backend is down) or a 429 (retrying only deepens the
 * hole; the next refetch comes on its own schedule).
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (isNetworkError(error) || rateLimitBackoffMs(error) !== null) return false;
  return failureCount < 1;
}
