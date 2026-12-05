import { describe, expect, it } from 'vitest';
import { RateLimitedError } from '@/lib/rateLimitBackoff';
import { shouldRetryQuery } from './trpcQueryRetry';

describe('default tRPC query retry', () => {
  it('retries an ordinary server error once', () => {
    expect(shouldRetryQuery(0, new Error('boom'))).toBe(true);
    expect(shouldRetryQuery(1, new Error('boom'))).toBe(false);
  });

  it('never retries a network failure or a 429', () => {
    expect(shouldRetryQuery(0, new Error('Failed to fetch'))).toBe(false);
    expect(shouldRetryQuery(0, new RateLimitedError(5_000))).toBe(false);
  });
});
