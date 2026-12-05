/**
 * Server-Side Convex Client — wrapper for Express backend → Convex communication.
 *
 * Provides:
 * - Lazy client initialization with retry
 * - Structured error handling with classification
 * - Query/mutation helpers with automatic retry on transient failures
 * - Connection health checking
 *
 * Usage:
 *   import { convexQuery, convexMutation, isConvexAvailable } from '../lib/convexClient.js';
 *   const sessions = await convexQuery(internal.sessions.listByUser, { userId });
 *   await convexMutation(internal.sessions.update, { sessionId, state: 'running' });
 */
import { ConvexHttpClient } from 'convex/browser';
import { createLogger } from './logger.js';
import { captureError } from './sentry.js';
import { env } from './env.js';

const log = createLogger('ConvexClient');

let client = null;

// ─── Configuration ────────────────────────────────────────────────────

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 200;
const HEALTH_CHECK_INTERVAL_MS = 60_000; // 1 min

let lastHealthCheck = 0;
let lastHealthStatus = false;

// ─── Client Initialization ────────────────────────────────────────────

function createClient(url, adminKey, label) {
  if (!url) {
    log.warn(`No ${label} URL configured — Convex operations will be no-ops`);
    return null;
  }

  try {
    const nextClient = new ConvexHttpClient(url);

    // Admin auth enables calling `internal.*` functions from the backend.
    // Without this, any call to an internalMutation/internalQuery will be
    // rejected by the Convex backend as unauthorized.
    if (adminKey) {
      nextClient.setAdminAuth(adminKey);
      log.info(`${label} client initialized with admin auth`, { url });
    } else {
      log.info(`${label} client initialized (no admin key — internal functions unavailable)`, { url });
    }

    return nextClient;
  } catch (err) {
    log.error(`Failed to initialize ${label} client`, { error: err.message });
    return null;
  }
}

function getClient() {
  if (client) return client;

  const url = env.CONVEX_SELF_HOSTED_URL
    || env.NEXT_PUBLIC_CONVEX_URL
    || env.CONVEX_URL;

  client = createClient(url, env.CONVEX_SELF_HOSTED_ADMIN_KEY, 'Convex');
  return client;
}

// ─── Error Classification ─────────────────────────────────────────────

/**
 * Classify an error as transient (retry-worthy) or permanent.
 */
function isTransientError(err) {
  const msg = err.message || '';
  // Network issues, timeouts, server overload
  if (msg.includes('ECONNREFUSED')) return true;
  if (msg.includes('ECONNRESET')) return true;
  if (msg.includes('ETIMEDOUT')) return true;
  if (msg.includes('timeout')) return true;
  if (msg.includes('503')) return true;
  if (msg.includes('429')) return true;
  if (msg.includes('overloaded')) return true;
  return false;
}

// ─── Retry Wrapper ────────────────────────────────────────────────────

async function withRetry(operation, label) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (!isTransientError(err) || attempt === MAX_RETRIES) {
        log.error(`${label} failed (attempt ${attempt}/${MAX_RETRIES})`, {
          error: err.message,
          transient: isTransientError(err),
        });
        captureError(err, {
          convex_operation: label,
          attempts: attempt,
          transient: isTransientError(err),
          surface: 'convex_client',
        });
        throw err;
      }
      const delay = RETRY_DELAY_MS * Math.pow(2, attempt - 1); // Exponential backoff
      log.warn(`${label} transient error, retrying in ${delay}ms (attempt ${attempt})`, {
        error: err.message,
      });
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastError;
}

// ─── Public API ───────────────────────────────────────────────────────

/**
 * Execute a Convex query with retry.
 * @param {any} queryFn - Convex query function reference (api.module.function)
 * @param {object} args - Query arguments
 * @returns {Promise<any>} Query result
 */
export async function convexQuery(queryFn, args = {}) {
  const c = getClient();
  if (!c) return null;

  return withRetry(
    () => c.query(queryFn, args),
    'query'
  );
}

/**
 * Execute a Convex mutation with retry.
 * @param {any} mutationFn - Convex mutation function reference (api.module.function)
 * @param {object} args - Mutation arguments
 * @returns {Promise<any>} Mutation result
 */
export async function convexMutation(mutationFn, args = {}) {
  const c = getClient();
  if (!c) return null;

  return withRetry(
    () => c.mutation(mutationFn, args),
    'mutation'
  );
}

