import { describe, it, expect, beforeEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  generateDek,
  wrapDek,
  unwrapDek,
  encryptValue,
  decryptValue,
  constantTimeEqual,
  fingerprint,
  _resetMasterKeyCacheForTests,
  type Sealed,
} from './crypto';

const TEST_MASTER_KEY_B64 = randomBytes(32).toString('base64');

beforeEach(() => {
  process.env.SECRETS_MASTER_KEK = TEST_MASTER_KEY_B64;
  _resetMasterKeyCacheForTests();
});

describe('DEK lifecycle', () => {
  it('round-trips a generated DEK through wrap/unwrap', () => {
    const dek = generateDek();
    const wrapped = wrapDek(dek);
    const unwrapped = unwrapDek(wrapped);
    expect(unwrapped.equals(dek)).toBe(true);
  });

  it('generates 32-byte DEKs', () => {
    expect(generateDek().length).toBe(32);
  });

  it('produces different ciphertexts for the same DEK (non-deterministic IV)', () => {
    const dek = generateDek();
    const a = wrapDek(dek);
    const b = wrapDek(dek);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.iv).not.toBe(b.iv);
  });

  it('refuses to unwrap a tampered ciphertext', () => {
    const dek = generateDek();
    const wrapped = wrapDek(dek);
    const ct = Buffer.from(wrapped.ciphertext, 'base64');
    ct[0] = (ct[0] ?? 0) ^ 0xff;
    const tampered: Sealed = { ...wrapped, ciphertext: ct.toString('base64') };
    expect(() => unwrapDek(tampered)).toThrow();
  });

  it('refuses to unwrap with a different master KEK', () => {
    const dek = generateDek();
    const wrapped = wrapDek(dek);
    // Rotate the master KEK to something else
    process.env.SECRETS_MASTER_KEK = randomBytes(32).toString('base64');
    _resetMasterKeyCacheForTests();
    expect(() => unwrapDek(wrapped)).toThrow();
  });

  it('refuses to start without SECRETS_MASTER_KEK', () => {
    delete process.env.SECRETS_MASTER_KEK;
    _resetMasterKeyCacheForTests();
    expect(() => wrapDek(generateDek())).toThrow(/SECRETS_MASTER_KEK/);
  });

  it('refuses a master KEK of the wrong length', () => {
    process.env.SECRETS_MASTER_KEK = randomBytes(16).toString('base64');
    _resetMasterKeyCacheForTests();
    expect(() => wrapDek(generateDek())).toThrow(/must be 32 bytes/);
  });
});

describe('value encryption', () => {
  it('round-trips an arbitrary UTF-8 string', () => {
    const dek = generateDek();
    const cases = [
      'sk_test_abc123',
      'ghp_VeryLongGitHubTokenWith_/=Special+Chars',
      'utf-8 emoji: 🔐 ω 中文',
      '',
      'x'.repeat(4096),
    ];
    for (const plaintext of cases) {
      const sealed = encryptValue(plaintext, dek);
      expect(decryptValue(sealed, dek)).toBe(plaintext);
    }
  });

  it('different DEKs cannot decrypt each others ciphertexts', () => {
    const dekA = generateDek();
    const dekB = generateDek();
    const sealed = encryptValue('hello', dekA);
    expect(() => decryptValue(sealed, dekB)).toThrow();
  });

  it('rejects a tampered tag', () => {
    const dek = generateDek();
    const sealed = encryptValue('hello', dek);
    const tag = Buffer.from(sealed.tag, 'base64');
    tag[0] = (tag[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptValue({ ...sealed, tag: tag.toString('base64') }, dek),
    ).toThrow();
  });

  it('rejects a tampered IV', () => {
    const dek = generateDek();
    const sealed = encryptValue('hello', dek);
    const iv = Buffer.from(sealed.iv, 'base64');
    iv[0] = (iv[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptValue({ ...sealed, iv: iv.toString('base64') }, dek),
    ).toThrow();
  });

  it('rejects a DEK of the wrong length', () => {
    const tooShort = randomBytes(16);
    expect(() => encryptValue('hello', tooShort)).toThrow(/must be 32 bytes/);
  });
});

describe('helpers', () => {
  it('constantTimeEqual: true for equal, false for not', () => {
    expect(constantTimeEqual(Buffer.from('abc'), Buffer.from('abc'))).toBe(true);
    expect(constantTimeEqual(Buffer.from('abc'), Buffer.from('abd'))).toBe(false);
    expect(constantTimeEqual(Buffer.from('ab'), Buffer.from('abc'))).toBe(false);
  });

  it('fingerprint: deterministic, short, prefixed', () => {
    const a = fingerprint('sk_test_abc');
    const b = fingerprint('sk_test_abc');
    expect(a).toBe(b);
    expect(a.startsWith('…')).toBe(true);
    expect(a.length).toBe(7);
    expect(fingerprint('sk_test_abc')).not.toBe(fingerprint('sk_test_abd'));
  });
});
