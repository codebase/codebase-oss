/**
 * One hard clock for a build turn. The wall-clock deadline and the idle rule
 * end the stream through the same path, and both salvage what the model
 * already wrote. Before this a model that stalled at minute six lost its work
 * (idle-timeout was not salvageable) while one that babbled until minute
 * fifteen was rescued.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BUILD_IDLE_MS,
  SALVAGEABLE_ABORT_CODES,
  createBuildDeadline,
  shouldSalvageAbortedBuild,
} from '../agent/buildDeadline.js';
import { ABORT_CAUSE_CODES } from '../agent/nativeStream/abortCause.js';

const MIN = 60_000;

afterEach(() => {
  vi.useRealTimers();
});

describe('salvage policy', () => {
  it('salvages the files written before the wall-clock deadline or an idle stall', () => {
    for (const code of ['build-deadline', 'idle-timeout']) {
      expect(shouldSalvageAbortedBuild({
        abortCause: { code },
        changedFiles: ['src/App.tsx'],
      })).toBe(true);
    }
  });

  it('never salvages an empty build, a user Stop, or a spend cap', () => {
    expect(shouldSalvageAbortedBuild({
      abortCause: { code: 'build-deadline' },
      changedFiles: [],
    })).toBe(false);
    for (const code of ['user-cancelled', 'budget-exceeded', 'key-budget-exhausted', 'aborted']) {
      expect(shouldSalvageAbortedBuild({
        abortCause: { code },
        changedFiles: ['src/App.tsx'],
      })).toBe(false);
    }
  });

  it('names its codes from the shared abort-cause vocabulary', () => {
    const known = new Set(Object.values(ABORT_CAUSE_CODES));
    for (const code of SALVAGEABLE_ABORT_CODES) expect(known.has(code)).toBe(true);
  });
});

describe('createBuildDeadline', () => {
  function session(controller = new AbortController()) {
    return { sessionId: 's', model: 'm', projectId: 'p', abortController: controller } as any;
  }

  it('defaults to a twenty minute wall clock and a five minute idle rule', () => {
    expect(BUILD_IDLE_MS).toBe(5 * MIN);
    vi.useFakeTimers();
    const s = session();
    const deadline = createBuildDeadline({ session: s }).start();
    vi.advanceTimersByTime(20 * MIN - 1);
    expect(s.abortController.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(s.abortController.signal.aborted).toBe(true);
    expect(s.abortCause).toMatchObject({ code: 'build-deadline' });
    deadline.stop();
  });

  it('aborts whichever controller owns the session when the wall clock fires', () => {
    vi.useFakeTimers();
    const s = session();
    const onFire = vi.fn();
    const deadline = createBuildDeadline({ session: s, deadlineMs: MIN, onFire }).start();
    // QA/repair or the salvage pass swaps in a fresh controller.
    const qaController = new AbortController();
    s.abortController = qaController;
    vi.advanceTimersByTime(MIN);
    expect(qaController.signal.aborted).toBe(true);
    expect(qaController.signal.reason).toMatchObject({ code: 'build-deadline' });
    expect(s.abortCause.code).toBe('build-deadline');
    expect(s.abortCause.message).toMatch(/1 minute limit/);
    expect(onFire).toHaveBeenCalledOnce();
    deadline.stop();
  });

  it('ends an idle stream through the same abort path as the wall clock', () => {
    vi.useFakeTimers();
    const s = session();
    const onFire = vi.fn();
    const deadline = createBuildDeadline({ session: s, deadlineMs: 60 * MIN, idleMs: 2 * MIN, onFire }).start();
    const release = deadline.watchIdle();
    vi.advanceTimersByTime(90_000);
    deadline.touch();
    vi.advanceTimersByTime(90_000);
    expect(s.abortController.signal.aborted).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(s.abortController.signal.aborted).toBe(true);
    expect(s.abortController.signal.reason).toMatchObject({ code: 'idle-timeout' });
    expect(s.abortCause).toMatchObject({ code: 'idle-timeout', message: expect.stringMatching(/2 minutes/) });
    expect(onFire).toHaveBeenCalledWith(expect.objectContaining({ code: 'idle-timeout' }));
    release();
    deadline.stop();
  });

  it('stops watching for idleness once the model stream phase is released', () => {
    vi.useFakeTimers();
    const s = session();
    const deadline = createBuildDeadline({ session: s, deadlineMs: 60 * MIN, idleMs: MIN }).start();
    const release = deadline.watchIdle();
    release();
    // The salvage pass swaps in a controller that must not be idle-aborted.
    s.abortController = new AbortController();
    vi.advanceTimersByTime(10 * MIN);
    expect(s.abortController.signal.aborted).toBe(false);
    deadline.stop();
  });

  it('leaves an already stopped build alone', () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    controller.abort({ code: 'user-cancelled', message: 'stop' });
    const s = { ...session(controller), abortCause: { code: 'user-cancelled' } };
    const deadline = createBuildDeadline({ session: s, deadlineMs: 10, idleMs: 10 }).start();
    deadline.watchIdle();
    vi.advanceTimersByTime(60_000);
    expect(s.abortCause.code).toBe('user-cancelled');
    deadline.stop();
  });

  it('is inert after stop()', () => {
    vi.useFakeTimers();
    const s = session();
    const deadline = createBuildDeadline({ session: s, deadlineMs: 1_000, idleMs: 1_000 }).start();
    deadline.watchIdle();
    deadline.stop();
    vi.advanceTimersByTime(5 * MIN);
    expect(s.abortController.signal.aborted).toBe(false);
  });
});
