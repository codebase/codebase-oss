/**
 * Wallet (SIWE) session cookie — mint and verify.
 *
 * Wallet-authed users (e.g. the Base builder) hold our own HMAC-signed
 * `codebase-session` cookie instead of a NextAuth JWT. Both routes/auth.js
 * (which issues it) and routes/oauth.js (which accepts it as a first-class
 * session in getSessionExternalId) need this logic, and auth.js already imports
 * from oauth.js — so it lives here to avoid an import cycle between them.
 */
import { createHmac, timingSafeEqual } from 'crypto';

export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export function getSessionSecret() {
  const secret = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (secret) return secret;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET, NEXTAUTH_SECRET, or AUTH_SECRET must be set in production');
  }
  return 'codebase-session-secret-change-me';
}

/** Create a signed wallet session token. */
export function createSessionToken(userId, walletAddress) {
  const now = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    userId,
    walletAddress,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  });
  const signature = createHmac('sha256', getSessionSecret()).update(payload).digest('hex');
  return Buffer.from(`${payload}.${signature}`).toString('base64url');
}

/**
 * Verify a wallet session token. Returns the decoded payload
 * ({ userId, walletAddress, iat, exp }) or null if missing, tampered,
 * malformed, or expired.
 */
export function verifySessionToken(token) {
  if (!token) return null;
  try {
    const raw = Buffer.from(token, 'base64url').toString();
    const lastDot = raw.lastIndexOf('.');
    if (lastDot === -1) return null;
    const payloadStr = raw.slice(0, lastDot);
    const signature = raw.slice(lastDot + 1);
    const expected = createHmac('sha256', getSessionSecret()).update(payloadStr).digest('hex');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
    const payload = JSON.parse(payloadStr);
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Resolve the wallet session from anything exposing request headers (an Express
 * req or a raw http upgrade req). Returns { userId, walletAddress } for a valid,
 * non-expired `codebase-session` cookie, else null.
 *
 * This is the seam that lets the wallet cookie act as a first-class session
 * wherever we authenticate — HTTP (getSessionExternalId) and the WS upgrade —
 * not just on the wallet-specific routes. It is our own HMAC-signed cookie, so
 * trusting its userId is exactly as safe as trusting the NextAuth cookie.
 */
export function getWalletSessionUser(req) {
  const cookieHeader = req?.headers?.cookie || '';
  const match = cookieHeader.split(';').map((s) => s.trim()).find((s) => s.startsWith('codebase-session='));
  const rawToken = match ? decodeURIComponent(match.slice('codebase-session='.length)) : null;
  const payload = verifySessionToken(rawToken);
  if (!payload) return null;
  return { userId: payload.userId, walletAddress: payload.walletAddress };
}
