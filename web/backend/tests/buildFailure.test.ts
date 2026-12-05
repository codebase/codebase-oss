import { describe, expect, it } from 'vitest';
// @ts-expect-error JS module without types
import { describeBuildFailure, terminalFailureReason } from '../lib/buildFailure.js';

describe('describeBuildFailure', () => {
  it('is null while a build runs or after it succeeds', () => {
    expect(describeBuildFailure(null)).toBeNull();
    expect(describeBuildFailure({ status: 'building' })).toBeNull();
    expect(describeBuildFailure({ status: 'completed', error: 'noise' })).toBeNull();
  });

  it('explains a build that hit its safety budget as retryable', () => {
    expect(describeBuildFailure({ status: 'cancelled', reason: 'budget-exceeded' })).toEqual({
      code: 'budget-exceeded',
      message: expect.stringMatching(/spending safety cap/),
      retryable: true,
    });
  });

  it('tells the backup-provider spend cap apart from the per-build cap', () => {
    const failure = describeBuildFailure({
      status: 'cancelled',
      reason: 'budget-exceeded',
      error: 'The backup provider reached its spend limit.',
    });
    expect(failure.code).toBe('fallback-budget-exceeded');
    expect(failure.detail).toBe('The backup provider reached its spend limit.');
  });

  it('marks an out-of-credits refusal as needing a human', () => {
    expect(describeBuildFailure({ status: 'failed', reason: 'credit_limit', error: 'Out of credits' })).toMatchObject({
      code: 'credit_limit',
      retryable: false,
      detail: 'Out of credits',
    });
  });

  it('says an API key hit its owner-set limit and needs the owner to raise it', () => {
    expect(describeBuildFailure({ status: 'cancelled', reason: 'key-budget-exhausted' })).toEqual({
      code: 'key-budget-exhausted',
      message: expect.stringMatching(/API key reached the credit limit.*Settings → API keys/),
      retryable: false,
    });
  });

  it('maps timeouts, rollbacks, provider errors and admission refusals', () => {
    expect(describeBuildFailure({ status: 'cancelled', reason: 'build-timeout' })).toMatchObject({ code: 'build-timeout', retryable: true });
    expect(describeBuildFailure({ status: 'failed', reason: 'rolled-back' })).toMatchObject({ code: 'rolled-back', retryable: true });
    expect(describeBuildFailure({ status: 'failed', reason: 'PROV-CAP-01' })).toMatchObject({ code: 'PROV-CAP-01', retryable: true });
    expect(describeBuildFailure({ status: 'rejected', reason: 'user_active_limit' })).toMatchObject({ code: 'user_active_limit', retryable: true });
  });

  it('treats a cancelled build without a reason as stopped by the user', () => {
    expect(describeBuildFailure({ status: 'cancelled' })).toMatchObject({ code: 'user-cancelled', retryable: true });
  });

  it('falls back to a generic failure but keeps an unknown reason code', () => {
    expect(describeBuildFailure({ status: 'failed', error: 'build failed' })).toEqual({
      code: 'build-failed',
      message: 'The build failed.',
      retryable: true,
      detail: 'build failed',
    });
    expect(describeBuildFailure({ status: 'failed', reason: 'something-new' })).toMatchObject({
      code: 'something-new',
      message: 'The build failed.',
    });
  });
});

describe('terminalFailureReason', () => {
  it('uses the abort cause for a stopped build', () => {
    expect(terminalFailureReason({ aborted: true, abortCause: { code: 'idle-timeout' } })).toBe('idle-timeout');
    expect(terminalFailureReason({ aborted: true })).toBe('aborted');
  });

  it('prefers the recorded post-build failure, then the error code', () => {
    expect(terminalFailureReason({ failed: true, lastBuildFailure: { reason: 'qa-failed' }, caughtError: { code: 'X' } })).toBe('qa-failed');
    expect(terminalFailureReason({ failed: true, caughtError: { code: 'PROV-RATE-01' } })).toBe('PROV-RATE-01');
    expect(terminalFailureReason({ failed: true })).toBeNull();
  });

  it('has no reason for a successful build', () => {
    expect(terminalFailureReason({ aborted: false, failed: false, lastBuildFailure: { reason: 'stale' } })).toBeNull();
  });
});
