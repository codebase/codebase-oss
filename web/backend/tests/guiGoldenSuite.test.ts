import { describe, expect, it } from 'vitest';

import { parseGoldenSuiteArgs } from '../scripts/gui-golden-suite.mjs';

describe('GUI golden suite cadence', () => {
  it('runs three release journeys by default', () => {
    const parsed = parseGoldenSuiteArgs([], {});
    expect(parsed.suite).toBe('release');
    expect(parsed.caseIds).toHaveLength(3);
  });

  it('runs all six archetypes nightly', () => {
    const parsed = parseGoldenSuiteArgs(['--suite', 'nightly'], {});
    expect(parsed.suite).toBe('nightly');
    expect(parsed.caseIds).toHaveLength(6);
  });

  it('rejects an unsupported broad suite so the 24-case matrix stays separate', () => {
    expect(() => parseGoldenSuiteArgs(['--suite', 'matrix'], {})).toThrow(/release or nightly/);
  });
});
