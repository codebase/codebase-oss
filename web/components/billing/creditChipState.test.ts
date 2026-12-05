import { describe, expect, it } from 'vitest';
import { creditChipState } from './creditChipState';

const base = { creditsRemaining: 1_840, plan: 'starter', allowance: 2_000, periodEnd: null };

describe('creditChipState', () => {
  it('shows credits and about how many Auto builds they cover — no turn pools', () => {
    expect(creditChipState(base)).toMatchObject({ label: '1,840 cr · ~13 builds', tone: 'ok' });
    expect(creditChipState(base).detail).not.toMatch(/turn/);
  });

  it('flags low at 15% of the allowance or under one Auto build, and empty at zero', () => {
    expect(creditChipState({ ...base, creditsRemaining: 300 }).tone).toBe('low');
    expect(creditChipState({ ...base, allowance: 0, creditsRemaining: 100 }).tone).toBe('low');
    expect(creditChipState({ ...base, creditsRemaining: 0 })).toMatchObject({ tone: 'empty', label: '0 cr · ~0 builds' });
    expect(creditChipState({ ...base, creditsRemaining: 0 }).detail).toMatch(/no credits left/);
  });

  it('never goes negative and uses singular for one build', () => {
    expect(creditChipState({ ...base, creditsRemaining: -5 }).label).toBe('0 cr · ~0 builds');
    expect(creditChipState({ ...base, creditsRemaining: 150 }).label).toBe('150 cr · ~1 build');
  });
});
