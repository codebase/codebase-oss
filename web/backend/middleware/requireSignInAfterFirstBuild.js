/**
 * Express middleware — gate download / deploy / publish / etc. for
 * anonymous visitors who have already consumed their free first build.
 *
 * Identifies "anonymous" caller as either:
 *   - No verified auth identity or userId in req.body / req.query / req.params, OR
 *   - userId that starts with "anon_" or equals "anonymous"
 *
 * For anonymous callers, looks up isPostFirstBuild() for the server-signed
 * anonymous cookie (the same key the build gate uses). If they already have a
 * firstBuildCompletedAt — or present no valid cookie, so their build state is
 * unknowable — 401s with errorType=auth_required so the client can pop the
 * sign-in modal.
 *
 * Feature flags:
 *   FEATURE_FIRST_BUILD_FREE=false   bypasses the gate entirely (rollout).
 *   ALLOW_ANONYMOUS_EXPORT=true      exempts the `download` action only, so a
 *                                    NOTE: for an anonymous caller the export
 *                                    route never reaches this middleware —
 *                                    `exportAuth` in routes/projects.js owns
 *                                    that decision. This branch still covers a
 *                                    signed-in caller past their free build.
 *                                    non-production deployment can pull the
 *                                    generated project ZIP without an account.
 *                                    Scaffold work needs to inspect what the
 *                                    model actually produced, and on dev every
 *                                    tester is anonymous. Deliberately narrow:
 *                                    it never opens deploy/publish, and it is
 *                                    ignored in production so the paywall
 *                                    cannot be disabled by a stray env var.
 */

import { isPostFirstBuild } from '../services/freeTurnService.js';
import { isProd, flag } from '../lib/env.js';
import { anonymousBuildIdentifier } from '../lib/anonymousBuildIdentity.js';
import { readAnonCookie } from '../lib/anonymousCookie.js';

function isAnonymousUserId(userId) {
  if (!userId) return true;
  if (userId === 'anonymous') return true;
  if (typeof userId === 'string' && userId.startsWith('anon_')) return true;
  return false;
}

function pickUserId(req) {
  return (
    req.auth?.sub ||
    req.body?.userId ||
    req.query?.userId ||
    req.params?.userId ||
    null
  );
}

/**
 * @param {{ action?: string }} [opts] - Optional label for the 401 message.
 */
export function requireSignInAfterFirstBuild(opts = {}) {
  const action = opts.action || 'continue';
  return async (req, res, next) => {
    if (process.env.FEATURE_FIRST_BUILD_FREE === 'false') return next();
    // Non-production only, download only. See the flag notes above.
    if (action === 'download' && !isProd && flag('ALLOW_ANONYMOUS_EXPORT')) return next();

    const userId = pickUserId(req);
    if (!isAnonymousUserId(userId)) return next();

    // Anonymous caller — check whether this browser has burned its free build.
    // The browser-chosen anon_* id cannot answer that (anyone can pick a fresh
    // one); only the signed cookie can. Without it, ask for sign-in.
    const identifier = anonymousBuildIdentifier(readAnonCookie(req));
    let postFirstBuild = !identifier;
    try {
      if (identifier) postFirstBuild = await isPostFirstBuild(identifier);
    } catch {
      // Convex unavailable — lenient, let it through.
      return next();
    }

    if (!postFirstBuild) return next();

    return res.status(401).json({
      success: false,
      errorType: 'auth_required',
      message: `Sign in to ${action}. You've used your free first build — create an account to keep going.`,
    });
  };
}
