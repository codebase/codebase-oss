/**
 * StreamOptions — unified provider-request configuration object.
 *
 * Inspired by pi-mono's AgentHarnessStreamOptions. Before this, the
 * same conceptual fields (timeoutMs, maxRetries, headers, cache hints)
 * were scattered as ad-hoc params on individual fetch call sites,
 * across providers.js / anthropicProvider.js / deployService.js, etc.
 *
 * Centralizing the type makes it possible to:
 *   - snapshot at turn start (pi#2) — mid-turn config changes don't
 *     mutate an in-flight provider request
 *   - reason about retry/timeout/header layers in one place
 *   - tune per-model defaults in providers/registry.js without
 *     touching the hot path
 *
 * The type is enforced via JSDoc + a `createStreamOptions()` factory
 * that clamps values to sane ranges. Consumers SHOULD prefer the
 * factory over building raw objects so future field additions stay
 * backwards-compatible.
 */

/**
 * @typedef {object} StreamOptions
 * @property {number} timeoutMs           Hard wall-clock per provider request. AbortSignal.timeout(timeoutMs) is created at the fetch call site.
 * @property {number} maxRetries          Maximum retry attempts on transient errors (429/5xx).
 * @property {number} maxRetryDelayMs     Upper bound on per-attempt backoff delay; provider hints (Retry-After) are clamped to this.
 * @property {number} idleTimeoutMs       Stream idle-gap timeout. When no chunk arrives for this long, the stream errors out so a higher layer can decide to retry or steer.
 * @property {Record<string, string>} headers      Extra HTTP headers merged with auth + protocol headers at the fetch boundary.
 * @property {Record<string, unknown>} metadata    Provider metadata forwarded with requests (e.g. user/session tags for billing).
 * @property {'auto'|'short'|'long'|'none'} cacheRetention  Provider cache retention hint. Mapped per-provider in the protocol layer.
 */

const DEFAULTS = Object.freeze({
  timeoutMs: 300_000,      // 5 min — matches existing anthropicProvider connect timeout
  maxRetries: 3,
  maxRetryDelayMs: 30_000, // 30 s — cap on provider-supplied Retry-After
  idleTimeoutMs: 120_000,  // 2 min — matches parseSSEStream's idleTimeoutMs
  headers: {},
  metadata: {},
  cacheRetention: 'auto',
});

const CACHE_RETENTION_VALUES = new Set(['auto', 'short', 'long', 'none']);

function clampPositive(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.floor(value);
}

/**
 * Build a StreamOptions object with defaults applied and unsafe
 * values clamped. The returned object is a shallow copy — callers
 * are free to mutate `headers` / `metadata` further.
 *
 * @param {Partial<StreamOptions>} [overrides]
 * @returns {StreamOptions}
 */
export function createStreamOptions(overrides = {}) {
  const {
    timeoutMs,
    maxRetries,
    maxRetryDelayMs,
    idleTimeoutMs,
    headers,
    metadata,
    cacheRetention,
  } = overrides || {};

  const retention = CACHE_RETENTION_VALUES.has(cacheRetention)
    ? cacheRetention
    : DEFAULTS.cacheRetention;

  return {
    timeoutMs: clampPositive(timeoutMs, DEFAULTS.timeoutMs),
    maxRetries: Math.max(0, Math.min(typeof maxRetries === 'number' ? Math.floor(maxRetries) : DEFAULTS.maxRetries, 10)),
    maxRetryDelayMs: clampPositive(maxRetryDelayMs, DEFAULTS.maxRetryDelayMs),
    idleTimeoutMs: clampPositive(idleTimeoutMs, DEFAULTS.idleTimeoutMs),
    headers: headers && typeof headers === 'object' ? { ...headers } : {},
    metadata: metadata && typeof metadata === 'object' ? { ...metadata } : {},
    cacheRetention: retention,
  };
}

/**
 * Shallow-clone a StreamOptions object. Used by pi-style turn
 * snapshots (#2) so a mid-turn header mutation can't leak into the
 * in-flight provider request.
 *
 * @param {StreamOptions} opts
 * @returns {StreamOptions}
 */
