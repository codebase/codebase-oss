import pLimit from 'p-limit';

const DEFAULT_WAIT_UPDATE_INTERVAL_MS = 30_000;

function safeNotify(callback, snapshot) {
  if (typeof callback !== 'function') return;
  try {
    Promise.resolve(callback(snapshot)).catch(() => {});
  } catch {
    // Progress reporting must never affect provider admission or build execution.
  }
}

/**
 * Keep preparation outside provider FIFO ordering. Queue positions become
 * authoritative only when enroll() adds the request to the scheduler.
 */
export async function enrollAfterProviderPreparation({
  requiresPreparation,
  announcePreparation,
  prepare,
  enroll,
}) {
  if (requiresPreparation) {
    announcePreparation?.();
    const preparation = await prepare();
    if (preparation?.halted) return preparation.value;
  }
  return enroll();
}

/**
 * Bound agent builds per provider before they enter the global build limiter.
 * Waiting here does not consume the build's execution timeout or a global slot.
 */
export function createProviderBuildScheduler(limits = {}) {
  const queues = new Map(
    Object.entries(limits)
      .filter(([, limit]) => Number.isInteger(limit) && limit > 0)
      .map(([providerId, limit]) => [providerId, {
        queue: pLimit(limit),
        limit,
        cancelledPending: 0,
        waiting: [],
      }]),
  );

  return {
    schedule(providerId, task, {
      onWait,
      signal,
      waitUpdateIntervalMs = DEFAULT_WAIT_UPDATE_INTERVAL_MS,
      now = Date.now,
    } = {}) {
      const entry = queues.get(providerId);
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (!entry) return task();

      const queuedAt = now();
      const token = {};
      const startsQueued = entry.queue.activeCount >= entry.limit
        || entry.queue.pendingCount > 0;
      if (startsQueued) entry.waiting.push(token);

      let waitTimer = null;
      const clearWaitTimer = () => {
        if (waitTimer) clearInterval(waitTimer);
        waitTimer = null;
      };
      const waitSnapshot = () => {
        const waitingIndex = entry.waiting.indexOf(token);
        if (waitingIndex < 0) return null;
        const active = entry.queue.activeCount;
        const buildsAhead = active + waitingIndex;
        return {
          waitedMs: Math.max(0, now() - queuedAt),
          active,
          pending: Math.max(0, entry.queue.pendingCount - entry.cancelledPending),
          limit: entry.limit,
          buildsAhead,
          position: buildsAhead + 1,
          queueDepth: active + entry.waiting.length,
        };
      };
      const notifyWait = () => {
        const snapshot = waitSnapshot();
        if (snapshot) safeNotify(onWait, snapshot);
      };

      const removeWaiting = () => {
        const waitingIndex = entry.waiting.indexOf(token);
        if (waitingIndex >= 0) entry.waiting.splice(waitingIndex, 1);
        clearWaitTimer();
      };
      // p-limit retains its FIFO slot, but an aborted placeholder can never
      // call task. Reject the caller now and exclude it from live queue stats.
      let rejectWaiting;
      let cancelledPending = false;
      const cancelled = new Promise((_, reject) => { rejectWaiting = reject; });
      const abortWaiting = () => {
        if (startsQueued) {
          cancelledPending = true;
          entry.cancelledPending += 1;
        }
        removeWaiting();
        rejectWaiting(signal.reason);
      };
      signal?.addEventListener('abort', abortWaiting, { once: true });
      const scheduled = entry.queue(async () => {
        if (cancelledPending) entry.cancelledPending -= 1;
        removeWaiting();
        signal?.removeEventListener('abort', abortWaiting);
        signal?.throwIfAborted();
        return task();
      });

      if (startsQueued && typeof onWait === 'function') {
        queueMicrotask(notifyWait);
        waitTimer = setInterval(
          notifyWait,
          Math.max(1_000, Number(waitUpdateIntervalMs) || DEFAULT_WAIT_UPDATE_INTERVAL_MS),
        );
        waitTimer.unref?.();
      }

      return Promise.race([scheduled, cancelled]).finally(() => {
        clearWaitTimer();
        signal?.removeEventListener('abort', abortWaiting);
      });
    },

    stats(providerId) {
      const entry = queues.get(providerId);
      return entry
        ? {
            active: entry.queue.activeCount,
            pending: Math.max(0, entry.queue.pendingCount - entry.cancelledPending),
            limit: entry.limit,
          }
        : { active: 0, pending: 0, limit: null };
    },

    allStats() {
      return Object.fromEntries(
        [...queues].map(([providerId, entry]) => [
          providerId,
          {
            active: entry.queue.activeCount,
            pending: Math.max(0, entry.queue.pendingCount - entry.cancelledPending),
            limit: entry.limit,
          },
        ]),
      );
    },
  };
}
