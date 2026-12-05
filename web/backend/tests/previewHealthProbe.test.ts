/**
 * Preview Health Probe — pure helper tests.
 *
 * Exercises probePreviewHealthy() with an injected fake fetch, clock,
 * and sleep so the loop runs synchronously in tests. Covers: 2xx pass,
 * 4xx pass (alive but routed away), 5xx never returns healthy, network
 * refusal eventually times out, deadline respected.
 */
import { describe, it, expect, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { probePreviewHealthy } from '../agent/previewHealthProbe.js';

function fakeClock(start = 0) {
  let nowMs = start;
  return {
    now: () => nowMs,
    sleep: (ms: number) => { nowMs += ms; return Promise.resolve(); },
    advance: (ms: number) => { nowMs += ms; },
  };
}

function fakeFetchSequence(responses: Array<Response | Error | { status: number }>) {
  let i = 0;
  return vi.fn(async () => {
    const next = responses[Math.min(i, responses.length - 1)];
    i += 1;
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return new Response('', { status: (next as { status: number }).status });
  });
}

describe('probePreviewHealthy', () => {
  it('returns healthy on first 200', async () => {
    const clock = fakeClock();
    const fetchFn = fakeFetchSequence([{ status: 200 }]);
    const r = await probePreviewHealthy({
      url: 'http://x/',
      fetchFn,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(r.healthy).toBe(true);
    expect(r.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('treats 4xx as alive (orthogonal to liveness)', async () => {
    const clock = fakeClock();
    const fetchFn = fakeFetchSequence([{ status: 401 }]);
    const r = await probePreviewHealthy({
      url: 'http://x/',
      fetchFn,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(r.healthy).toBe(true);
    expect(r.status).toBe(401);
  });

  it('keeps probing on 5xx until deadline', async () => {
    const clock = fakeClock();
    const fetchFn = fakeFetchSequence([{ status: 500 }, { status: 502 }, { status: 503 }]);
    const r = await probePreviewHealthy({
      url: 'http://x/',
      timeoutMs: 3_000,
      intervalMs: 1_000,
      fetchFn,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(r.healthy).toBe(false);
    expect(r.lastStatus).toBe(503);
    expect((r as { attempts: number }).attempts).toBeGreaterThanOrEqual(2);
  });

  it('recovers when an early 5xx is followed by a 200', async () => {
    const clock = fakeClock();
    const fetchFn = fakeFetchSequence([{ status: 502 }, { status: 200 }]);
    const r = await probePreviewHealthy({
      url: 'http://x/',
      timeoutMs: 5_000,
      intervalMs: 500,
      fetchFn,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(r.healthy).toBe(true);
    expect(r.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('reports the last network error when fetch keeps throwing', async () => {
    const clock = fakeClock();
    const fetchFn = fakeFetchSequence([new Error('ECONNREFUSED')]);
    const r = await probePreviewHealthy({
      url: 'http://x/',
      timeoutMs: 2_500,
      intervalMs: 1_000,
      fetchFn,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(r.healthy).toBe(false);
    expect(r.reason).toBe('ECONNREFUSED');
  });

  it('respects the deadline (no infinite loop)', async () => {
    const clock = fakeClock();
    const fetchFn = fakeFetchSequence([{ status: 500 }]);
    const r = await probePreviewHealthy({
      url: 'http://x/',
      timeoutMs: 1_500,
      intervalMs: 500,
      fetchFn,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(r.healthy).toBe(false);
    // ceil(1500/500) = 3 iterations max before deadline
    expect((r as { attempts: number }).attempts).toBeLessThanOrEqual(3);
  });
});
