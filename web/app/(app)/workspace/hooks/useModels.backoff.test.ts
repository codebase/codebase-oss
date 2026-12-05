/**
 * The model list polls until it loads. A 429 must stretch that poll to the
 * server's Retry-After instead of re-asking every 5 s with 5 retries each.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/trpc', () => ({ trpc: {} }));

import { RateLimitedError } from '@/lib/rateLimitBackoff';
import { modelsRefetchInterval, modelsRetry } from './useModels';

const query = (data: unknown, error: unknown = null) => ({ state: { data, error } });

describe('models list backoff', () => {
  it('keeps retrying ordinary failures up to five times', () => {
    expect(modelsRetry(4, new Error('boom'))).toBe(true);
    expect(modelsRetry(5, new Error('boom'))).toBe(false);
  });

  it('does not retry a 429', () => {
    expect(modelsRetry(0, new RateLimitedError(20_000))).toBe(false);
  });

  it('polls every 5 s until data arrives, then stops', () => {
    expect(modelsRefetchInterval(query(undefined))).toBe(5_000);
    expect(modelsRefetchInterval(query({ models: [] }))).toBe(false);
  });

  it('waits out Retry-After after a 429, never less than the normal poll', () => {
    expect(modelsRefetchInterval(query(undefined, new RateLimitedError(20_000)))).toBe(20_000);
    expect(modelsRefetchInterval(query(undefined, new RateLimitedError(1_000)))).toBe(5_000);
  });
});
