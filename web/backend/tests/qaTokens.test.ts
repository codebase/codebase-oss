import { describe, expect, it } from 'vitest';
import { readQaTokenCookie } from '../lib/qaTokens.js';

describe('readQaTokenCookie', () => {
  it('reads the httpOnly QA cookie the frontend middleware sets', () => {
    const req = { headers: { cookie: 'a=1; codebase-qa-token=QA_ABCD-1234-tester; b=2' } };
    expect(readQaTokenCookie(req)).toBe('QA_ABCD-1234-tester');
  });

  it('returns null without the cookie or with a malformed value', () => {
    expect(readQaTokenCookie({ headers: {} })).toBeNull();
    expect(readQaTokenCookie({ headers: { cookie: 'codebase-qa-user=tester' } })).toBeNull();
    expect(readQaTokenCookie({ headers: { cookie: 'codebase-qa-token=%E0%A4%A' } })).toBeNull();
  });
});
