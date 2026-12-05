import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import { createBuildTimeline } from '../agent/buildTimeline.js';

describe('buildTimeline', () => {
  it('records phase durations and skip reasons', () => {
    let t = 1000;
    const timeline = createBuildTimeline({ now: () => (t += 25) });

    const end = timeline.start('install', { scaffoldId: 'scaffold-react' });
    end({ success: true, skippedReason: 'deps-unchanged' });

    expect(timeline.snapshot()).toEqual([
      expect.objectContaining({
        phase: 'install',
        durationMs: 25,
        scaffoldId: 'scaffold-react',
        success: true,
        skippedReason: 'deps-unchanged',
      }),
    ]);
  });

  it('copies snapshots so callers cannot mutate internal records', () => {
    const timeline = createBuildTimeline({ now: () => 1 });
    timeline.mark('preview-start', { success: true });

    const snapshot = timeline.snapshot();
    snapshot[0].success = false;

    expect(timeline.snapshot()[0].success).toBe(true);
  });

  it('merges base metadata into every phase', () => {
    const timeline = createBuildTimeline({
      now: () => 1,
      baseMeta: { model: 'glm-4.7', projectType: 'built-frontend' },
    });

    timeline.mark('model-stream', { scaffoldId: 'scaffold-react' });

    expect(timeline.snapshot()[0]).toMatchObject({
      model: 'glm-4.7',
      projectType: 'built-frontend',
      scaffoldId: 'scaffold-react',
    });
  });
});
