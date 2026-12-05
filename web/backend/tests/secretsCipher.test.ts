/**
 * secretsCipher — AES-256-GCM round-trip + failure-mode coverage (Q-24).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
// @ts-ignore — plain-JS service
import { encryptSecret, decryptSecret, generateKey } from '../services/secretsCipher.js';

const ORIGINAL_ENV = process.env.WORKSPACE_SECRETS_KEY;

describe('secretsCipher', () => {
  beforeEach(() => {
    // Use a deterministic fresh key per test so they don't share state.
    process.env.WORKSPACE_SECRETS_KEY = generateKey();
  });

  afterEach(() => {
    if (ORIGINAL_ENV === undefined) delete process.env.WORKSPACE_SECRETS_KEY;
    else process.env.WORKSPACE_SECRETS_KEY = ORIGINAL_ENV;
  });

  it('round-trips plaintext through env-derived key', () => {
    const plaintext = 'sk_test_ABCDEFGHIJKLMNOPQRST';
    const rec = encryptSecret(plaintext);
    expect(rec.ciphertext).toBeTruthy();
    expect(rec.iv).toBeTruthy();
    expect(rec.authTag).toBeTruthy();
    expect(decryptSecret(rec)).toBe(plaintext);
  });

  it('produces a distinct IV per call (non-deterministic ciphertext)', () => {
    const a = encryptSecret('same-value');
    const b = encryptSecret('same-value');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('round-trips with an explicit key override', () => {
    const key = generateKey();
    const rec = encryptSecret('explicit', key);
    expect(decryptSecret(rec, key)).toBe('explicit');
  });

  it('fails auth-tag verification when decrypted under the wrong key', () => {
    const rec = encryptSecret('secret');
    const wrongKey = generateKey();
    expect(() => decryptSecret(rec, wrongKey)).toThrow();
  });

  it('detects ciphertext tampering via auth-tag verification', () => {
    const rec = encryptSecret('integrity-matters');
    // Flip a byte in the ciphertext.
    const raw = Buffer.from(rec.ciphertext, 'base64');
    raw[0] ^= 0xff;
    const tampered = { ...rec, ciphertext: raw.toString('base64') };
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it('detects authTag tampering', () => {
    const rec = encryptSecret('tag-matters');
    const raw = Buffer.from(rec.authTag, 'base64');
    raw[0] ^= 0xff;
    expect(() => decryptSecret({ ...rec, authTag: raw.toString('base64') })).toThrow();
  });

  it('throws when WORKSPACE_SECRETS_KEY is missing (encrypt)', () => {
    delete process.env.WORKSPACE_SECRETS_KEY;
    expect(() => encryptSecret('x')).toThrow(/WORKSPACE_SECRETS_KEY/);
  });

  it('throws when WORKSPACE_SECRETS_KEY is missing (decrypt)', () => {
    const key = generateKey();
    const rec = encryptSecret('x', key);
    delete process.env.WORKSPACE_SECRETS_KEY;
    expect(() => decryptSecret(rec)).toThrow(/WORKSPACE_SECRETS_KEY/);
  });

  it('rejects non-hex key material', () => {
    process.env.WORKSPACE_SECRETS_KEY = 'not-hex!!!';
    expect(() => encryptSecret('x')).toThrow(/hex/);
  });

  it('rejects a short key', () => {
    process.env.WORKSPACE_SECRETS_KEY = 'aabb';
    expect(() => encryptSecret('x')).toThrow();
  });

  it('rejects malformed records', () => {
    expect(() => decryptSecret(null as any)).toThrow();
    expect(() => decryptSecret({} as any)).toThrow();
    expect(() => decryptSecret({ ciphertext: 'x', iv: 'y' } as any)).toThrow();
  });

  it('handles multibyte UTF-8 plaintext cleanly', () => {
    const plaintext = 'naïve — 秘密 — café';
    const rec = encryptSecret(plaintext);
    expect(decryptSecret(rec)).toBe(plaintext);
  });
});
