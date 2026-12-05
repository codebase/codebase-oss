/**
 * Idempotency-Key support for build-starting endpoints.
 *
 * An agent that times out waiting for a response cannot tell whether its
 * build started, so it retries — and each retry used to start and charge
 * another build. With an `Idempotency-Key` header the first request claims
 * the key atomically in Redis (SET NX) before the handler runs; a repeat
 * with the same user, key and request replays the stored response, a repeat
 * with a different request gets 409, and a repeat that arrives while the
 * first is still running gets 409 + Retry-After instead of a second build.
 *
 * Only 2xx responses are kept (24h). Anything else releases the key so the
 * client can retry the same key once the cause (billing, rate limit) clears.
 * Keys are stored and logged only as hashes.
 */
import crypto from 'crypto';
import { getRedisClient } from './redis.js';
import { createLogger } from './logger.js';

const log = createLogger('Idempotency');

export const IDEMPOTENCY_KEY_MAX_LENGTH = 255;
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
const KEY_PATTERN = new RegExp(`^[\\x21-\\x7E]{1,${IDEMPOTENCY_KEY_MAX_LENGTH}}$`);
const STORE_PREFIX = 'cb:idem:v1:';
const IN_PROGRESS_RETRY_AFTER_SECONDS = 2;
/** Body fields that carry credentials, not intent. */
const FINGERPRINT_IGNORED_FIELDS = new Set(['apiKey']);

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function requestFingerprint(req) {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? Object.fromEntries(Object.entries(req.body).filter(([k]) => !FINGERPRINT_IGNORED_FIELDS.has(k)))
    : req.body;
  return sha256(`${req.method} ${req.baseUrl || ''}${req.path}\n${stableStringify(body)}`);
}

export function createRedisIdempotencyStore(getClient = getRedisClient) {
  return {
    /** Atomically claim a key. Resolves true only for the first caller. */
    async claim(key, record, ttlSeconds) {
      return (await getClient().set(key, JSON.stringify(record), 'EX', ttlSeconds, 'NX')) === 'OK';
    },
    async get(key) {
      const raw = await getClient().get(key);
      if (!raw) return null;
      try { return JSON.parse(raw); } catch { return null; }
    },
    async put(key, record, ttlSeconds) {
      await getClient().set(key, JSON.stringify(record), 'EX', ttlSeconds);
    },
    /** Drop a pending claim, but only if it is still ours. */
    async release(key, token) {
      const current = await this.get(key);
      if (current?.state === 'pending' && current.token === token) await getClient().del(key);
    },
  };
}

const defaultStore = createRedisIdempotencyStore();

function sendError(res, status, error, description) {
  return res.status(status).json({ error, error_description: description });
}

/**
 * @param {object} opts
 * @param {(req) => string|null} opts.owner  Stable caller identity; keys are scoped to it.
 * @param {number} [opts.pendingTtlSeconds]  How long an unfinished claim blocks
 *   duplicates. Bounds the lockout if the process dies mid-request, so it
 *   should exceed the handler's longest response time.
 */
export function idempotency({ owner, pendingTtlSeconds = 120, store = defaultStore, now = Date.now } = {}) {
  return async function idempotencyMiddleware(req, res, next) {
    const raw = req.headers['idempotency-key'];
    if (raw === undefined) return next();
    if (typeof raw !== 'string' || !KEY_PATTERN.test(raw)) {
      return sendError(res, 400, 'invalid_idempotency_key',
        `Idempotency-Key must be 1-${IDEMPOTENCY_KEY_MAX_LENGTH} visible ASCII characters.`);
    }
    const ownerId = owner(req);
    if (!ownerId) return next();

    const storeKey = STORE_PREFIX + sha256(`${ownerId}\n${raw}`);
    const keyRef = storeKey.slice(STORE_PREFIX.length, STORE_PREFIX.length + 12);
    const fingerprint = requestFingerprint(req);
    const token = crypto.randomUUID();
    const createdAt = now();

    let claimed = false;
    let existing = null;
    try {
      for (let attempt = 0; attempt < 2 && !claimed && !existing; attempt += 1) {
        claimed = await store.claim(storeKey, { state: 'pending', token, fingerprint, createdAt }, pendingTtlSeconds);
        if (!claimed) existing = await store.get(storeKey);
      }
    } catch (err) {
      log.warn('Idempotency store unavailable', { keyRef, error: err.message });
      return sendError(res, 503, 'idempotency_unavailable',
        'Could not record the Idempotency-Key. Nothing was started; retry shortly.');
    }

    if (!claimed) {
      if (!existing) {
        res.setHeader('Retry-After', String(IN_PROGRESS_RETRY_AFTER_SECONDS));
        return sendError(res, 409, 'idempotency_request_in_progress',
          'A request with this Idempotency-Key is still being processed. Retry shortly.');
      }
      if (existing.fingerprint !== fingerprint) {
        log.info('Idempotency key reused with a different request', { keyRef });
        return sendError(res, 409, 'idempotency_key_reused',
          'This Idempotency-Key was already used for a different request. Send a new key for a new request.');
      }
      if (existing.state !== 'done') {
        res.setHeader('Retry-After', String(IN_PROGRESS_RETRY_AFTER_SECONDS));
        return sendError(res, 409, 'idempotency_request_in_progress',
          'A request with this Idempotency-Key is still being processed. Retry shortly.');
      }
      log.info('Replaying idempotent response', { keyRef, status: existing.status });
      res.setHeader('Idempotent-Replayed', 'true');
      return res.status(existing.status).json(existing.body);
    }

    // Record the outcome before the client sees it, so a retry that races
    // the response still finds the stored result.
    const originalJson = res.json.bind(res);
    let settled = false;
    res.json = (body) => {
      if (settled) return originalJson(body);
      settled = true;
      const status = res.statusCode;
      const ttl = Math.max(1, IDEMPOTENCY_TTL_SECONDS - Math.floor((now() - createdAt) / 1000));
      const finalize = status >= 200 && status < 300
        ? store.put(storeKey, { state: 'done', fingerprint, createdAt, status, body }, ttl)
        : store.release(storeKey, token);
      Promise.resolve(finalize)
        .catch((err) => log.warn('Idempotency result not recorded', { keyRef, status, error: err.message }))
        .finally(() => originalJson(body));
      return res;
    };
    // A response sent without res.json (error middleware, res.send) is never
    // recorded; free the key so the client can retry it.
    res.on('finish', () => {
      if (settled) return;
      settled = true;
      Promise.resolve(store.release(storeKey, token)).catch(() => {});
    });
    return next();
  };
}
