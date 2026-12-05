/**
 * Q-55: Share Token Generation & Validation
 *
 * HMAC-SHA256 tokens for workspace session sharing. The raw token
 * appears only in the share URL; the backend stores a SHA-256 hash
 * in Convex for revocation lookups.
 *
 * Token format: base64url(HMAC-SHA256(secret, payload))
 * Payload: workspaceId|sessionId|role|expiresAt
 */
import { createHmac, createHash, randomBytes } from 'crypto';
import { env } from './env.js';
import { safeEqual } from './safeCompare.js';

const SECRET = env.SHARE_TOKEN_SECRET || randomBytes(32).toString('hex');

/**
 * Generate a share token for a workspace session.
 * @param {{ workspaceId: string, sessionId: string, role: string, expiresAt?: number }} opts
 * @returns {{ token: string, tokenHash: string }}
 */
export function generateShareToken({ workspaceId, sessionId, role, expiresAt }) {
  const payload = [workspaceId, sessionId, role, expiresAt ?? 0].join('|');
  const token = createHmac('sha256', SECRET)
    .update(payload)
    .digest('base64url');

  // We store the hash, never the raw token
  const tokenHash = createHash('sha256').update(token).digest('hex');

  return { token, tokenHash };
}

/**
 * Validate a share token by recomputing the HMAC and checking the hash.
 * @param {string} token - Raw token from the URL
 * @param {{ workspaceId: string, sessionId: string, role: string, expiresAt?: number }} expected
 * @returns {boolean}
 */
export function validateShareToken(token, { workspaceId, sessionId, role, expiresAt }) {
  const payload = [workspaceId, sessionId, role, expiresAt ?? 0].join('|');
  const expected = createHmac('sha256', SECRET)
    .update(payload)
    .digest('base64url');
  return safeEqual(token, expected);
}

/**
 * Hash a raw token for Convex lookup (revocation check).
 * @param {string} token
 * @returns {string}
 */
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
