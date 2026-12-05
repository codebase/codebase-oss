import { describe, expect, it } from 'vitest';
import { creditsPerBuild } from './creditsPerBuild';
import { CREDITS_PER_AUTO_BUILD } from './config';

describe('creditsPerBuild', () => {
  it('returns null for a model without a retail rate', () => {
    expect(creditsPerBuild(undefined)).toBeNull();
  });

  it('prices a typical Auto build at the constant the plan labels use', () => {
    // d4f retail: $0.50 in / $2.00 out per Mtok -> $0.10 + $0.04 = 140 credits.
    expect(creditsPerBuild({ retailInputPerMtok: 0.5, retailOutputPerMtok: 2 })).toBe(CREDITS_PER_AUTO_BUILD);
  });

  it('never shows less than one credit', () => {
    expect(creditsPerBuild({ retailInputPerMtok: 0.000001, retailOutputPerMtok: 0 })).toBe(1);
  });
});
