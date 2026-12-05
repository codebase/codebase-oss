import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import { classifyBuildOutcomeTelemetry, computeConfidence, computeModelAttribution } from '../agent/build/outcomeMetrics.js';

describe('build outcome metrics', () => {
  it('computes confidence penalties with lower and upper bounds', () => {
    expect(computeConfidence({
      valid: true,
      warningCount: 0,
      repairAttempts: 0,
      fileCount: 5,
      previewErrors: 0,
    })).toBe(100);

    expect(computeConfidence({
      valid: false,
      warningCount: 10,
      repairAttempts: 3,
      fileCount: 1,
      previewErrors: 10,
    })).toBe(0);
  });

  it('computes model attribution by file count', () => {
    expect(computeModelAttribution({
      buildLedger: [
        { model: 'a', fileCount: 3 },
        { model: 'b', fileCount: 1 },
        { model: 'a', fileCount: 2 },
      ],
    })).toEqual([
      { model: 'a', fileCount: 5, percentage: 83 },
      { model: 'b', fileCount: 1, percentage: 17 },
    ]);
  });

  it('falls back to build-count attribution when no files changed', () => {
    expect(computeModelAttribution({
      buildLedger: [
        { model: 'a', fileCount: 0 },
        { model: 'b', fileCount: 0 },
        { model: 'a', fileCount: 0 },
      ],
    })).toEqual([
      { model: 'a', fileCount: 0, builds: 2, percentage: 67 },
      { model: 'b', fileCount: 0, builds: 1, percentage: 33 },
    ]);
  });
});

describe('classifyBuildOutcomeTelemetry (audit P4)', () => {
  it('separates first-pass success from repaired success', () => {
    expect(classifyBuildOutcomeTelemetry({ valid: true, repairAttempts: 0 })).toBe('first-pass-success');
    expect(classifyBuildOutcomeTelemetry({ valid: true, repairAttempts: 2 })).toBe('repaired-success');
  });

  it('distinguishes the failure recovery paths', () => {
    expect(classifyBuildOutcomeTelemetry({ valid: false, rolledBack: true })).toBe('failed-rolled-back');
    expect(classifyBuildOutcomeTelemetry({ valid: false, restoredBestCandidate: true })).toBe('failed-best-candidate-restored');
    expect(classifyBuildOutcomeTelemetry({ valid: false })).toBe('failed');
  });
});
