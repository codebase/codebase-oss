import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { encrypt, decrypt } from '../lib/tokenCrypto.js';

const FRESH_KEY = randomBytes(32).toString('base64');

describe('tokenCrypto', () => {
  let prevKey: string | undefined;

  beforeEach(() => {
    prevKey = process.env.DEPLOY_ENCRYPTION_KEY;
    process.env.DEPLOY_ENCRYPTION_KEY = FRESH_KEY;
  });

  afterEach(() => {
    if (prevKey === undefined) delete process.env.DEPLOY_ENCRYPTION_KEY;
    else process.env.DEPLOY_ENCRYPTION_KEY = prevKey;
  });

  it('round-trips a plaintext string unchanged', () => {
    const plain = 'vercel_oauth_access_token_abc123';
    const blob = encrypt(plain);
    expect(decrypt(blob)).toBe(plain);
  });

  it('produces different ciphertext for the same plaintext (fresh IV)', () => {
    const plain = 'same-token';
    const a = encrypt(plain);
    const b = encrypt(plain);
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe(plain);
    expect(decrypt(b)).toBe(plain);
  });

  it('throws when the ciphertext has been tampered with', () => {
    const blob = encrypt('real-token');
    const parts = blob.split(':');
    // Flip one byte of the ciphertext segment.
    const tampered = Buffer.from(parts[2], 'base64');
    tampered[0] ^= 0xff;
    parts[2] = tampered.toString('base64');
    expect(() => decrypt(parts.join(':'))).toThrow();
  });

  it('throws when the auth tag has been tampered with', () => {
    const blob = encrypt('real-token');
    const parts = blob.split(':');
    const tag = Buffer.from(parts[1], 'base64');
    tag[0] ^= 0xff;
    parts[1] = tag.toString('base64');
    expect(() => decrypt(parts.join(':'))).toThrow();
  });

  it('throws when decrypted with a different key', () => {
    const blob = encrypt('k1-plaintext');
    process.env.DEPLOY_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    expect(() => decrypt(blob)).toThrow();
  });

  it('throws on malformed blob (not 3 parts)', () => {
    expect(() => decrypt('only:two')).toThrow(/malformed/);
  });

  it('throws when DEPLOY_ENCRYPTION_KEY is unset', () => {
    delete process.env.DEPLOY_ENCRYPTION_KEY;
    expect(() => encrypt('anything')).toThrow(/DEPLOY_ENCRYPTION_KEY is not set/);
  });

  it('throws when DEPLOY_ENCRYPTION_KEY is wrong length', () => {
    process.env.DEPLOY_ENCRYPTION_KEY = Buffer.from('short').toString('base64');
    expect(() => encrypt('anything')).toThrow(/must decode to 32 bytes/);
  });

  it('rejects empty plaintext', () => {
    expect(() => encrypt('')).toThrow(/non-empty/);
  });
});
