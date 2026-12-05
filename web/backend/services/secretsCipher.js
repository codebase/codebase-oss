/**
 * Secrets Cipher — Q-24 Workspace Encrypt
 *
 * Envelope encryption for user-facing secrets (integration API keys,
 * connection strings, webhook tokens) stored at rest.
 *
 * Algorithm: AES-256-GCM via Node's native `crypto.createCipheriv`.
 * - 96-bit random IV per message (recommended for GCM)
 * - 128-bit authentication tag binds ciphertext integrity to the key
 * - 32-byte key loaded from `WORKSPACE_SECRETS_KEY` env var (hex-encoded)
 *
 * Threat model: a read of the Convex table (or filesystem) without the env
 * key yields only ciphertext. Tampering changes the auth tag and decrypt
 * throws. Key rotation is supported by re-encrypting under a new key and
 * updating the env var atomically.
 *
 * This module is intentionally tiny and dependency-free — it is safe to
 * call from any boundary (Convex action, backend route, build pipeline)
 * that needs to persist or read a user secret.
 *
 * See `.settings/features/feature-workspace-encrypt.md` for the Credential
 * Vault section that drives this module.
 */
import crypto from 'crypto';

const ALGO = 'aes-256-gcm';
const IV_BYTES = 12; // 96-bit — NIST SP 800-38D recommendation for GCM
const KEY_BYTES = 32; // AES-256
const ENV_VAR = 'WORKSPACE_SECRETS_KEY';

/**
 * Resolve the cipher key. Accepts a 32-byte Buffer, a 64-char hex string
 * (preferred), or undefined (falls back to env). Throws if unresolvable so
 * callers cannot silently no-op and persist plaintext.
 */
function resolveKey(key) {
  const material = key ?? process.env[ENV_VAR];
  if (!material) {
    throw new Error(
      `secretsCipher: ${ENV_VAR} env var is required (32-byte hex). ` +
      `Refusing to encrypt/decrypt without a key.`,
    );
  }
  if (Buffer.isBuffer(material)) {
    if (material.length !== KEY_BYTES) {
      throw new Error(`secretsCipher: key must be ${KEY_BYTES} bytes, got ${material.length}`);
    }
    return material;
  }
  if (typeof material === 'string') {
    // Accept hex-encoded only. Plain UTF-8 strings would silently yield a
    // different derivation under rotation — fail loudly instead.
    if (!/^[0-9a-fA-F]+$/.test(material)) {
      throw new Error(`secretsCipher: ${ENV_VAR} must be hex-encoded`);
    }
    const buf = Buffer.from(material, 'hex');
    if (buf.length !== KEY_BYTES) {
      throw new Error(`secretsCipher: key must decode to ${KEY_BYTES} bytes, got ${buf.length}`);
    }
    return buf;
  }
  throw new Error('secretsCipher: key must be a Buffer or hex string');
}

/**
 * Encrypt `plaintext` under `key` (or the env key if omitted).
 * @param {string} plaintext
 * @param {Buffer|string} [key]
 * @returns {{ciphertext: string, iv: string, authTag: string}} base64-encoded components
 */
export function encryptSecret(plaintext, key) {
  if (typeof plaintext !== 'string') {
    throw new TypeError('secretsCipher.encryptSecret: plaintext must be a string');
  }
  const k = resolveKey(key);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, k, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: ct.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

/**
 * Decrypt a record produced by `encryptSecret`. Throws on auth-tag
 * verification failure (wrong key or tampered ciphertext).
 * @param {{ciphertext: string, iv: string, authTag: string}} record
 * @param {Buffer|string} [key]
 * @returns {string} plaintext
 */
export function decryptSecret(record, key) {
  if (!record || typeof record !== 'object') {
    throw new TypeError('secretsCipher.decryptSecret: record is required');
  }
  const { ciphertext, iv, authTag } = record;
  if (typeof ciphertext !== 'string' || typeof iv !== 'string' || typeof authTag !== 'string') {
    throw new TypeError('secretsCipher.decryptSecret: record must include base64 ciphertext, iv, authTag');
  }
  const k = resolveKey(key);
  const decipher = crypto.createDecipheriv(ALGO, k, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(authTag, 'base64'));
  const pt = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]);
  return pt.toString('utf-8');
}

/**
 * Convenience: generate a random 32-byte key as a hex string suitable for
 * setting in `WORKSPACE_SECRETS_KEY`. Not called at runtime — exported for
 * ops scripts and tests.
 */
export function generateKey() {
  return crypto.randomBytes(KEY_BYTES).toString('hex');
}
