import { describe, expect, it } from 'vitest';

// @ts-expect-error -- plain JS module
import { shouldDeferFollowUpBaseline } from '../agent/nativeStream/buildPreparation.js';

describe('follow-up baseline preview policy', () => {
  it('defers a cold preview until repaired files have validated', () => {
    expect(shouldDeferFollowUpBaseline({
      isFollowUp: true,
      runningPort: null,
    })).toBe(true);
  });

  it('keeps initial and already-running follow-up previews immediate', () => {
    expect(shouldDeferFollowUpBaseline({
      isFollowUp: false,
      runningPort: null,
    })).toBe(false);
    expect(shouldDeferFollowUpBaseline({
      isFollowUp: true,
      runningPort: 9001,
    })).toBe(false);
  });
});
