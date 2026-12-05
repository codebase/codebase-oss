import { describe, it, expect, vi } from 'vitest';
import { poll } from './poller';
import { ApiError } from './client';

describe('poll', () => {
  it('runs immediately and again after the base interval', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const handle = poll(async () => { calls++; }, 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(120);
    expect(calls).toBe(2);
    handle.stop();
    vi.useRealTimers();
  });
  it('backs off on 429', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const handle = poll(async () => { calls++; throw new ApiError(429, 'rl'); }, 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    // Next tick should wait 300 ms (3× backoff), not 100.
    await vi.advanceTimersByTimeAsync(150);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toBe(2);
    handle.stop();
    vi.useRealTimers();
  });
});
