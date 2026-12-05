import { describe, it, expect } from 'vitest';
import { badgeTone, riskLabel } from './AdminModeration.helpers';

describe('riskLabel / badgeTone', () => {
  it('lets a failed SAST scan outrank an optimistic badge', () => {
    expect(riskLabel('verified', false)).toBe('SAST fail');
    expect(badgeTone('verified', false)).toBe('danger');
  });

  it('reads the badge when the scan is clean or absent', () => {
    expect(riskLabel('verified', true)).toBe('verified');
    expect(riskLabel('warnings', true)).toBe('warnings');
    expect(riskLabel('unknown', null)).toBe('unscanned');
    expect(badgeTone('unknown', null)).toBe('neutral');
  });
});
