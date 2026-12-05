/**
 * Per-User Rate Limiter — Q-26 + Q-26b (distributed)
 *
 * Token-bucket rate limiter, keyed per (identity, route-family). Identity is
 * the authenticated `userId` when present, otherwise the request's remote IP
 * address (a strictly lower bucket is used for anonymous traffic).
 *
 * Usage:
 *
 *   import { rateLimit } from '../middleware/rateLimit.js';
 *   router.post('/chat/send', rateLimit({ family: 'chat.send' }), handler);
 *
 * Limits are resolved per plan tier — free/starter/builder/pro — with pro's
 * `-1` literal interpreted as "unlimited" (bypass). Anonymous traffic uses
 * the `anon` tier, not the free tier, so logged-out users share a much
 * tighter pool.
 *
 * State is persisted to **Convex** (Q-26b) so the limit survives backend
 * restarts and works across horizontal replicas. Falls back to in-memory
 * token-bucket when Convex is unavailable (fail-open).
 *
 * High-volume limiters (the global /api/ catch-all, build polling) pass
 * `store: 'memory'`: a Convex mutation per API request doubled the latency
 * and write load of every call, and on a single backend box a process-local
 * bucket enforces the same limit.
 */
import { convexMutation } from '../lib/convexClient.js';
import { clientIp } from '../lib/clientIp.js';
import { safeEqual } from '../lib/safeCompare.js';

// Lazy-load generated Convex API — same pattern as adminDashboard.js.
let _api = null;
async function getApi() {
  if (!_api) {
    try { _api = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; }
    catch { /* not generated yet */ }
  }
  return _api;
}

/**
 * Plan-tier → {tokens, refillPerSec, burst} table.
 * `tokens: -1` means unlimited (request always passes).
 *
 * Chosen to be generous relative to realistic human throughput while still
 * blunting runaway loops and scraping. Tuneable by operators via env overrides
 * (see `overrideLimitsFromEnv`).
 */
export const DEFAULT_LIMITS = {
  anon:    { capacity: 20,  refillPerSec: 20 / 60 },   // 20 req/min
  free:    { capacity: 60,  refillPerSec: 60 / 60 },   // 60 req/min
  starter: { capacity: 180, refillPerSec: 180 / 60 },  // 180 req/min
  builder: { capacity: 360, refillPerSec: 360 / 60 },  // 360 req/min
  pro:     { capacity: -1,  refillPerSec: -1 },        // unlimited
};

const COHORT_TIER_FLOOR = {
  founder: 'builder',
  beta: 'builder',
};

export function normalizeRateLimitTier(tier, cohort) {
  const normalizedTier = String(tier || 'free').toLowerCase();
  const normalizedCohort = String(cohort || '').toLowerCase();
  const cohortFloor = COHORT_TIER_FLOOR[normalizedCohort];
  if (!cohortFloor) return normalizedTier;

  const order = ['anon', 'free', 'starter', 'builder', 'pro'];
  const tierIndex = order.indexOf(normalizedTier);
  const floorIndex = order.indexOf(cohortFloor);
  if (tierIndex === -1 || tierIndex < floorIndex) return cohortFloor;
  return normalizedTier;
}

/**
 * In-memory token-bucket store — fallback when Convex is unavailable.
 * Map<string bucketKey, {tokens, updatedAt}>
 * Exposed for tests via `resetBuckets`.
 */
const buckets = new Map();
// Bound the local store: one entry per (identity, family) would otherwise
// grow with every distinct client IP for the life of the process. Map order
// is kept as recency (entries are re-inserted on use) so the oldest go first.
export const MAX_LOCAL_BUCKETS = 100_000;

function storeBucket(key, value) {
  buckets.delete(key);
  buckets.set(key, value);
  while (buckets.size > MAX_LOCAL_BUCKETS) {
    buckets.delete(buckets.keys().next().value);
  }
}

export function resetBuckets() {
  buckets.clear();
}

export function localBucketCount() {
  return buckets.size;
}

/**
 * Local-memory token-bucket check. Deducts 1 token and returns
 * `{allowed, retryAfter, unlimited}`.
 *
 * @param {string} key
 * @param {{capacity:number, refillPerSec:number}} limit
 * @param {number} now ms — injectable clock for tests
 */
export function consume(key, limit, now = Date.now()) {
  if (!limit || limit.capacity === -1) {
    return { allowed: true, retryAfter: 0, unlimited: true };
  }
  const existing = buckets.get(key);
  let tokens;
  if (!existing) {
    tokens = limit.capacity;
  } else {
    const elapsedSec = (now - existing.updatedAt) / 1000;
    tokens = Math.min(limit.capacity, existing.tokens + elapsedSec * limit.refillPerSec);
  }
  if (tokens >= 1) {
    const remaining = tokens - 1;
    storeBucket(key, { tokens: remaining, updatedAt: now });
    return { allowed: true, retryAfter: 0, unlimited: false, remaining };
  }
  storeBucket(key, { tokens, updatedAt: now });
  const deficit = 1 - tokens;
  const retryAfter = limit.refillPerSec > 0
    ? Math.max(1, Math.ceil(deficit / limit.refillPerSec))
    : 1;
  return { allowed: false, retryAfter, unlimited: false, remaining: 0 };
}

