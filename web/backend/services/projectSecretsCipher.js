/**
 * Project Secrets Cipher — envelope encryption primitives for the
 * user-facing app env vars stored in projectSecrets / projectKeys.
 *
 * Distinct from `secretsCipher.js` which uses a single workspace-wide
 * key for platform-side service credentials. This one implements the
 * KEK→DEK→value envelope so per-project DEKs can be rotated cheaply
 * (rewrap N DEKs rather than re-encrypt M×N values).
 *
 * Mirrors `web/lib/secrets/crypto.ts` byte-for-byte — they share the
 * same wire format so a value encrypted in Next.js API land can be
 * decrypted by the Express backend at sandbox-spawn time, and vice
 * versa.
 *
 * Algorithm: AES-256-GCM
 *   - 96-bit random IV per encryption (NIST SP 800-38D for GCM)
 *   - 128-bit auth tag — tampered ciphertext throws
 *   - 32-byte keys, base64-encoded on the wire
 *
 * Master KEK comes from `SECRETS_MASTER_KEK` (base64, 32 bytes after
 * decoding). Throws on startup if missing — refusing to decrypt is
 * preferable to silently degrading to plaintext.
 */
import crypto from 'crypto';

const ALG = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

let cachedMasterKey = null;

function getMasterKey() {
  if (cachedMasterKey) return cachedMasterKey;
  const b64 = process.env.SECRETS_MASTER_KEK;
  if (!b64) {
    throw new Error(
      'projectSecretsCipher: SECRETS_MASTER_KEK env var is required (32-byte base64). ' +
        'Generate one with `node web/scripts/generate-secrets-master-kek.mjs`. ' +
        'Refusing to decrypt without a key.',
    );
  }
  const key = Buffer.from(b64, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error(`SECRETS_MASTER_KEK must be 32 bytes (base64-encoded). Got ${key.length}.`);
  }
  cachedMasterKey = key;
  return key;
}

/** Test-only: reset the cached master key so tests can rotate it mid-run. */
export function _resetMasterKeyCacheForTests() {
  cachedMasterKey = null;
}

/** Generate a fresh 32-byte data encryption key for a new project. */
export function generateDek() {
  return crypto.randomBytes(KEY_BYTES);
}

/**
 * Wrap a DEK with the master KEK so it can be persisted to Convex.
 * Returns the same shape that the Next.js layer produces, so values
 * encrypted in either runtime decrypt identically in both.
 */
export function wrapDek(dek) {
  if (!Buffer.isBuffer(dek) || dek.length !== KEY_BYTES) {
    throw new Error(`wrapDek: dek must be a ${KEY_BYTES}-byte Buffer`);
  }
  return sealWithKey(dek, getMasterKey());
}

export function unwrapDek(wrapped) {
  const dek = openWithKey(wrapped, getMasterKey());
  if (dek.length !== KEY_BYTES) {
    throw new Error(`unwrapDek: unwrapped DEK is ${dek.length} bytes (expected ${KEY_BYTES})`);
  }
  return dek;
}

/** Encrypt a UTF-8 string under a project DEK. */
export function encryptValue(plaintext, dek) {
  if (typeof plaintext !== 'string') throw new Error('encryptValue: plaintext must be a string');
  return sealWithKey(Buffer.from(plaintext, 'utf8'), dek);
}

/** Decrypt a sealed payload under a project DEK. Throws on tamper. */
export function decryptValue(sealed, dek) {
  return openWithKey(sealed, dek).toString('utf8');
}

function sealWithKey(plaintext, key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new Error(`sealWithKey: key must be ${KEY_BYTES} bytes`);
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALG, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  if (tag.length !== TAG_BYTES) {
    throw new Error(`sealWithKey: unexpected tag length ${tag.length}`);
  }
  return {
    ciphertext: ct.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

function openWithKey(sealed, key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new Error(`openWithKey: key must be ${KEY_BYTES} bytes`);
  }
  const iv = Buffer.from(sealed.iv, 'base64');
  const tag = Buffer.from(sealed.tag, 'base64');
  const ct = Buffer.from(sealed.ciphertext, 'base64');
  if (iv.length !== IV_BYTES) throw new Error(`openWithKey: bad IV length ${iv.length}`);
  if (tag.length !== TAG_BYTES) throw new Error(`openWithKey: bad tag length ${tag.length}`);
  const decipher = crypto.createDecipheriv(ALG, key, iv);
  decipher.setAuthTag(tag);
  // .final() throws if the auth tag fails — a thrown error here means
  // either a tampered ciphertext or the wrong key.
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}
