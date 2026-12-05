/**
 * Q-55: Share token generation & validation tests
 */
import { describe, it, expect } from 'vitest';
import { generateShareToken, validateShareToken, hashToken } from '../lib/shareToken.js';

describe('shareToken', () => {
  const opts = { workspaceId: 'w-1', sessionId: 's-1', role: 'editor', expiresAt: 9999999999 };

  it('generates a token and hash', () => {
    const { token, tokenHash } = generateShareToken(opts);
    expect(token).toBeTypeOf('string');
    expect(token.length).toBeGreaterThan(10);
    expect(tokenHash).toBeTypeOf('string');
    expect(tokenHash).toHaveLength(64); // SHA-256 hex
  });

  it('is deterministic for the same inputs', () => {
    const a = generateShareToken(opts);
    const b = generateShareToken(opts);
    expect(a.token).toBe(b.token);
    expect(a.tokenHash).toBe(b.tokenHash);
  });

  it('produces different tokens for different roles', () => {
    const editor = generateShareToken({ ...opts, role: 'editor' });
    const viewer = generateShareToken({ ...opts, role: 'viewer' });
    expect(editor.token).not.toBe(viewer.token);
  });

  it('validates a correct token', () => {
    const { token } = generateShareToken(opts);
    expect(validateShareToken(token, opts)).toBe(true);
  });

  it('rejects an incorrect token', () => {
    expect(validateShareToken('bad-token', opts)).toBe(false);
  });

  it('rejects a token with wrong parameters', () => {
    const { token } = generateShareToken(opts);
    expect(validateShareToken(token, { ...opts, role: 'viewer' })).toBe(false);
  });

  it('hashToken matches the tokenHash from generate', () => {
    const { token, tokenHash } = generateShareToken(opts);
    expect(hashToken(token)).toBe(tokenHash);
  });
});
