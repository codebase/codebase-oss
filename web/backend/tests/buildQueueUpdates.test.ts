import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { buildAdmissionUserMessage, watchQueuedBuildPosition } from '../ws/buildQueueUpdates.js';

afterEach(() => {
  vi.useRealTimers();
});

function status(position: number, queueDepth: number) {
  return {
    position,
    queueDepth,
    buildsAhead: position - 1,
    estimatedWaitSeconds: 120 * position,
    queued: true,
    message: `You're in line — position ${position} of ${queueDepth}, about ${2 * position} min to start.`,
  };
}

describe('watchQueuedBuildPosition', () => {
  it('pushes a progress update each time the position changes, then stops when the job starts', async () => {
    vi.useFakeTimers();
    const session: any = { buildQueued: true, buildProgress: {} };
    const positions = [status(3, 3), status(3, 3), status(2, 3), null];
    const positionFn = vi.fn(async () => positions.shift() ?? null);
    const sendFn = vi.fn();

    watchQueuedBuildPosition({ job: { id: 'job-1' }, session, positionFn, sendFn, intervalMs: 1_000 });
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(1_000);

    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sendFn.mock.calls[0]).toEqual(['progress', expect.objectContaining({
      queueKind: 'build-queue', data: 'Build queued', position: 3,
    })]);
    expect(sendFn.mock.calls[1][1]).toMatchObject({ position: 2, message: expect.stringMatching(/position 2 of 3/) });
    expect(session.buildProgress.queuePosition).toBe(2);
    expect(positionFn).toHaveBeenCalledTimes(4); // stopped after the null
  });

  it('stops without sending once the session is no longer queued', async () => {
    vi.useFakeTimers();
    const session: any = { buildQueued: false };
    const positionFn = vi.fn(async () => status(1, 1));
    const sendFn = vi.fn();
    watchQueuedBuildPosition({ job: { id: 'job-1' }, session, positionFn, sendFn, intervalMs: 1_000 });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(positionFn).not.toHaveBeenCalled();
    expect(sendFn).not.toHaveBeenCalled();
  });

  it('is a no-op without a job (duplicate re-fire suppressed)', () => {
    expect(watchQueuedBuildPosition({ job: null, session: {} })).toBeTypeOf('function');
  });
});

describe('buildAdmissionUserMessage', () => {
  it('turns a full queue into a friendly at-capacity message', () => {
    expect(buildAdmissionUserMessage({ code: 'queue_saturated', retryAfterSeconds: 240 }))
      .toBe("We're at capacity right now. Your project is saved — try again in about 4 minutes.");
    expect(buildAdmissionUserMessage({ code: 'queue_saturated' })).toMatch(/try again in a few minutes/);
  });

  it('explains per-user limits and deploy drains, and leaves other errors alone', () => {
    expect(buildAdmissionUserMessage({ code: 'user_active_limit' })).toMatch(/already have a build running/);
    expect(buildAdmissionUserMessage({ code: 'builds_draining' })).toMatch(/rolling out an update/);
    expect(buildAdmissionUserMessage(new Error('boom'))).toBeNull();
  });
});
