import { describe, expect, it } from 'vitest';
import { evaluateBuildOutcome } from '../agent/evaluateBuildOutcome.js';
// @ts-expect-error — plain JS module
import { buildSuccessSignal, salvageDoneEvent } from '../agent/nativeStream/buildSignals.js';

describe('salvageDoneEvent', () => {
  it('names the abort that ended the model loop instead of forging a clean finish', () => {
    expect(salvageDoneEvent({ code: 'build-timeout' })).toEqual({ reason: 'build-timeout', salvaged: true });
    expect(salvageDoneEvent({ code: 'build-deadline' })).toEqual({ reason: 'build-deadline', salvaged: true });
  });

  it('never reads as a completed loop', () => {
    expect(salvageDoneEvent({ code: 'build-timeout' }).reason).not.toBe('complete');
    expect(salvageDoneEvent(null).reason).toBe('build-timeout');
  });

  it('classifies a salvaged build as salvaged for billing, not as complete', () => {
    const doneEvent = salvageDoneEvent({ code: 'build-deadline' });
    // A real build ran and passed: deliverable, charged — same as a governor
    // stop that left a working app behind.
    expect(evaluateBuildOutcome({ doneReason: doneEvent.reason, buildSuccess: true, qaReady: true, fileCount: 4 }))
      .toMatchObject({ outcome: 'success', consumeTurn: true });
    // No bundler ran (static scaffold): the timed-out loop is incomplete and
    // free. Forging reason 'complete' used to charge this as a success.
    expect(evaluateBuildOutcome({ doneReason: doneEvent.reason, qaReady: true, fileCount: 4 }))
      .toMatchObject({ outcome: 'incomplete', consumeTurn: false });
    expect(evaluateBuildOutcome({ doneReason: 'complete', qaReady: true, fileCount: 4 }))
      .toMatchObject({ outcome: 'success', consumeTurn: true });
  });
});

describe('buildSuccessSignal', () => {
  const valid = { valid: true, warnings: [] };
  const invalid = { valid: false, warnings: ['x'] };

  it('is the bundler verdict when the scaffold has a build', () => {
    expect(buildSuccessSignal({ bundler: { buildResult: { success: true } }, validationResult: valid })).toBe(true);
    expect(buildSuccessSignal({ bundler: { buildResult: { success: false } }, validationResult: invalid })).toBe(false);
  });

  it('is true when the repair loop rebuilt a tree the bundler had rejected', () => {
    expect(buildSuccessSignal({ bundler: { buildResult: { success: false } }, validationResult: valid })).toBe(true);
  });

  it('is undefined when no build ran, so a salvaged loop cannot pass as a built app', () => {
    expect(buildSuccessSignal({ bundler: { skipped: 'no-package' }, validationResult: valid })).toBeUndefined();
    expect(buildSuccessSignal({ bundler: { skipped: 'no-build-script', validation: { ok: true } }, validationResult: valid })).toBeUndefined();
    expect(buildSuccessSignal({ bundler: null, validationResult: valid })).toBeUndefined();
  });
});
