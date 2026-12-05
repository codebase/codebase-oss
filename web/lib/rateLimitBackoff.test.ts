import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RATE_LIMIT_BACKOFF_MS,
  RateLimitedError,
  rateLimitBackoffMs,
  rateLimitedErrorFrom,
} from './rateLimitBackoff';

function trpcError(status: number, retryAfter?: string) {
  const headers = new Headers(retryAfter ? { 'retry-after': retryAfter } : {});
  return Object.assign(new Error('Unable to transform response from server'), {
    meta: { response: { status, headers }, responseJSON: { error: 'rate_limited' } },
  });
}

describe('rateLimitBackoffMs', () => {
  it('reads Retry-After off a tRPC client error for a 429', () => {
    expect(rateLimitBackoffMs(trpcError(429, '7'))).toBe(7_000);
  });

  it('falls back to a default wait when the 429 carries no usable Retry-After', () => {
    expect(rateLimitBackoffMs(trpcError(429))).toBe(DEFAULT_RATE_LIMIT_BACKOFF_MS);
    expect(rateLimitBackoffMs(trpcError(429, 'soon'))).toBe(DEFAULT_RATE_LIMIT_BACKOFF_MS);
  });

  it('is null for anything that is not a 429', () => {
    expect(rateLimitBackoffMs(trpcError(500, '7'))).toBeNull();
    expect(rateLimitBackoffMs(new Error('Failed to fetch'))).toBeNull();
    expect(rateLimitBackoffMs(null)).toBeNull();
  });

  it('carries the wait on errors built from a fetch Response', () => {
    const error = rateLimitedErrorFrom(new Response('{}', { status: 429, headers: { 'retry-after': '3' } }));
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(rateLimitBackoffMs(error)).toBe(3_000);
    expect(rateLimitedErrorFrom(new Response('{}', { status: 403 }))).toBeNull();
  });
});