/**
 * Distributed token-bucket check via Convex `rateLimits.check` mutation.
 * Returns the same shape as `consume` so the middleware is agnostic.
 *
 * @param {string} key        identity key (e.g. `u:abc123`)
 * @param {string} family     route-family (e.g. `inference.chat`)
 * @param {{capacity:number, refillPerSec:number}} limit
 * @returns {Promise<{allowed:boolean, retryAfter:number, unlimited:boolean}|null>}
 *   null when Convex is unreachable — caller should fall back to local.
 */
async function consumeDistributed(key, family, limit) {
  if (!limit || limit.capacity === -1) {
    return { allowed: true, retryAfter: 0, unlimited: true };
  }
  const internal = await getApi();
  if (!internal?.rateLimits?.check) return null;

  // Translate per-second refill to the window-based model Convex expects.
  // Use a 60s window — matches the per-minute bucket semantics.
  const WINDOW_MS = 60_000;
  const refillPerWindow = limit.refillPerSec * (WINDOW_MS / 1000);

  const result = await convexMutation(internal.rateLimits.check, {
    userId: key,
    scope: family,
    capacity: limit.capacity,
    refillPerWindow,
    windowMs: WINDOW_MS,
  });

  if (!result) return null;

  const retryAfter = result.allowed
    ? 0
    : Math.max(1, Math.ceil((result.retryAfterMs || WINDOW_MS) / 1000));

  return { allowed: result.allowed, retryAfter, unlimited: false };
}

/**
 * Derive an identity key for the bucket.
 * - Authenticated:  `u:<userId>`, tier from req.auth.plan (fall back free).
 *   Before route auth runs, middleware/requestIdentity.js sets
 *   req.rateLimitIdentity from a verified token or session cookie.
 * - Anonymous:      `ip:<remoteIp>`, tier `anon`
 */
export function deriveIdentity(req) {
  const userId = req?.auth?.sub || req?.auth?.userId || req?.user?.id || req?.rateLimitIdentity?.sub;
  if (userId) {
    const tier = normalizeRateLimitTier(
      req?.auth?.plan || req?.auth?.planId || 'free',
      req?.auth?.cohort || req?.auth?.betaCohort,
    );
    return { key: `u:${userId}`, tier };
  }
  // Trusted gateway/service key. This limiter runs before requireApiKey, so
  // req.apiKey isn't set yet — match the static key directly. The builder
  // backend funnels all its traffic through this key, so don't bucket it as one
  // anonymous IP (per-user throttling belongs at the builder/credits layer).
  const rawKey = req?.headers?.['x-api-key'];
  if (rawKey && process.env.GATEWAY_API_KEY && safeEqual(rawKey, process.env.GATEWAY_API_KEY)) {
    return { key: 'svc:gateway', tier: 'pro' };
  }
  // lib/clientIp.js: the hop our proxy wrote, never raw X-Forwarded-For[0]
  // (client-controlled — rotating it would mint unlimited fresh anon buckets).
  return { key: `ip:${clientIp(req)}`, tier: 'anon' };
}

export function deriveBuildCreationIdentity(req) {
  const userId = req?.userId || clientIp(req);
  const scopes = req?.apiKey?.scopes || [];
  const isAuthorizedQa = req?.headers?.['x-codebase-qa'] === 'true'
    && scopes.includes('admin:*');
  if (isAuthorizedQa) {
    return { key: `u:${userId}`, tier: 'pro' };
  }
  const tier = normalizeRateLimitTier(
    req?.apiKey?.planId || req?.apiKey?.plan || 'free',
    req?.apiKey?.cohort,
  );
  return { key: `u:${userId}`, tier };
}

/**
 * Express middleware factory.
 *
 * @param {Object} [opts]
 * @param {string} [opts.family='default']  route-family tag used in the bucket key
 * @param {Object} [opts.limits]            override table (same shape as DEFAULT_LIMITS)
 * @param {(req:any)=>{key:string,tier:string}} [opts.identifier]  custom identity
 * @param {'distributed'|'memory'} [opts.store='distributed']  where buckets live
 */
export function rateLimit(opts = {}) {
  const family = opts.family || 'default';
  const limits = opts.limits || DEFAULT_LIMITS;
  const identifier = opts.identifier || deriveIdentity;
  const memoryOnly = opts.store === 'memory';
  // In development, skip rate limiting entirely — the persistent Convex
  // distributed bucket survives backend restarts and starves dev workflows.
  const isDev = process.env.NODE_ENV === 'development';
  return async function rateLimitMiddleware(req, res, next) {
    if (isDev) return next();
    try {
      const { key, tier } = identifier(req);
      const limit = limits[tier] || limits.free || limits.anon;
      const bucketKey = `${key}:${family}`;

      // Try the distributed Convex store first. Falls back to in-memory
      // when Convex is unreachable (null return).
      let result = memoryOnly
        ? null
        : await consumeDistributed(key, family, limit).catch(() => null);
      if (!result) {
        result = consume(bucketKey, limit);
      }

      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfter));
        res.setHeader('X-RateLimit-Family', family);
        res.setHeader('X-RateLimit-Tier', tier);
        return res.status(429).json({
          error: 'rate_limited',
          error_description: `Too many requests on ${family}. Retry after ${result.retryAfter}s.`,
          retryAfter: result.retryAfter,
        });
      }

      // Surface remaining capacity in success responses so clients can pace
      res.setHeader('X-RateLimit-Family', family);
      if (result.remaining !== undefined) {
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, Math.floor(result.remaining))));
      }
      return next();
    } catch (err) {
      // Fail-open: never block a legitimate request on a rate-limiter bug.
      // Log and continue so the underlying handler still runs.
      if (typeof next === 'function') return next();
      throw err;
    }
  };
}
