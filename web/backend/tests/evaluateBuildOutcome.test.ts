import { describe, it, expect } from 'vitest';
import { evaluateBuildOutcome } from '../agent/evaluateBuildOutcome.js';

describe('evaluateBuildOutcome', () => {
  it('clean success path returns { success, consumeTurn:true }', () => {
    expect(evaluateBuildOutcome({ buildSuccess: true, qaReady: true })).toMatchObject({
      outcome: 'success',
      consumeTurn: true,
    });
  });

  it('does not charge when a passing project received no file changes', () => {
    expect(evaluateBuildOutcome({
      doneReason: 'stuck_repetition',
      buildSuccess: true,
      qaReady: true,
      fileCount: 0,
    })).toMatchObject({ outcome: 'incomplete', consumeTurn: false });
  });

  it('rolled-back repair returns rolled_back without consuming a turn', () => {
    expect(evaluateBuildOutcome({ repair: { rolledBack: true } })).toMatchObject({
      outcome: 'rolled_back',
      consumeTurn: false,
    });
  });

  it('build-step failure returns qa_failed without consuming a turn', () => {
    expect(evaluateBuildOutcome({ buildSuccess: false })).toMatchObject({
      outcome: 'qa_failed',
      consumeTurn: false,
    });
  });

  it('validator preview-unavailable returns qa_failed without consuming a turn', () => {
    expect(evaluateBuildOutcome({ buildSuccess: true, qaReady: false })).toMatchObject({
      outcome: 'qa_failed',
      consumeTurn: false,
    });
  });

  it('abort path returns aborted without consuming a turn', () => {
    expect(evaluateBuildOutcome({ aborted: true })).toMatchObject({
      outcome: 'aborted',
      consumeTurn: false,
    });
  });

  it('unexpected error returns failed without consuming a turn', () => {
    expect(evaluateBuildOutcome({ error: new Error('boom') })).toMatchObject({
      outcome: 'failed',
      consumeTurn: false,
    });
  });

  it('abort takes precedence over error (operator intent beats exception)', () => {
    expect(evaluateBuildOutcome({ aborted: true, error: new Error('boom') }).outcome).toBe('aborted');
  });

  it('rollback takes precedence over build-failure (repair window already closed)', () => {
    expect(evaluateBuildOutcome({ repair: { rolledBack: true }, buildSuccess: false }).outcome).toBe('rolled_back');
  });

  it('empty signals default to success (legacy static-project path)', () => {
    expect(evaluateBuildOutcome()).toMatchObject({ outcome: 'success', consumeTurn: true });
  });

  it('SALVAGE: a force-stopped loop that still produced a real passing build is delivered as success', () => {
    // The model looped past a good state (governor force-stop), but the app
    // actually built — don't report that working app as a failure.
    expect(evaluateBuildOutcome({ doneReason: 'governor_repeat-file-touch', buildSuccess: true, qaReady: true }))
      .toMatchObject({ outcome: 'success', consumeTurn: true });
    expect(evaluateBuildOutcome({ doneReason: 'stuck_repetition', buildSuccess: true }))
      .toMatchObject({ outcome: 'success', consumeTurn: true });
  });

  it('GUARD: a force-stopped loop WITHOUT an explicit build success stays incomplete', () => {
    // No real build ran (e.g. a no-build scaffold where qaReady defaults true):
    // a partial loop must NOT masquerade as success.
    expect(evaluateBuildOutcome({ doneReason: 'stuck_repetition', qaReady: true }))
      .toMatchObject({ outcome: 'incomplete', consumeTurn: false });
    expect(evaluateBuildOutcome({ doneReason: 'max_turns' }))
      .toMatchObject({ outcome: 'incomplete', consumeTurn: false });
  });
});

describe('metered charging on user abort (launch T0.6)', () => {
  it('charges metered credits but preserves the turn when the USER cancels', () => {
    // Cancel at 95% and repeat forever used to be free: tokens were spent,
    // nothing was ever debited, and the credit gate never tripped.
    expect(evaluateBuildOutcome({ aborted: true, abortCode: 'user-cancelled' })).toEqual({
      outcome: 'aborted',
      consumeTurn: false,
      chargeMetered: true,
    });
  });

  it('keeps platform aborts free — broken output is on us', () => {
    for (const abortCode of ['build-timeout', 'idle-timeout', 'budget-exceeded', 'aborted', undefined]) {
      expect(evaluateBuildOutcome({ aborted: true, abortCode })).toMatchObject({
        outcome: 'aborted',
        consumeTurn: false,
        chargeMetered: false,
      });
    }
  });

  it('exposes chargeMetered consistently on every outcome', () => {
    expect(evaluateBuildOutcome({ error: new Error('x') }).chargeMetered).toBe(false);
    expect(evaluateBuildOutcome({ repair: { rolledBack: true } }).chargeMetered).toBe(false);
    expect(evaluateBuildOutcome({ fileCount: 3, qaReady: true, doneReason: 'complete' }).chargeMetered).toBe(true);
  });
});
