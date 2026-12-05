/**
 * Live queue feedback for builds waiting on a BullMQ worker.
 *
 * The queued message used to be computed once at enqueue time, so a user in
 * line saw the same "position 4" until the build suddenly started. While a
 * job waits, re-read its real position and push a `progress` update whenever
 * it moves. When the queue refuses a build outright, say so in plain words
 * instead of "Build failed: Build queue is full".
 */
import { getQueuedBuildPosition } from '../lib/buildQueue.js';
import { broadcast } from './protocol.js';
import { markBuildQueued } from '../agent/buildRuntimeState.js';

export const QUEUE_POSITION_INTERVAL_MS = 10_000;
const QUEUE_WATCH_MAX_MS = 30 * 60_000;

/**
 * Poll a waiting job's position and broadcast changes to the session's
 * clients. Stops once the job leaves the waiting list (started, cancelled or
 * removed), the session stops being queued, or after 30 minutes.
 *
 * @returns {() => void} stop
 */
export function watchQueuedBuildPosition({
  job,
  session,
  label = 'Build',
  intervalMs = QUEUE_POSITION_INTERVAL_MS,
  maxMs = QUEUE_WATCH_MAX_MS,
  // Arrow keeps the import binding lazy (read on first tick, not on call).
  positionFn = (jobId) => getQueuedBuildPosition(jobId),
  sendFn = (type, payload) => broadcast(session.wsClients || new Set(), type, payload),
  now = Date.now,
} = {}) {
  if (!job?.id || !session) return () => {};
  const startedAt = now();
  let lastKey = null;
  let stopped = false;
  let inFlight = false;

  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };

  const tick = async () => {
    if (stopped || inFlight) return;
    if (!session.buildQueued || now() - startedAt > maxMs) return stop();
    inFlight = true;
    let status;
    try {
      status = await positionFn(job.id);
    } catch {
      return; // transient Redis hiccup; try again next tick
    } finally {
      inFlight = false;
    }
    if (stopped || !session.buildQueued) return stop();
    if (!status) return stop();
    const key = `${status.position}/${status.queueDepth}`;
    if (key === lastKey) return;
    lastKey = key;
    const message = label === 'Build' ? status.message : status.message.replace(/^You're in line/, `${label} is in line`);
    markBuildQueued(session, message, status);
    sendFn('progress', {
      message,
      data: `${label} queued`,
      queueKind: 'build-queue',
      ...status,
    });
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return stop;
}

/**
 * Plain-language copy for a build the queue refused. Returns null for any
 * other error so callers keep their existing failure message.
 * @param {unknown} error
 * @returns {string|null}
 */
export function buildAdmissionUserMessage(error) {
  const code = /** @type {any} */ (error)?.code;
  const retryAfter = Number(/** @type {any} */ (error)?.retryAfterSeconds);
  const minutes = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.max(1, Math.ceil(retryAfter / 60)) : null;
  const when = minutes ? `in about ${minutes} minute${minutes === 1 ? '' : 's'}` : 'in a few minutes';
  switch (code) {
    case 'queue_saturated':
      return `We're at capacity right now. Your project is saved — try again ${when}.`;
    case 'user_active_limit':
      return 'You already have a build running. It needs to finish (or be stopped) before the next one starts.';
    case 'user_queue_limit':
      return "You already have builds waiting in line. We'll start the next one as soon as one of those begins.";
    case 'builds_draining':
      return "We're rolling out an update. Your project is saved — try again in a minute.";
    case 'recent_build_completed':
      return 'This request just finished. No new build was started. Describe another change, or retry in a few seconds.';
    default:
      return null;
  }
}
