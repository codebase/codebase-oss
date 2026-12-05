/**
 * Server-issued anonymous identity: an HttpOnly cookie carrying a random id
 * and an HMAC over it.
 *
 * The browser's anon_* id is chosen by the browser, so it can label a session
 * for display but can never be an entitlement or ownership key: rotating it
 * used to mint a fresh free build (launch T0.2) and let any anonymous caller
 * reattach to any anonymous session whose id it learned. This cookie is
 * minted by the backend (on the first WebSocket upgrade, see ws/handler.js),
 * cannot be read by page script, and cannot be forged without the secret.
 *
 * Clearing cookies still yields a new identity — that is inherent to
 * anonymous use — which is why the free build is ALSO capped per client IP
 * per day (lib/anonymousBuildIdentity.js).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getSessionSecret } from './walletSession.js';

export const ANON_COOKIE_NAME = 'cb_anon';
const VERSION = 'v1';
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

let cachedKey = null;
let cachedFrom = null;

function signingKey() {
  const explicit = process.env.ANON_COOKIE_SECRET;
  const base = explicit || getSessionSecret();
  if (cachedKey && cachedFrom === base) return cachedKey;
  // Derive a purpose-bound key so this cookie's MAC can never be replayed as
  // (or confused with) a session-cookie MAC made from the same base secret.
  cachedKey = explicit ? Buffer.from(explicit) : createHmac('sha256', base).update('codebase:anon-cookie:v1').digest();
  cachedFrom = base;
  return cachedKey;
}

function sign(id) {
  return createHmac('sha256', signingKey()).update(`${VERSION}.${id}`).digest('base64url');
}

export function createAnonCookieValue(id = randomBytes(16).toString('base64url')) {
  return `${VERSION}.${id}.${sign(id)}`;
}

/** The verified anonymous id in a cookie value, or null. */
export function verifyAnonCookieValue(value) {
  if (typeof value !== 'string' || value.length > 128) return null;
  const [version, id, signature, extra] = value.split('.');
  if (extra !== undefined || version !== VERSION || !ID_PATTERN.test(id || '') || !signature) return null;
  const expected = Buffer.from(sign(id));
  const presented = Buffer.from(signature);
  if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) return null;
  return id;
}

function cookieValueFrom(req) {
  const header = req?.headers?.cookie;
  if (!header || typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== ANON_COOKIE_NAME) continue;
    try { return decodeURIComponent(part.slice(eq + 1).trim()); } catch { return null; }
  }
  return null;
}

/** Verified anonymous id from a request (Express or raw upgrade), or null. */
export function readAnonCookie(req) {
  return verifyAnonCookieValue(cookieValueFrom(req));
}

export function serializeAnonCookie(value, { secure = process.env.NODE_ENV === 'production' } = {}) {
  return [
    `${ANON_COOKIE_NAME}=${value}`,
    'Path=/',
    `Max-Age=${MAX_AGE_SECONDS}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/**
 * Make sure `req` carries a verified anonymous id. Returns the Set-Cookie
 * header to send when one had to be minted, else null. The id is stashed on
 * req.anonCookieId either way.
 */
export function ensureAnonCookie(req, options = {}) {
  const existing = readAnonCookie(req);
  if (existing) {
    req.anonCookieId = existing;
    return null;
  }
  const id = randomBytes(16).toString('base64url');
  req.anonCookieId = id;
  return serializeAnonCookie(createAnonCookieValue(id), options);
}

/**
 * Non-reversible fingerprint of an anonymous id, stored on sessions to bind
 * them to the browser that created them. Never the raw id: session metadata
 * is written to disk and must not double as the cookie.
 */
export function anonBinding(anonCookieId) {
  if (!anonCookieId) return null;
  return createHash('sha256').update(`codebase:anon-binding:${anonCookieId}`).digest('hex').slice(0, 32);
}
