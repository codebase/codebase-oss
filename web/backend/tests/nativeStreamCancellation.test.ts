import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error plain JS module
import { stopBuild } from '../agent/nativeStreamProcessor.js';
// @ts-expect-error plain JS module
import { createBuildPhase } from '../agent/buildPhase.js';

describe('native build cancellation', () => {
  it('keeps the aborted controller attached until build settlement', () => {
    const abortController = new AbortController();
    const phase = createBuildPhase('repair');
    const onSteeringChange = vi.fn();
    const session = {
      state: 'running',
      abortController,
      phase,
      steeringQueue: [{ message: 'keep going' }],
      onSteeringChange,
    };

    const stopped = stopBuild('session-1', new Map([['session-1', session]]));

    expect(stopped).toBe(true);
    expect(abortController.signal.aborted).toBe(true);
    expect(abortController.signal.reason).toMatchObject({
      code: 'user-cancelled',
      message: 'Build stopped by user.',
    });
    expect(session.abortController).toBe(abortController);
    expect(session.state).toBe('running');
    expect(phase.get()).toBe('aborting');
    expect(session.steeringQueue).toEqual([]);
    expect(onSteeringChange).toHaveBeenCalledOnce();
    expect(stopBuild('session-1', new Map([['session-1', session]]))).toBe(false);
  });
});
