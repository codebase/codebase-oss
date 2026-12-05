// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWaitTimeout } from './useWaitTimeout';

describe('useWaitTimeout', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('flips after the wait exceeds the limit', () => {
    const view = renderHook(({ waiting }) => useWaitTimeout(waiting, 10_000), {
      initialProps: { waiting: true },
    });
    expect(view.result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(9_999); });
    expect(view.result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(view.result.current).toBe(true);
  });

  it('never reports a timeout once the data has arrived', () => {
    const view = renderHook(({ waiting }) => useWaitTimeout(waiting, 10_000), {
      initialProps: { waiting: true },
    });
    view.rerender({ waiting: false });
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(view.result.current).toBe(false);
  });

  it('gives a second wait its own full allowance', () => {
    const view = renderHook(({ waiting }) => useWaitTimeout(waiting, 10_000), {
      initialProps: { waiting: true },
    });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(view.result.current).toBe(true);
    view.rerender({ waiting: false });
    view.rerender({ waiting: true });
    expect(view.result.current).toBe(false);
  });
});
