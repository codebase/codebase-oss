/**
 * Per-app capability token for the /app-api proxy.
 *
 * The proxy at /app-api/:appId/* fronts each generated app's TrailBase
 * database. The appId is NOT a secret — it appears in every /preview/<id>/
 * URL and in the app's client JS — so on its own it can't gate access, which
 * let anyone dump or tamper with every app's data by enumerating appIds.
 *
 * We derive a deterministic per-app token = HMAC(appId), keyed by the server
 * session secret, inject it into the preview page's fetch shim so the app's
 * own requests carry it transparently (no generated-code change, works for
 * existing apps), and require it on the proxy. A stranger who only knows the
 * appId — without loading that specific app's preview to obtain its token —
 * can no longer reach its backend, which kills the cross-tenant mass breach.
 */
import crypto from 'crypto';

function secret() {
  return process.env.SESSION_SECRET
    || process.env.NEXTAUTH_SECRET
    || process.env.AUTH_SECRET
    || 'codebase-session-secret-change-me'; // dev fallback; prod always sets a real one
}

/** Deterministic capability token for an app. */
export function appApiToken(appId) {
  return crypto.createHmac('sha256', secret()).update(`app-api:v1:${appId}`).digest('base64url');
}

/** Constant-time check that `token` is the valid capability token for `appId`. */
export function verifyAppApiToken(appId, token) {
  if (!appId || !token) return false;
  const a = Buffer.from(String(token));
  const b = Buffer.from(appApiToken(appId));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
