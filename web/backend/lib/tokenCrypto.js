/**
 * AES-256-GCM at-rest encryption for OAuth tokens stored in Convex.
 *
 * Format: base64(iv):base64(authTag):base64(ciphertext)
 * Key:    32 bytes, sourced from DEPLOY_ENCRYPTION_KEY (base64).
 *
 * The backend is the only process that holds the key — Convex stores
 * the ciphertext as an opaque string so the schema validator can stay
 * simple. Rotating the key requires re-encrypting every stored token;
 * document that procedure before shipping a rotation.
 *
 * Reference: .settings/features/feature-one-click-deploy.md §"Data Model"
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from './env.js';

const ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;

function loadKey() {
  const raw = process.env.DEPLOY_ENCRYPTION_KEY || env.DEPLOY_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      'DEPLOY_ENCRYPTION_KEY is not set — required to encrypt/decrypt deploy OAuth tokens. ' +
      'Generate with: openssl rand -base64 32',
    );
  }
  const buf = Buffer.from(raw, 'base64');
  if (buf.length !== KEY_BYTES) {
    throw new Error(
      `DEPLOY_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes (got ${buf.length}). ` +
      'Generate with: openssl rand -base64 32',
    );
  }
  return buf;
}

/**
 * Encrypt a plaintext string for storage. Fresh IV per call so two
 * encryptions of the same plaintext produce different ciphertext.
 *
 * @param {string} plaintext
 * @returns {string} Serialized "iv:tag:ciphertext" triple (all base64).
 */
export function encrypt(plaintext) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error('tokenCrypto.encrypt: plaintext must be a non-empty string');
  }
  const key = loadKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypt a blob produced by encrypt(). Throws on tamper, wrong key, or
 * malformed input — callers should treat any throw as "the user needs
 * to reconnect this provider" rather than trying to recover the value.
 *
 * @param {string} blob
 * @returns {string} Original plaintext.
 */
export function decrypt(blob) {
  if (typeof blob !== 'string') {
    throw new Error('tokenCrypto.decrypt: input must be a string');
  }
  const parts = blob.split(':');
  if (parts.length !== 3) {
    throw new Error('tokenCrypto.decrypt: malformed input (expected iv:tag:ciphertext)');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const key = loadKey();
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ct = Buffer.from(ctB64, 'base64');
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
  return decrypted.toString('utf8');
}
