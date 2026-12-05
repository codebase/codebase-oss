/**
 * A queued build whose preparation throws never reaches the build turn's
 * finally block, so the admission side has to settle it: idle runtime, a
 * terminal event for the client, and the credit reservation released.
 */
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  releaseBuildReservation: vi.fn().mockResolvedValue(undefined),
  persistSession: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../services/creditService.js', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  releaseBuildReservation: mocks.releaseBuildReservation,
}));
vi.mock('../agent/sessionManager.js', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  persistSession: mocks.persistSession,
}));

import { abandonQueuedPreparation } from '../agent/nativeStream/accessGates.js';
import { createCollectingBuildEventSink } from '../agent/buildEventSink.js';

describe('abandonQueuedPreparation', () => {
  it('settles pre-model cancellation as stopped, releases its reservation and preserves the preview', async () => {
    const session: any = { sessionId: 'cancelled-prepare', userId: 'u', projectId: 'p', state: 'running',
      buildQueued: true, buildCompleted: true, _buildReserved: true, _queuedAccess: {} };
    const sink = createCollectingBuildEventSink();
    await abandonQueuedPreparation({ session, eventSink: sink, abortCause: { code: 'user-cancelled' },
      error: new Error('stopped'), log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } });
    expect(session).toMatchObject({ state: 'idle', buildQueued: false, buildCompleted: true,
      lastBuildOutcome: { status: 'cancelled', reason: 'user-cancelled' } });
    expect(mocks.releaseBuildReservation).toHaveBeenCalledWith('u', 'cancelled-prepare');
    expect(sink.events).toEqual([expect.objectContaining({ type: 'stopped', preservePreview: true })]);
  });

  it('returns the session to idle, ends the build for the client and frees the reservation', async () => {
    const session: any = {
      sessionId: 's1',
      userId: 'user_1',
      projectId: 'p1',
      state: 'running',
      buildQueued: true,
      _queuedAccess: { halted: false, creditSystemActive: true },
      _queuedBaseline: { currentBuildId: 'b1' },
      _buildReserved: true,
    };
    const sink = createCollectingBuildEventSink();

    await abandonQueuedPreparation({
      session,
      eventSink: sink,
      error: new Error('scaffold copy failed'),
      log: { warn: vi.fn(), error: vi.fn() },
    });

    expect(session.state).toBe('idle');
    expect(session.buildQueued).toBe(false);
    expect(session._queuedAccess).toBeUndefined();
    expect(session._queuedBaseline).toBeUndefined();
    expect(session._buildReserved).toBe(false);
    expect(mocks.releaseBuildReservation).toHaveBeenCalledWith('user_1', 's1');
    expect(mocks.persistSession).toHaveBeenCalledWith('s1');
    expect(sink.events.map((e: any) => e.type)).toEqual(['error', 'done']);
    expect(session.lastBuildOutcome).toMatchObject({ status: 'failed' });
  });

  it('does not release a reservation it never took', async () => {
    mocks.releaseBuildReservation.mockClear();
    const session: any = { sessionId: 's2', userId: 'user_2', state: 'running' };
    await abandonQueuedPreparation({
      session,
      eventSink: createCollectingBuildEventSink(),
      error: new Error('boom'),
      log: { warn: vi.fn(), error: vi.fn() },
    });
    expect(mocks.releaseBuildReservation).not.toHaveBeenCalled();
    expect(session.state).toBe('idle');
  });
});
