import { beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import {
  assertBuildAdmissionOpen,
  beginBuildDrain,
  BuildDrainingError,
  endBuildDrain,
  getBuildDrainState,
} from '../agent/buildDrainState.js';

describe('build deployment drain state', () => {
  beforeEach(() => {
    endBuildDrain();
  });

  it('is open by default', () => {
    expect(getBuildDrainState()).toEqual({ draining: false, startedAt: null });
    expect(() => assertBuildAdmissionOpen()).not.toThrow();
  });

  it('rejects new build admission while preserving an idempotent start time', () => {
    const first = beginBuildDrain();
    const second = beginBuildDrain();

    expect(first.draining).toBe(true);
    expect(second.startedAt).toBe(first.startedAt);
    expect(() => assertBuildAdmissionOpen()).toThrow(BuildDrainingError);
  });

  it('can reopen admissions when activation is cancelled', () => {
    beginBuildDrain();
    expect(endBuildDrain()).toEqual({ draining: false, startedAt: null });
    expect(() => assertBuildAdmissionOpen()).not.toThrow();
  });
});
