/**
 * Envelope encryption for project secrets (user-supplied API keys,
 * OAuth client IDs, webhook signing keys, etc.).
 *
 * Three-layer key hierarchy:
 *
 *   1. MASTER_KEK   — 32-byte AES-256 key in process.env.SECRETS_MASTER_KEK
 *                     (base64). Never persisted to disk or DB. Rotation =
 *                     re-wrap every per-project DEK, see runbooks.
 *
 *   2. Per-project DEK (Data Encryption Key) — 32-byte AES-256 key
 *                     generated when a project first stores a secret.
 *                     Persisted as ciphertext (wrapped by MASTER_KEK)
 *                     in the projectKeys Convex table.
 *
 *   3. Per-secret value — encrypted with the project's DEK. Persisted
 *                     in the projectSecrets Convex table.
 *
 * Why envelope: rotating the master KEK only requires re-wrapping
 * N DEKs (one per project), not re-encrypting M×N secret values. A
 * leaked DEK only exposes one project's secrets. The pattern is
 * recognized by SOC2/ISO27001 auditors out of the box.
 *
 * All ciphertexts are AES-256-GCM with a 12-byte random IV and the
 * 16-byte auth tag stored alongside. GCM authenticates the ciphertext;
 * any tampering causes `decrypt` to throw rather than silently return
 * corrupted plaintext.
 *
 * NEVER pass attacker-controllable input as the AAD (none of the
 * helpers below use AAD; if you add it, document the threat model).
 */
import { randomBytes, createCipheriv, createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';

const ALG = 'aes-256-gcm';
const KEY_BYTES = 32; // AES-256
const IV_BYTES = 12;  // GCM-recommended
const TAG_BYTES = 16; // GCM auth tag

/**
 * Wire format for any AES-256-GCM ciphertext we persist or pass around.
 * All three fields are base64-encoded strings so the payload is JSON-safe
 * and copy-paste-able between Convex rows, logs (with values redacted),
 * and API responses (only when the caller is authorized to see them).
 */
export type Sealed = {
  ciphertext: string;
  iv: string;
  tag: string;
};

/* ─── master KEK ─────────────────────────────────────────────────── */

let cachedMasterKey: Buffer | null = null;

/**
 * Read the master key encryption key from process.env exactly once and
 * cache it. We deliberately do NOT export the raw bytes — only the
 * wrap/unwrap helpers below use it.
 */
function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;
  const b64 = process.env.SECRETS_MASTER_KEK;
  if (!b64) {
    throw new Error(
      'SECRETS_MASTER_KEK env var is not set. Generate one with: ' +
        '`node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'base64\'))"` ' +
        'and add it to your secrets store. NEVER commit this value.',
    );
  }
  const key = Buffer.from(b64, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error(`SECRETS_MASTER_KEK must be ${KEY_BYTES} bytes (base64-encoded). Got ${key.length}.`);
  }
  cachedMasterKey = key;
  return key;
}

/** Test-only: clear the cached master key so tests can mutate env mid-run. */
export function _resetMasterKeyCacheForTests(): void {
  cachedMasterKey = null;
}

/* ─── DEK lifecycle ──────────────────────────────────────────────── */

/** Generate a fresh 32-byte data encryption key. */
export function generateDek(): Buffer {
  return randomBytes(KEY_BYTES);
}

/** Wrap a DEK with the master KEK so it can be stored at rest. */
export function wrapDek(dek: Buffer): Sealed {
  if (dek.length !== KEY_BYTES) {
    throw new Error(`DEK must be ${KEY_BYTES} bytes, got ${dek.length}`);
  }
  return sealWithKey(dek, getMasterKey());
}

/** Unwrap a stored DEK using the master KEK. Throws on tampered input. */
export function unwrapDek(wrapped: Sealed): Buffer {
  const dek = openWithKey(wrapped, getMasterKey());
  if (dek.length !== KEY_BYTES) {
    throw new Error(`Unwrapped DEK is the wrong length (${dek.length}). DB corruption or wrong master KEK.`);
  }
  return dek;
}

/* ─── value encryption ───────────────────────────────────────────── */

/** Encrypt a secret value (UTF-8 string) under a project's DEK. */
export function encryptValue(plaintext: string, dek: Buffer): Sealed {
  if (typeof plaintext !== 'string') {
    throw new Error('encryptValue: plaintext must be a string');
  }
  return sealWithKey(Buffer.from(plaintext, 'utf8'), dek);
}

/** Decrypt a secret value under a project's DEK. Throws on tampered input. */
export function decryptValue(sealed: Sealed, dek: Buffer): string {
  return openWithKey(sealed, dek).toString('utf8');
}

/* ─── primitives ─────────────────────────────────────────────────── */

function sealWithKey(plaintext: Buffer, key: Buffer): Sealed {
  if (key.length !== KEY_BYTES) {
    throw new Error(`key must be ${KEY_BYTES} bytes, got ${key.length}`);
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALG, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  if (tag.length !== TAG_BYTES) {
    // Defensive: node always returns 16 bytes for GCM, but if a future
    // node release changes this, we want to fail loudly rather than
    // silently produce truncated tags.
    throw new Error(`Unexpected GCM tag length: ${tag.length}`);
  }
  return {
    ciphertext: ct.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

function openWithKey(sealed: Sealed, key: Buffer): Buffer {
  if (key.length !== KEY_BYTES) {
    throw new Error(`key must be ${KEY_BYTES} bytes, got ${key.length}`);
  }
  const iv = Buffer.from(sealed.iv, 'base64');
  const tag = Buffer.from(sealed.tag, 'base64');
  const ct = Buffer.from(sealed.ciphertext, 'base64');
  if (iv.length !== IV_BYTES) throw new Error(`bad IV length: ${iv.length}`);
  if (tag.length !== TAG_BYTES) throw new Error(`bad tag length: ${tag.length}`);
  const decipher = createDecipheriv(ALG, key, iv);
  decipher.setAuthTag(tag);
  // .final() throws if the auth tag fails, so a thrown error here means
  // either tampered ciphertext or the wrong key.
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

/* ─── safety helpers ─────────────────────────────────────────────── */

/**
 * Constant-time compare two buffers. Use when comparing two pieces of
 * sensitive material (e.g. checking whether a user-supplied API key
 * matches the one we have on file) — never use `===` for this.
 */
export function constantTimeEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Produce a short, non-reversible fingerprint of a secret value for
 * display ("****abc1") and log correlation. The fingerprint is the last
 * 6 base64 chars of a SHA-256 of the value, prefixed with "…". Cannot
 * be brute-forced for long random keys; for short, low-entropy values
 * a determined attacker could reverse it — never use this for security
 * decisions, only for human-readable display.
 */
export function fingerprint(value: string): string {
  const h = createHash('sha256').update(value, 'utf8').digest('base64url');
  return '…' + h.slice(-6);
}
