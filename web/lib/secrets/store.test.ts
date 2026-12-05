/**
 * Tests for the pure helpers in store.ts (parseDotenvBulk, validateSetParams).
 * The Convex-touching paths are covered end-to-end via the API route tests.
 */
import { describe, it, expect } from 'vitest';
import { parseDotenvBulk, validateSetParams } from './store';

describe('validateSetParams', () => {
  it('accepts valid UPPER_SNAKE_CASE keys', () => {
    expect(() => validateSetParams({ keyName: 'STRIPE_SECRET_KEY', scope: 'preview' })).not.toThrow();
    expect(() => validateSetParams({ keyName: 'A', scope: 'production' })).not.toThrow();
    expect(() => validateSetParams({ keyName: 'GITHUB_CLIENT_ID_2', scope: 'both' })).not.toThrow();
  });

  it('rejects lowercase / leading-digit / hyphens', () => {
    expect(() => validateSetParams({ keyName: 'stripe_key', scope: 'preview' })).toThrow();
    expect(() => validateSetParams({ keyName: '2FA_TOKEN', scope: 'preview' })).toThrow();
    expect(() => validateSetParams({ keyName: 'MY-VAR', scope: 'preview' })).toThrow();
    expect(() => validateSetParams({ keyName: '', scope: 'preview' })).toThrow();
  });

  it('rejects oversized keys', () => {
    expect(() => validateSetParams({ keyName: 'A'.repeat(65), scope: 'preview' })).toThrow();
  });

  it('rejects invalid scope', () => {
    expect(() => validateSetParams({ keyName: 'OK', scope: 'staging' })).toThrow();
    expect(() => validateSetParams({ keyName: 'OK', scope: '' })).toThrow();
  });
});

describe('parseDotenvBulk', () => {
  it('parses simple KEY=VALUE lines', () => {
    expect(parseDotenvBulk('FOO=1\nBAR=hello')).toEqual([
      { keyName: 'FOO', value: '1' },
      { keyName: 'BAR', value: 'hello' },
    ]);
  });

  it('skips blank lines and comments', () => {
    expect(parseDotenvBulk('\n# comment\nFOO=1\n\n# another\nBAR=2\n')).toEqual([
      { keyName: 'FOO', value: '1' },
      { keyName: 'BAR', value: '2' },
    ]);
  });

  it('strips export prefix', () => {
    expect(parseDotenvBulk('export FOO=1')).toEqual([{ keyName: 'FOO', value: '1' }]);
  });

  it('strips matching outer quotes', () => {
    expect(parseDotenvBulk('A="hello"\nB=\'world\'')).toEqual([
      { keyName: 'A', value: 'hello' },
      { keyName: 'B', value: 'world' },
    ]);
  });

  it('keeps inner equals signs', () => {
    expect(parseDotenvBulk('DATABASE_URL=postgres://u:p@host/db?ssl=true')).toEqual([
      { keyName: 'DATABASE_URL', value: 'postgres://u:p@host/db?ssl=true' },
    ]);
  });

  it('reports the offending line on malformed input', () => {
    expect(() => parseDotenvBulk('OK=1\nBAD LINE\nMORE=2')).toThrow(/line 2/);
  });

  it('reports the offending key on invalid name', () => {
    expect(() => parseDotenvBulk('lowercase=1')).toThrow(/line 1.*lowercase/);
  });

  it('handles a realistic .env paste', () => {
    const raw = `
# Stripe credentials
STRIPE_SECRET_KEY=sk_test_abc123
STRIPE_PUBLISHABLE_KEY=pk_test_xyz789

# OAuth
GITHUB_CLIENT_ID="iv1.deadbeef"
GITHUB_CLIENT_SECRET='supersecret'

export DATABASE_URL=postgres://u:p@db.example.com:5432/app
`;
    expect(parseDotenvBulk(raw)).toEqual([
      { keyName: 'STRIPE_SECRET_KEY', value: 'sk_test_abc123' },
      { keyName: 'STRIPE_PUBLISHABLE_KEY', value: 'pk_test_xyz789' },
      { keyName: 'GITHUB_CLIENT_ID', value: 'iv1.deadbeef' },
      { keyName: 'GITHUB_CLIENT_SECRET', value: 'supersecret' },
      { keyName: 'DATABASE_URL', value: 'postgres://u:p@db.example.com:5432/app' },
    ]);
  });
});
