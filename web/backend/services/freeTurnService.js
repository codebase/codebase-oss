/**
 * Free Build Service — anonymous user gating.
 *
 * Anonymous visitors get ONE complete build end-to-end before sign-in is
 * required (see feature-first-build-free). There is no per-turn anonymous
 * pool: credits are the only currency (audit §4), and anonymous builds are
 * bounded by this single-build gate.
 */

import { convexQuery, convexMutation } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('FreeTurnService');

// Lazy-load the Convex INTERNAL function references. anonymousTurns is
// internal-only (launch T0.2): the identifier is derived server-side from the
// verified connection and must never be callable from a browser.
let _api = null;
async function getApi() {
  if (!_api) {
    try { _api = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; } catch { /* not generated yet */ }
  }
  return _api;
}

// ─── Build-level helpers (first-build-free) ────────────────────────

/**
 * Called once at build-start. Lets the anon through if they haven't yet
 * completed a full build (and haven't blown the failure cap). Returns
 * `{ allowed, reason }` — reason is one of:
 *   "first-build"                — allowed, this is their free attempt
 *   "first-build-consumed"       — already used the free slot, must sign in
 *   "too-many-failures"          — blown the 3-failure cap, must sign in
 *   "build-already-in-progress"  — another build is in-flight for this
 *                                  identifier; blocks the concurrent-tab
 *                                  race that previously let one anon
 *                                  consume N free builds in parallel
 *   "ip-daily-cap"               — this network already spent its free
 *                                  builds for the UTC day on other
 *                                  anonymous identities
 *   "convex-unavailable"         — Convex is down; the caller refuses the
 *                                  anonymous build (fail closed)
 */
export async function canStartBuild(identifier, { ipDayIdentifier, ipDayLimit } = {}) {
  try {
    const api = await getApi();
    if (api) {
      const result = await convexMutation(api.anonymousTurns.canStartBuild, {
        identifier,
        ...(ipDayIdentifier ? { ipDayIdentifier, ipDayLimit } : {}),
      });
      if (result) return result;
    }
    return { allowed: true, reason: 'convex-unavailable' };
  } catch (err) {
    log.warn('canStartBuild failed, allowing build', { error: err.message });
    return { allowed: true, reason: 'convex-unavailable' };
  }
}

/** Called when a build completes successfully. Sets firstBuildCompletedAt. */
export async function markBuildDone(identifier) {
  try {
    const api = await getApi();
    if (api) {
      await convexMutation(api.anonymousTurns.markBuildCompleted, { identifier });
    }
  } catch (err) {
    log.warn('markBuildDone failed', { error: err.message });
  }
}

/** Called when a build fails / aborts. Increments failedBuildAttempts. */
export async function markBuildFailed(identifier) {
  try {
    const api = await getApi();
    if (api) {
      await convexMutation(api.anonymousTurns.markBuildFailed, { identifier });
    }
  } catch (err) {
    log.warn('markBuildFailed failed', { error: err.message });
  }
}

/**
 * Query: is this anon already past their first build? Used by
 * download / deploy / publish endpoints to gate.
 * Returns true if they must sign in, false otherwise (or if Convex is
 * unavailable — lenient by design).
 */
export async function isPostFirstBuild(identifier) {
  try {
    const api = await getApi();
    if (api) {
      const state = await convexQuery(api.anonymousTurns.getBuildState, { identifier });
      return !!state?.firstBuildCompleted;
    }
    return false;
  } catch {
    return false;
  }
}

