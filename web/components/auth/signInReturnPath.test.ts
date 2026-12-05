import { describe, expect, it } from 'vitest';
import { signInReturnPath } from './AuthModal';

describe('signInReturnPath (product audit B2)', () => {
  it('returns to the project the user was in, query included', () => {
    expect(signInReturnPath('/workspace/abc-123', '?create=1')).toBe('/workspace/abc-123?create=1');
  });
  it('falls back to the workspace root anywhere else', () => {
    expect(signInReturnPath('/pricing')).toBe('/workspace');
    expect(signInReturnPath('/workspace')).toBe('/workspace');
    expect(signInReturnPath('/workspace/abc/admin/data')).toBe('/workspace');
  });
});
