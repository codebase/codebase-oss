import { describe, expect, it } from 'vitest';

// @ts-expect-error JavaScript module without types
import { providerWaitProgress } from '../agent/queueProgress.js';

describe('providerWaitProgress', () => {
  it('reports the current queue position without inventing an ETA', () => {
    expect(providerWaitProgress({
      waitedMs: 0,
      buildsAhead: 2,
      position: 3,
      queueDepth: 4,
    })).toEqual({
      message: 'Waiting for an available model slot - 2 builds ahead',
      data: 'Model capacity',
      queueKind: 'provider',
      queueWaitMs: 0,
      buildsAhead: 2,
      position: 3,
      queueDepth: 4,
      queued: true,
    });
  });

  it('adds stable elapsed time to later updates', () => {
    expect(providerWaitProgress({
      waitedMs: 155_900,
      buildsAhead: 1,
      position: 2,
      queueDepth: 2,
    }).message).toBe(
      'Still waiting for an available model slot - 2m 35s elapsed - 1 build ahead',
    );
  });
});
