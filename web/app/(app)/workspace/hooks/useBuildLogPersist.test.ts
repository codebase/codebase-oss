// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const persistSessionBuildLog = vi.fn();

vi.mock('@/lib/projectMeta', () => ({
  persistSessionBuildLog: (...args: unknown[]) => persistSessionBuildLog(...args),
}));

import { RateLimitedError } from '@/lib/rateLimitBackoff';
import { useBuildLogPersist } from './useBuildLogPersist';

describe('useBuildLogPersist', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    persistSessionBuildLog.mockReset();
    persistSessionBuildLog.mockResolvedValue(undefined);
  });

  it('does not call the authenticated persistence route for anonymous workspaces', async () => {
    renderHook(() => useBuildLogPersist(
      'session-1',
      'anon_browser-1',
      [{ id: 'log-1', type: 'info', message: 'Building', timestamp: Date.now() }] as never[],
      [],
    ));

    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(persistSessionBuildLog).not.toHaveBeenCalled();
  });

  it('persists changed build logs for authenticated users', async () => {
    renderHook(() => useBuildLogPersist(
      'session-1',
      'user-1',
      [{ id: 'log-1', type: 'info', message: 'Building', timestamp: Date.now() }] as never[],
      [],
    ));

    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(persistSessionBuildLog).toHaveBeenCalledOnce();
  });

  it('waits out Retry-After after a 429, then writes the latest log once', async () => {
    persistSessionBuildLog.mockRejectedValueOnce(new RateLimitedError(20_000));
    const entry = (id: string) => ({ id, type: 'info', message: id, timestamp: 0 });
    const { rerender } = renderHook(
      ({ log }) => useBuildLogPersist('session-1', 'user-1', log as never[], []),
      { initialProps: { log: [entry('a')] } },
    );

    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(persistSessionBuildLog).toHaveBeenCalledTimes(1);

    // New entries keep arriving during the backoff: no writes until it ends.
    for (const [i, id] of ['b', 'c', 'd'].entries()) {
      rerender({ log: [entry('a'), ...['b', 'c', 'd'].slice(0, i + 1).map(entry)] });
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    }
    expect(persistSessionBuildLog).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(persistSessionBuildLog).toHaveBeenCalledTimes(2);
    expect(persistSessionBuildLog.mock.calls[1]![1].buildLogEntries).toHaveLength(4);
  });

  it('resends a rate-limited write even when nothing new arrives', async () => {
    persistSessionBuildLog.mockRejectedValueOnce(new RateLimitedError(5_000));
    renderHook(() => useBuildLogPersist(
      'session-1',
      'user-1',
      [{ id: 'log-1', type: 'info', message: 'Building', timestamp: 0 }] as never[],
      [],
    ));

    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(persistSessionBuildLog).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(persistSessionBuildLog).toHaveBeenCalledTimes(2);
  });
});
