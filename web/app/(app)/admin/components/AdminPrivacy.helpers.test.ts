import { describe, it, expect } from 'vitest';
import { slaTone } from './AdminPrivacy.helpers';

describe('slaTone', () => {
  it('stays green through the first half of the window', () => {
    expect(slaTone(0, 30)).toBe('positive');
    expect(slaTone(14, 30)).toBe('positive');
  });

  it('warns from the halfway mark to the deadline', () => {
    expect(slaTone(15, 30)).toBe('warning');
    expect(slaTone(30, 30)).toBe('warning');
  });

  it('goes red only once the statutory deadline has actually passed', () => {
    expect(slaTone(31, 30)).toBe('danger');
    expect(slaTone(400, 30)).toBe('danger');
  });
});