export function cloneStreamOptions(opts) {
  if (!opts) return createStreamOptions();
  return {
    timeoutMs: opts.timeoutMs,
    maxRetries: opts.maxRetries,
    maxRetryDelayMs: opts.maxRetryDelayMs,
    idleTimeoutMs: opts.idleTimeoutMs,
    headers: { ...(opts.headers || {}) },
    metadata: { ...(opts.metadata || {}) },
    cacheRetention: opts.cacheRetention,
  };
}

/**
 * Merge a partial patch into a StreamOptions object, returning a new
 * object. Headers/metadata are merged key-by-key (a patch value of
 * `undefined` deletes the key). Used by per-provider hooks that
 * adjust the snapshot without mutating it.
 *
 * @param {StreamOptions} base
 * @param {Partial<StreamOptions>} patch
 * @returns {StreamOptions}
 */
export function patchStreamOptions(base, patch) {
  if (!patch) return cloneStreamOptions(base);
  const next = cloneStreamOptions(base);
  if (typeof patch.timeoutMs === 'number') next.timeoutMs = clampPositive(patch.timeoutMs, next.timeoutMs);
  if (typeof patch.maxRetries === 'number') next.maxRetries = Math.max(0, Math.min(Math.floor(patch.maxRetries), 10));
  if (typeof patch.maxRetryDelayMs === 'number') next.maxRetryDelayMs = clampPositive(patch.maxRetryDelayMs, next.maxRetryDelayMs);
  if (typeof patch.idleTimeoutMs === 'number') next.idleTimeoutMs = clampPositive(patch.idleTimeoutMs, next.idleTimeoutMs);
  if (patch.headers !== undefined) {
    if (patch.headers === null) {
      next.headers = {};
    } else {
      for (const [k, v] of Object.entries(patch.headers)) {
        if (v === undefined) delete next.headers[k];
        else next.headers[k] = String(v);
      }
    }
  }
  if (patch.metadata !== undefined) {
    if (patch.metadata === null) {
      next.metadata = {};
    } else {
      for (const [k, v] of Object.entries(patch.metadata)) {
        if (v === undefined) delete next.metadata[k];
        else next.metadata[k] = v;
      }
    }
  }
  if (CACHE_RETENTION_VALUES.has(patch.cacheRetention)) next.cacheRetention = patch.cacheRetention;
  return next;
}

export const STREAM_OPTIONS_DEFAULTS = DEFAULTS;

/**
 * Parse a provider's rate-limit / retry hint from response headers into a
 * delay in milliseconds. Honors the standard `Retry-After` (delta-seconds or
 * HTTP-date) plus Anthropic's `anthropic-ratelimit-unified-reset` (unix epoch
 * seconds). Returns null when no usable hint is present — callers fall back to
 * synthetic exponential backoff. The returned value should be clamped to
 * `maxRetryDelayMs` by the caller so a hostile/huge hint can't stall a build.
 *
 * @param {Headers|{get:function}} headers
 * @returns {number|null} milliseconds to wait, or null
 */
export function parseRetryAfterMs(headers) {
  if (!headers || typeof headers.get !== 'function') return null;

  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
    const dateMs = Date.parse(retryAfter);
    if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - Date.now());
  }

  const reset = headers.get('anthropic-ratelimit-unified-reset');
  if (reset) {
    const epoch = Number(reset);
    if (Number.isFinite(epoch)) return Math.max(0, epoch * 1000 - Date.now());
  }

  return null;
}

/**
 * Abort a request that has not produced response headers within timeoutMs.
 * Call clear() once headers arrive: a long, healthy generation must not be
 * cut off by it, and body stalls are the idle timeout's job.
 *
 * @param {number} timeoutMs
 * @param {AbortSignal} [signal] - caller cancellation, combined in
 * @returns {{ signal: AbortSignal, clear: () => void }}
 */
export function startConnectTimeout(timeoutMs, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  }, timeoutMs);
  return {
    signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
    clear: () => clearTimeout(timer),
  };
}
