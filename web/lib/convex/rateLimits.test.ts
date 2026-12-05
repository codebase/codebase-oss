/**
 * Q-50 unit tests for the token-bucket helper. Pure math, no ctx.
 */
import { describe, it, expect } from 'vitest';
import { refill } from '@/convex/rateLimits';

describe('rateLimits.refill (Q-50)', () => {
  it('returns current tokens when no time has elapsed', () => {
    expect(refill(3, 5, 5, 1000, 1000, 1000)).toBe(3);
  });

  it('linearly refills over the window', () => {
    // 500ms of a 1000ms window = half the refill.
    expect(refill(0, 5, 5, 1000, 0, 500)).toBeCloseTo(2.5);
  });

  it('caps refill at capacity', () => {
    // After 10x the window, should not exceed capacity.
    expect(refill(4, 5, 5, 1000, 0, 10_000)).toBe(5);
  });

  it('never decreases tokens (clock skew safety)', () => {
    // lastUpdated > now should clamp elapsed to 0.
    expect(refill(2, 5, 5, 1000, 5000, 4000)).toBe(2);
  });

  it('is inert when refill settings are disabled', () => {
    expect(refill(1, 5, 0, 1000, 0, 5000)).toBe(1);
    expect(refill(1, 5, 5, 0, 0, 5000)).toBe(1);
  });
});
