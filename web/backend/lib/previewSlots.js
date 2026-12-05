/**
 * Preview capacity pool.
 *
 * Container previews (next dev, vite, custom commands) each reserve
 * SANDBOX_PREVIEW_MEMORY_LIMIT of RAM, so the host can only run a handful at
 * once. Static previews are served from disk by a tiny node process and never
 * enter this pool.
 *
 * When the pool is full a new request evicts the least-recently-used preview
 * that has been idle for at least `minIdleMs` rather than waiting on the
 * idle-timeout clock. Only when every slot is busy (starting, or touched very
 * recently) does the request wait, up to `acquireTimeoutMs`.
 */

const GIB = 1024 ** 3;

/**
 * RAM arithmetic for the 31 GB production host:
 *   builds:   MAX_CONCURRENT_BUILDS (5) x SANDBOX_BUILD_MEMORY_LIMIT (2g) = 10 GB
 *   previews: PREVIEW_MEMORY_BUDGET (16 GB) / SANDBOX_PREVIEW_MEMORY_LIMIT (2g) = 8
 *   leaves ~5 GB for the backend (PM2 restarts it at 3G), Convex, Redis,
 *   Caddy and the OS. The old default of 12 x 2g previews + 10 GB of builds
 *   (34 GB) could not fit in 31 GB.
 * Lowering SANDBOX_PREVIEW_MEMORY_LIMIT raises the default proportionally;
 * MAX_CONCURRENT_PREVIEWS, when set, always wins.
 */
export const PREVIEW_MEMORY_BUDGET_BYTES = 16 * GIB;
export const DEFAULT_PREVIEW_MEMORY_LIMIT = '2g';
const MAX_DERIVED_PREVIEWS = 32;

/**
 * Parse a docker-style memory string ("2g", "1536m", "512M") into bytes.
 * @param {string|undefined|null} value
 * @returns {number|null}
 */
export function parseMemoryLimit(value) {
  if (!value) return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*([bkmg])?b?\s*$/i.exec(String(value));
  if (!match) return null;
  const n = Number(match[1]);
  const unit = (match[2] || 'b').toLowerCase();
  const mult = unit === 'g' ? GIB : unit === 'm' ? 1024 ** 2 : unit === 'k' ? 1024 : 1;
  const bytes = Math.floor(n * mult);
  return bytes > 0 ? bytes : null;
}

/**
 * Resolve the concurrent container-preview cap.
 * @param {{ MAX_CONCURRENT_PREVIEWS?: number, SANDBOX_PREVIEW_MEMORY_LIMIT?: string }} cfg
 * @returns {number}
 */
export function resolveMaxConcurrentPreviews(cfg = {}) {
  if (cfg.MAX_CONCURRENT_PREVIEWS) return cfg.MAX_CONCURRENT_PREVIEWS;
  const perPreview = parseMemoryLimit(cfg.SANDBOX_PREVIEW_MEMORY_LIMIT)
    ?? parseMemoryLimit(DEFAULT_PREVIEW_MEMORY_LIMIT);
  const derived = Math.floor(PREVIEW_MEMORY_BUDGET_BYTES / perPreview);
  return Math.max(1, Math.min(MAX_DERIVED_PREVIEWS, derived));
}

export class PreviewCapacityError extends Error {
  constructor(max) {
    super(`Preview capacity reached (${max} concurrent previews). Try again shortly.`);
    this.name = 'PreviewCapacityError';
    this.code = 'PREVIEW_CAPACITY';
  }
}

/**
 * @param {object} opts
 * @param {number} opts.max
 * @param {number} [opts.acquireTimeoutMs]
 * @param {number} [opts.minIdleMs] a holder touched more recently than this is never evicted
 * @param {number} [opts.retryIntervalMs] how often a waiter re-checks for an evictable holder
 * @param {(projectId: string) => Promise<void>} opts.evict stop the preview; must release its slot
 * @param {() => number} [opts.now]
 */
export function createPreviewSlotPool({
  max,
  acquireTimeoutMs = 60_000,
  minIdleMs = 60_000,
  retryIntervalMs = 5_000,
  evict,
  now = Date.now,
}) {
  /** projectId -> { lastUsed, ready, token } */
  const holders = new Map();
  /** @type {Set<() => void>} */
  const wakers = new Set();
  const evicting = new Set();

  function wake() {
    for (const fn of [...wakers]) fn();
  }

  function pickEvictable(requesterId) {
    let victim = null;
    const cutoff = now() - minIdleMs;
    for (const [projectId, h] of holders) {
      if (projectId === requesterId || !h.ready || evicting.has(projectId)) continue;
      if (h.lastUsed > cutoff) continue;
      if (!victim || h.lastUsed < victim.lastUsed) victim = { projectId, lastUsed: h.lastUsed };
    }
    return victim?.projectId ?? null;
  }

  function grant(projectId) {
    const token = Symbol(projectId);
    holders.set(projectId, { lastUsed: now(), ready: false, token });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (holders.get(projectId)?.token === token) holders.delete(projectId);
      wake();
    };
  }

  async function acquire(projectId) {
    const deadline = now() + acquireTimeoutMs;
    for (;;) {
      if (holders.size < max) return grant(projectId);
      const victim = pickEvictable(projectId);
      if (victim) {
        evicting.add(victim);
        try {
          await evict(victim);
        } catch {
          // A failed stop still frees the slot through the exit handler;
          // fall through and re-check capacity.
        } finally {
          evicting.delete(victim);
          // evict() is expected to release; drop a stale holder defensively
          // so a broken stop can't pin a slot forever.
          holders.delete(victim);
        }
        continue;
      }
      const remaining = deadline - now();
      if (remaining <= 0) throw new PreviewCapacityError(max);
      await new Promise((resolve) => {
        const timer = setTimeout(done, Math.min(remaining, retryIntervalMs));
        timer.unref?.();
        function done() {
          clearTimeout(timer);
          wakers.delete(done);
          resolve();
        }
        wakers.add(done);
      });
    }
  }

  return {
    acquire,
    /** Mark a preview as booted; only ready previews can be evicted. */
    markReady(projectId) {
      const h = holders.get(projectId);
      if (h) { h.ready = true; h.lastUsed = now(); }
    },
    /** Record preview traffic so busy previews are evicted last. */
    touch(projectId) {
      const h = holders.get(projectId);
      if (h) h.lastUsed = now();
    },
    get active() { return holders.size; },
    get max() { return max; },
  };
}
