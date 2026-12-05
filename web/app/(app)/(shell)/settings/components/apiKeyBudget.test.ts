import { describe, expect, it } from 'vitest';
import { keyBudgetState, keyUsageSummary, parseBudgetInput } from './apiKeyBudget';

describe('parseBudgetInput', () => {
  it('treats a blank field as no limit', () => {
    expect(parseBudgetInput('')).toEqual({ value: null });
    expect(parseBudgetInput('   ')).toEqual({ value: null });
  });

  it('accepts whole credits, with thousands separators', () => {
    expect(parseBudgetInput('500')).toEqual({ value: 500 });
    expect(parseBudgetInput('12,000')).toEqual({ value: 12000 });
    expect(parseBudgetInput('0')).toEqual({ value: 0 });
  });

  it('rejects anything that is not a whole, non-negative number', () => {
    for (const bad of ['-5', '2.5', 'lots', '1e3', '100000001']) {
      expect(parseBudgetInput(bad)).toHaveProperty('error');
    }
  });
});

describe('keyBudgetState', () => {
  it('classifies spend against the limit', () => {
    expect(keyBudgetState({ budgetCredits: null, creditsSpent: 999, creditsRemaining: null })).toBe('unlimited');
    expect(keyBudgetState({ budgetCredits: 1000, creditsSpent: 100, creditsRemaining: 900 })).toBe('ok');
    expect(keyBudgetState({ budgetCredits: 1000, creditsSpent: 910, creditsRemaining: 90 })).toBe('low');
    expect(keyBudgetState({ budgetCredits: 1000, creditsSpent: 1000, creditsRemaining: 0 })).toBe('exhausted');
    expect(keyBudgetState({ budgetCredits: 0, creditsSpent: 0, creditsRemaining: 0 })).toBe('exhausted');
  });

  it('tolerates rows from before budgets existed', () => {
    expect(keyBudgetState({})).toBe('unlimited');
  });
});

describe('keyUsageSummary', () => {
  it('reads as spend of limit, or spend with no limit', () => {
    expect(keyUsageSummary({ budgetCredits: 5000, creditsSpent: 1234, creditsRemaining: 3766 }))
      .toBe('1,234 of 5,000 credits');
    expect(keyUsageSummary({ budgetCredits: null, creditsSpent: 42, creditsRemaining: null }))
      .toBe('42 credits · no limit');
    expect(keyUsageSummary({})).toBe('0 credits · no limit');
  });
});
