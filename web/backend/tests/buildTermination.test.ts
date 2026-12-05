/**
 * Only the user's Stop is a cancellation. A budget cap, the build deadline or
 * the idle rule aborting the build is a failure the user did not ask for —
 * unless the platform salvaged the files already written, which completes.
 */
import { describe, expect, it } from 'vitest';
import { ABORT_CAUSE_CODES, classifyBuildTermination } from '../agent/nativeStream/abortCause.js';
import { evaluateBuildOutcome } from '../agent/evaluateBuildOutcome.js';
import { describeBuildFailure, terminalFailureReason } from '../lib/buildFailure.js';

const SERVER_CODES = Object.values(ABORT_CAUSE_CODES).filter((code) => code !== 'user-cancelled');

describe('abort cause vocabulary', () => {
  it('is the one list of ways the platform or user ends a build', () => {
    expect(Object.values(ABORT_CAUSE_CODES).sort()).toEqual([
      'aborted',
      'budget-exceeded',
      'build-deadline',
      'idle-timeout',
      'key-budget-exhausted',
      'user-cancelled',
    ]);
  });
});

describe('classifyBuildTermination', () => {
  it('records a user Stop as cancelled', () => {
    expect(classifyBuildTermination({
      signalAborted: true,
      abortCause: { code: 'user-cancelled', message: 'Build stopped by user.' },
    })).toMatchObject({ cancelled: true, failed: false, terminalStatus: 'cancelled' });
  });

  it.each(SERVER_CODES)('records a server-side %s abort as failed', (code) => {
    expect(classifyBuildTermination({
      signalAborted: true,
      abortCause: { code, message: 'server stop' },
    })).toMatchObject({ cancelled: false, failed: true, terminalStatus: 'failed' });
  });

  it.each(['build-deadline', 'idle-timeout'])('does not treat a salvaged %s as an abort', (code) => {
    expect(classifyBuildTermination({
      signalAborted: true,
      salvaged: true,
      abortCause: { code, message: 'x' },
      qaReady: true,
    })).toMatchObject({ cancelled: false, failed: false, terminalStatus: 'completed' });
  });

  it('keeps the existing failure signals', () => {
    expect(classifyBuildTermination({ signalAborted: false, qaReady: false }).terminalStatus).toBe('failed');
    expect(classifyBuildTermination({ signalAborted: false, caughtError: new Error('x') }).terminalStatus).toBe('failed');
    expect(classifyBuildTermination({ signalAborted: false, lastBuildFailure: { reason: 'r' } }).terminalStatus).toBe('failed');
    expect(classifyBuildTermination({ signalAborted: false, qaReady: true }).terminalStatus).toBe('completed');
  });
});

/**
 * The status API and the bill must tell one story. Production session
 * ee79dcab was reported `completed` with a preview to the polling agent
 * while billing logged it `incomplete` and charged 0.
 */
describe('terminal status agrees with the billed outcome', () => {
  it.each(['incomplete', 'qa_failed', 'rolled_back', 'failed'])('never reports a %s build as completed', (buildOutcome) => {
    const termination = classifyBuildTermination({ signalAborted: false, qaReady: true, buildOutcome });
    expect(termination).toMatchObject({ failed: true, terminalStatus: 'failed' });
  });

  it('names an incomplete build so the caller knows to continue it', () => {
    const termination = classifyBuildTermination({ signalAborted: false, qaReady: true, buildOutcome: 'incomplete' });
    expect(termination.outcomeFailure).toMatchObject({ reason: 'incomplete', hint: expect.stringMatching(/continue/) });
    expect(terminalFailureReason({
      failed: termination.failed,
      lastBuildFailure: termination.outcomeFailure,
    })).toBe('incomplete');
    expect(describeBuildFailure({ status: 'failed', reason: 'incomplete' })).toMatchObject({
      code: 'incomplete',
      message: expect.stringMatching(/stopped before it finished.*continue/),
      retryable: true,
    });
  });

  it('keeps a recorded post-build failure ahead of the billed outcome', () => {
    const termination = classifyBuildTermination({
      signalAborted: false,
      qaReady: false,
      lastBuildFailure: { reason: 'qa-failed' },
      buildOutcome: 'qa_failed',
    });
    expect(termination).toMatchObject({ terminalStatus: 'failed', outcomeFailure: null });
  });

  it('reports a charged build as completed even when the loop hit its turn cap', () => {
    expect(classifyBuildTermination({
      signalAborted: false,
      qaReady: true,
      lastBuildFailure: { reason: 'max_turns' },
      buildOutcome: 'success',
    })).toMatchObject({ failed: false, terminalStatus: 'completed', outcomeFailure: null });
  });

  it('fails a salvaged deadline abort that billing found incomplete', () => {
    expect(classifyBuildTermination({
      signalAborted: true,
      salvaged: true,
      abortCause: { code: 'build-deadline', message: 'x' },
      qaReady: true,
      buildOutcome: 'incomplete',
    }).terminalStatus).toBe('failed');
  });

  // doneReason → bill → status, end to end through the two pure deciders.
  it.each([
    ['complete', {}, 'success', 'completed'],
    ['governor_tool-error-spiral', {}, 'incomplete', 'failed'],
    ['governor_too-many-nudges', { buildSuccess: false }, 'qa_failed', 'failed'],
    ['governor_repeat-file-touch', { buildSuccess: true }, 'success', 'completed'],
    ['stuck_thinking', {}, 'incomplete', 'failed'],
  ])('doneReason %s bills and reports consistently', (doneReason, signals, billed, status) => {
    const outcome = evaluateBuildOutcome({ fileCount: 3, qaReady: true, doneReason, ...signals });
    expect(outcome.outcome).toBe(billed);
    expect(classifyBuildTermination({
      signalAborted: false,
      qaReady: signals.buildSuccess === false ? false : true,
      buildOutcome: outcome.outcome,
    }).terminalStatus).toBe(status);
  });
});