// ─── Acting-as (impersonation) clients ────────────────────────────────
//
// User-scoped Convex functions now derive the caller from
// ctx.auth.getUserIdentity(). When the backend calls such a function on a
// user's behalf (build pipeline, webhooks resolved to a user), it must present
// that user's identity — not just the admin key. Convex's
// setAdminAuth(adminKey, { subject, issuer }) stamps the identity onto the call
// without a JWT round-trip, so getUserIdentity() inside the function returns the
// user. The issuer mirrors the JWT bridge (web/convex/auth.config.ts) so an
// impersonated identity looks identical to a browser-token one.
const CONVEX_AUTH_ISSUER = process.env.CONVEX_AUTH_ISSUER || 'https://codebase.design';

function createActingClient(externalId) {
  const url = env.CONVEX_SELF_HOSTED_URL || env.NEXT_PUBLIC_CONVEX_URL || env.CONVEX_URL;
  const adminKey = env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  if (!url || !adminKey) {
    log.warn('Acting-as Convex call requested but URL/admin key not configured — no-op');
    return null;
  }
  const c = new ConvexHttpClient(url);
  c.setAdminAuth(adminKey, { subject: externalId, issuer: CONVEX_AUTH_ISSUER });
  return c;
}

/**
 * Run a mutation AS the given user (externalId). The function sees this user as
 * ctx.auth.getUserIdentity().subject. Use whenever the backend writes a
 * user-owned document on that user's behalf.
 */
export async function convexMutationAs(externalId, mutationFn, args = {}) {
  if (!externalId) throw new Error('convexMutationAs: externalId is required');
  const c = createActingClient(externalId);
  if (!c) return null;
  return withRetry(() => c.mutation(mutationFn, args), 'mutation(as)');
}

/** Run a query AS the given user (externalId). See convexMutationAs. */
export async function convexQueryAs(externalId, queryFn, args = {}) {
  if (!externalId) throw new Error('convexQueryAs: externalId is required');
  const c = createActingClient(externalId);
  if (!c) return null;
  return withRetry(() => c.query(queryFn, args), 'query(as)');
}

/**
 * Execute a Convex action with retry.
 * @param {any} actionFn - Convex action function reference
 * @param {object} args - Action arguments
 * @returns {Promise<any>} Action result
 */
export async function convexAction(actionFn, args = {}) {
  const c = getClient();
  if (!c) return null;

  return withRetry(
    () => c.action(actionFn, args),
    'action'
  );
}

// There is one Convex deployment. These names remain so callers written
// against the former public-content split keep compiling; they are the
// primary helpers.
export const convexPublicQuery = convexQuery;
export const convexPublicMutation = convexMutation;
export const convexPublicAction = convexAction;

/**
 * Check if Convex is available and responding.
 * Caches result for HEALTH_CHECK_INTERVAL_MS.
 *
 * Returns `{ available: true, latencyMs }` on a live probe, `{ available: true, cached: true }`
 * when returning a cached result, or `{ available: false, reason }` when no client is
 * configured or the probe fails. `latencyMs` is populated only on live probes.
 *
 * @returns {Promise<{ available: boolean, latencyMs?: number, cached?: boolean, reason?: string }>}
 */
export async function isConvexAvailable() {
  const now = Date.now();
  if (now - lastHealthCheck < HEALTH_CHECK_INTERVAL_MS) {
    return { available: lastHealthStatus, cached: true };
  }

  const c = getClient();
  if (!c) {
    lastHealthStatus = false;
    lastHealthCheck = now;
    return { available: false, reason: 'No client configured' };
  }

  const start = Date.now();
  try {
    // Simple query to verify connectivity. Use a typed reference instead of
    // the legacy 'module:function' string format so typos fail at import time
    // rather than runtime. Dynamic import is fine here — the health check
    // runs at most once per minute, so the import cost is trivial, and the
    // variable-typed path prevents tsc's bundler resolution from pulling the
    // convex source tree into the backend program.
    const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
    if (!mod?.api?.plans?.list) {
      throw new Error('Convex API module not available');
    }
    await c.query(mod.api.plans.list, {});
    const latencyMs = Date.now() - start;
    lastHealthStatus = true;
    lastHealthCheck = now;
    return { available: true, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - start;
    lastHealthStatus = false;
    lastHealthCheck = now;
    log.warn('Convex health check failed', { error: err.message, latencyMs });
    return { available: false, latencyMs, error: err.message };
  }
}

/**
 * Get the raw Convex client (for advanced usage).
 * Prefer convexQuery/convexMutation for most operations.
 */
export function getRawClient() {
  return getClient();
}

export default {
  convexQuery,
  convexMutation,
  convexAction,
  convexPublicQuery,
  convexPublicMutation,
  convexPublicAction,
  isConvexAvailable,
};
