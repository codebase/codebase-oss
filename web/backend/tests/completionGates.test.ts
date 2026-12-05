import { afterEach, describe, expect, it } from 'vitest';
import {
  REVIEW_FIX_MAX_TURNS,
  shouldReviewAfterDone,
} from '../agent/nativeStream/completionGates.js';

const complete = { fileCount: 5, doneEvent: { reason: 'complete' } };
const base = { result: complete, isFollowUp: false, aborted: false, projectDir: '/p' };

afterEach(() => {
  delete process.env.REVIEW_SUBAGENT;
});

describe('shouldReviewAfterDone', () => {
  it('is on by default for a non-trivial completed fresh build', () => {
    expect(shouldReviewAfterDone(base)).toBe(true);
  });

  it('can be switched off with the flag', () => {
    process.env.REVIEW_SUBAGENT = 'false';
    expect(shouldReviewAfterDone(base)).toBe(false);
  });

  it('skips trivial changes, follow-ups, aborts, incomplete and salvaged exits', () => {
    expect(shouldReviewAfterDone({ ...base, result: { ...complete, fileCount: 2 } })).toBe(false);
    expect(shouldReviewAfterDone({ ...base, isFollowUp: true })).toBe(false);
    expect(shouldReviewAfterDone({ ...base, aborted: true })).toBe(false);
    expect(shouldReviewAfterDone({ ...base, result: { fileCount: 5, doneEvent: { reason: 'stuck' } } })).toBe(false);
    expect(shouldReviewAfterDone({ ...base, result: { fileCount: 5, doneEvent: { reason: 'build-timeout', salvaged: true } } })).toBe(false);
    expect(shouldReviewAfterDone({ ...base, projectDir: null })).toBe(false);
  });

  it('skips wrap-up completions because the build spent its time budget', () => {
    for (const completionReason of ['wrap-up-limit', 'wrap-up-finished']) {
      const result = { fileCount: 12, doneEvent: { reason: 'complete', completionReason } };
      expect(shouldReviewAfterDone({ ...base, result })).toBe(false);
    }
  });

  it('bounds the fix pass to a patch, not another build', () => {
    expect(REVIEW_FIX_MAX_TURNS).toBe(10);
  });
});
