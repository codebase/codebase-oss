import { describe, expect, it } from 'vitest';
import {
  beginPendingPipeline,
  cancelPendingPipeline,
  finishPendingPipeline,
  isPipelineCancelled,
  resumePendingPipeline,
} from '../ws/pipelineCancellation.js';

describe('pending build pipeline cancellation', () => {
  it('cancels unfinished question and plan state', () => {
    const session: any = {
      state: 'waiting_answer',
      currentPlan: '# Draft plan',
      qaHistory: [{ answer: 'React' }],
      questionHistory: [{ questionNumber: 1 }],
      questionCount: 1,
      lastQuestion: { id: 'q1' },
    };

    expect(cancelPendingPipeline(session, 42)).toBe(true);
    expect(isPipelineCancelled(session)).toBe(true);
    expect(session).toMatchObject({
      pipelineCancelledAt: 42,
      state: 'idle',
      currentPlan: null,
      qaHistory: [],
      questionHistory: [],
      questionCount: 0,
      lastQuestion: null,
      lastBuildOutcome: {
        status: 'cancelled',
        filesCreated: [],
        fileCount: 0,
        finishedAt: 42,
      },
    });
  });

  it('does not repaint a completed build as cancelled', () => {
    const session: any = {
      state: 'idle',
      buildCompleted: true,
      lastBuildOutcome: { status: 'success' },
    };

    expect(cancelPendingPipeline(session, 42)).toBe(false);
    expect(isPipelineCancelled(session)).toBe(false);
  });

  it('cancels a pending follow-up even while the previous build is completed', () => {
    const session: any = {
      buildCompleted: true,
      lastBuildOutcome: { status: 'success' },
      state: 'idle',
    };

    beginPendingPipeline(session, 20);
    expect(cancelPendingPipeline(session, 42)).toBe(true);
    expect(session.pipelineCancelledAt).toBe(42);
    expect(session.pendingPipelineAt).toBe(20);
    expect(session.lastBuildOutcome).toMatchObject({ status: 'cancelled' });
    expect(session.buildCompleted).toBe(true);
    finishPendingPipeline(session);
    expect(session.pendingPipelineAt).toBeNull();
  });

  it('settles a removed queued follow-up while retaining its prior preview', () => {
    const session: any = { state: 'running', buildQueued: true, buildCompleted: true,
      lastBuildOutcome: { status: 'completed' }, buildProgress: { lastStep: 'Queued' } };
    expect(cancelPendingPipeline(session, 42, { queuedBuild: true })).toBe(true);
    expect(session.state).toBe('idle');
    expect(session.buildQueued).toBe(false);
    expect(session.buildProgress).toBeNull();
    expect(session.buildCompleted).toBe(true);
    expect(session.lastBuildOutcome).toMatchObject({ status: 'cancelled' });
  });

  it('clears pending lifecycle after the follow-up is handed to the build queue', () => {
    const session: any = {};

    beginPendingPipeline(session, 20);
    finishPendingPipeline(session);

    expect(session.pendingPipelineAt).toBeNull();
  });

  it('allows a later user message to begin a fresh attempt', () => {
    const session: any = { pipelineCancelledAt: 42 };

    resumePendingPipeline(session);

    expect(isPipelineCancelled(session)).toBe(false);
    expect(session.pendingPipelineAt).toBeNull();
  });
});
