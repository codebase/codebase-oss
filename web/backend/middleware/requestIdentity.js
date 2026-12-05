/**
 * Cheap caller identity for the rate limiters that run BEFORE route auth.
 *
 * The /api/ limiters are mounted in app.js ahead of every router, so
 * req.auth is never set when they run and every signed-in user was bucketed
 * as an anonymous IP (20/min, shared with everyone behind the same NAT).
 *
 * This resolves the same credentials requireAuthOrSession accepts, with the
 * same verifiers (HS256 bearer JWT, NextAuth session cookie, wallet session
 * cookie) and no database call. It only ever LABELS the request for
 * bucketing; it grants nothing. Route auth still runs and still decides
 * access. A missing or invalid credential leaves the request anonymous.
 */
import { getSessionExternalId, verifyJWT } from '../routes/oauth.js';

export function createRateLimitIdentityResolver({
  verifyToken = verifyJWT,
  sessionIdentity = getSessionExternalId,
} = {}) {
  return async function resolveRateLimitIdentity(req, _res, next) {
    try {
      const authHeader = String(req.headers?.authorization || '');
      const xApiKey = req.headers?.['x-api-key'];
      let sub = null;
      if (authHeader.startsWith('Bearer ') || xApiKey) {
        const token = authHeader.startsWith('Bearer ')
          ? authHeader.slice('Bearer '.length).trim()
          : String(xApiKey);
        sub = verifyToken(token)?.sub || null;
      } else if (req.headers?.cookie) {
        sub = await sessionIdentity(req);
      }
      if (sub) req.rateLimitIdentity = { sub: String(sub) };
    } catch {
      // Unverifiable credentials simply stay anonymous for bucketing.
    }
    next();
  };
}

export const resolveRateLimitIdentity = createRateLimitIdentityResolver();
