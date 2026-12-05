import { describe, it, expect } from 'vitest';
import {
  fmtRate,
  projectedMonthlyCredits,
  requiresTypedConfirm,
  rewardChangeTone,
} from './AdminReferrals.helpers';

describe('projectedMonthlyCredits', () => {
  it('sums conversion and hosting liability', () => {
    expect(projectedMonthlyCredits(10, 4, 500, 1000)).toBe(9000);
  });

  it('treats negative or non-finite volume as zero rather than minting negatives', () => {
    expect(projectedMonthlyCredits(-5, 0, 500, 1000)).toBe(0);
    expect(projectedMonthlyCredits(Number.NaN, 2, 500, 1000)).toBe(2000);
  });
});

describe('rewardChangeTone', () => {
  it('flags a 50%+ increase as danger — that is the solvency direction', () => {
    expect(rewardChangeTone(500, 750)).toBe('danger');
    expect(rewardChangeTone(500, 1000)).toBe('danger');
  });

  it('warns on smaller increases and on steep cuts', () => {
    expect(rewardChangeTone(500, 550)).toBe('warning');
    expect(rewardChangeTone(500, 200)).toBe('warning');
  });

  it('stays neutral for no change and modest cuts', () => {
    expect(rewardChangeTone(500, 500)).toBe('neutral');
    expect(rewardChangeTone(500, 400)).toBe('neutral');
  });

  it('handles a zero baseline without dividing by zero', () => {
    expect(rewardChangeTone(0, 500)).toBe('warning');
    expect(rewardChangeTone(0, 0)).toBe('neutral');
  });
});

describe('requiresTypedConfirm', () => {
  it('gates only increases of 50% or more', () => {
    expect(requiresTypedConfirm(500, 750)).toBe(true);
    expect(requiresTypedConfirm(500, 749)).toBe(false);
    expect(requiresTypedConfirm(500, 100)).toBe(false);
    expect(requiresTypedConfirm(0, 5000)).toBe(false);
  });
});

describe('fmtRate', () => {
  it('renders a dash for an undefined rate rather than 0%', () => {
    expect(fmtRate(null)).toBe('—');
    expect(fmtRate(0)).toBe('0.0%');
    expect(fmtRate(0.1234)).toBe('12.3%');
  });
});
