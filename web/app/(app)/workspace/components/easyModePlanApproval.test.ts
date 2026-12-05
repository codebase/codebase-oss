import { describe, expect, it } from 'vitest';
import { isPlanAwaitingApproval } from './easyModePlanApproval';

const base = { planMarkdown: '# Plan', planLoading: false, revisingPlan: false, isGenerating: false, buildCompleted: false };

describe('isPlanAwaitingApproval (product audit B5)', () => {
  it('is true only when a plan is present and nothing is in flight', () => {
    expect(isPlanAwaitingApproval(base)).toBe(true);
    expect(isPlanAwaitingApproval({ ...base, planMarkdown: null })).toBe(false);
    expect(isPlanAwaitingApproval({ ...base, planLoading: true })).toBe(false);
    expect(isPlanAwaitingApproval({ ...base, revisingPlan: true })).toBe(false);
    expect(isPlanAwaitingApproval({ ...base, isGenerating: true })).toBe(false);
    expect(isPlanAwaitingApproval({ ...base, buildCompleted: true })).toBe(false);
  });
});
