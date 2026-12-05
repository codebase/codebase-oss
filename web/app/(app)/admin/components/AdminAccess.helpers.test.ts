import { describe, it, expect } from 'vitest';
import { keyState, shareTokenState } from './AdminAccess.helpers';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

describe('keyState', () => {
  const base = { revokedAt: null, expiresAt: null, lastUsedAt: NOW, createdAt: NOW - DAY };

  it('reads revoked first, even when the key also expired', () => {
    expect(
      keyState({ ...base, revokedAt: NOW - DAY, expiresAt: NOW - 2 * DAY }, NOW).label,
    ).toBe('revoked');
  });

  it('reports expired keys before judging staleness', () => {
    expect(keyState({ ...base, expiresAt: NOW - 1, lastUsedAt: null }, NOW).label).toBe('expired');
  });

  it('calls a key stale after 90 days without use', () => {
    expect(keyState({ ...base, lastUsedAt: NOW - 91 * DAY }, NOW).label).toBe('stale');
    expect(keyState({ ...base, lastUsedAt: NOW - 89 * DAY }, NOW).label).toBe('active');
  });

  it('measures a never-used key from its creation date, not from zero', () => {
    expect(keyState({ ...base, lastUsedAt: null, createdAt: NOW - DAY }, NOW).label).toBe('active');
    expect(keyState({ ...base, lastUsedAt: null, createdAt: NOW - 200 * DAY }, NOW).label).toBe(
      'stale',
    );
  });
});

describe('shareTokenState', () => {
  it('warns on a link with no expiry — that is a permanent grant in a URL', () => {
    expect(shareTokenState({ revokedAt: null, expiresAt: null, role: 'viewer' }, NOW)).toEqual({
      label: 'no expiry',
      tone: 'warning',
    });
  });

  it('marks expired and revoked links as spent, not dangerous', () => {
    expect(shareTokenState({ revokedAt: null, expiresAt: NOW - 1, role: 'editor' }, NOW).tone).toBe(
      'neutral',
    );
    expect(shareTokenState({ revokedAt: NOW, expiresAt: null, role: 'editor' }, NOW).label).toBe(
      'revoked',
    );
  });
});
