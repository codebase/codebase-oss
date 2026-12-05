import { describe, expect, it } from 'vitest';
import { wsReconnectPlan } from './wsClosePolicy';

describe('wsReconnectPlan', () => {
  it('stops for a refused anonymous identity (4403)', () => {
    expect(wsReconnectPlan(4403, 1)).toEqual({ action: 'stop', reason: 'identity-refused' });
  });

  it('backs off from 5s doubling to a 60s cap when there are too many connections (4429)', () => {
    const delays = [1, 2, 3, 4, 5, 6].map((n) => wsReconnectPlan(4429, n));
    expect(delays.map((p) => p.action === 'retry' && p.delayMs)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);
    expect(delays.every((p) => p.action === 'retry' && p.rateLimited)).toBe(true);
  });

  it('keeps the ordinary 2s-to-30s schedule for every other close', () => {
    expect(wsReconnectPlan(1006, 1)).toEqual({ action: 'retry', delayMs: 2_000, rateLimited: false });
    expect(wsReconnectPlan(1006, 10)).toEqual({ action: 'retry', delayMs: 30_000, rateLimited: false });
  });
});
