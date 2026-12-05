/**
 * Build Queue — BullMQ-based job queue for build turns.
 *
 * Replaces pLimit with a persistent Redis-backed queue.
 * Jobs survive server restarts. Workers process in the same process
 * for now — can be separated to dedicated worker VMs later.
 *
 * Queue: 'builds'
 * Job data: { sessionId, prompt }
 * Job result: { success, fileCount, error? }
 */
import { Queue, Worker, DelayedError } from 'bullmq';
import { createHash } from 'node:crypto';
import { getRedisConfig } from './redis.js';
import { createLogger } from './logger.js';
import { captureError } from './sentry.js';
import { env } from './env.js';
import {
  assertBuildAdmissionOpen,
  BuildDrainingError,
  getBuildDrainState,
  onBuildDrainChange,
} from '../agent/buildDrainState.js';

const log = createLogger('BuildQueue');

const QUEUE_NAME = env.BUILD_QUEUE_NAME;
const MAX_CONCURRENT = env.MAX_CONCURRENT_BUILDS;
const MAX_WAITING = env.BUILD_QUEUE_MAX_WAITING;
const MAX_PER_USER_ACTIVE = env.BUILD_QUEUE_MAX_PER_USER_ACTIVE;
const MAX_PER_USER_WAITING = env.BUILD_QUEUE_MAX_PER_USER_WAITING;
const DEFAULT_BUILD_WAIT_SECONDS = 120;
const BUILD_QUEUE_ALERT_THRESHOLDS = {
  waitSeconds: env.BUILD_QUEUE_ALERT_WAIT_SECONDS,
  activeRatio: env.BUILD_QUEUE_ALERT_ACTIVE_RATIO,
  failedJobs: env.BUILD_QUEUE_ALERT_FAILED_JOBS,
  workerErrors: env.BUILD_QUEUE_ALERT_WORKER_ERRORS,
  smokeFailures: env.BUILD_QUEUE_ALERT_SMOKE_FAILURES,
};
// A job that raced a deploy drain goes back to the queue after this delay
// (without consuming its single attempt) so the next instance picks it up.
export const BUILD_DRAIN_REQUEUE_DELAY_MS = 5_000;
export const BUILD_FAILURE_ALERT_WINDOW_MS = 15 * 60 * 1000;

// Loop breaker. A buggy/reconnecting client (esp. mobile Easy Mode, which
// auto-approves plans) can re-send the SAME build seconds after it finished,
// re-running the whole turn on a loop that burns tokens and thrashes files.
// We remember each session's last completed build and suppress an identical
// re-fire within this cooldown. Legit rebuilds differ in prompt or come after
// a real gap, so they pass. Measured from COMPLETION, not enqueue.
const DUPLICATE_BUILD_COOLDOWN_MS = 30_000;
const recentCompletions = new Map(); // sessionId -> { promptKey, completedAt }

function buildPromptKey(prompt) {
  return createHash('sha256').update(String(prompt || '').trim().replace(/\s+/g, ' ')).digest('hex');
}

export function recordBuildCompletion(sessionId, prompt) {
  if (!sessionId) return;
  recentCompletions.set(sessionId, { promptKey: buildPromptKey(prompt), completedAt: Date.now() });
  // Opportunistic GC so the map can't grow unbounded on a long-lived process.
  if (recentCompletions.size > 500) {
    const cutoff = Date.now() - DUPLICATE_BUILD_COOLDOWN_MS;
    for (const [k, v] of recentCompletions) if (v.completedAt < cutoff) recentCompletions.delete(k);
  }
}

let queue = null;
let worker = null;
let unsubscribeDrain = null;
// Worker errors and smoke failures are counted inside the same window as
// failed jobs. A cumulative count kept /health "degraded" for the rest of the
// process lifetime after a one-minute Redis blip (2026-11-05).
let workerErrorTimes = [];
let smokeFailureTimes = [];
const withinWindow = (times, now = Date.now()) => times.filter((t) => now - t < BUILD_FAILURE_ALERT_WINDOW_MS);
/** Record a worker error and return the count inside the alert window (exported for tests). */
export function recordBuildWorkerError(now = Date.now()) {
  workerErrorTimes = [...withinWindow(workerErrorTimes, now), now];
  return workerErrorTimes.length;
}

/** Job processor — set by registerBuildProcessor() */
let processorFn = null;
const activeBuildControllers = new Map();

export class BuildQueueAdmissionError extends Error {
  constructor(admission) {
    super(admission.message || 'Build queue admission denied');
    this.name = 'BuildQueueAdmissionError';
    this.code = admission.reason || 'build_queue_admission_denied';
    this.statusCode = 429;
    this.retryAfterSeconds = admission.retryAfterSeconds || DEFAULT_BUILD_WAIT_SECONDS;
    this.admission = admission;
  }
}

/**
 * Get or create the build queue.
 */
export function getBuildQueue() {
  if (queue) return queue;

  queue = new Queue(QUEUE_NAME, {
    connection: getRedisConfig(),
    defaultJobOptions: {
      // One attempt. runBuildTurn reports its own failures to the user; a
      // silent re-run hours later (the old 3-hour retry) surprised users and
      // held a slot against their per-user queue cap the whole time. Jobs
      // interrupted by a deploy drain are re-queued explicitly instead.
      attempts: 1,
      removeOnComplete: 100, // Keep last 100 completed jobs for debugging
      removeOnFail: 50,      // Keep last 50 failed jobs
    },
  });

  log.info('Build queue initialized');
  return queue;
}

/**
 * Register the function that processes build jobs.
 * Called once at startup from server.js or nativeStreamProcessor.js.
 *
 * @param {(job, options: { signal: AbortSignal }) => Promise<any>} fn - Processor function
 */
export function registerBuildProcessor(fn) {
  processorFn = fn;

  worker = new Worker(QUEUE_NAME, async (job, token) => {
    const controller = new AbortController();
    activeBuildControllers.set(job.id, { sessionId: job.data.sessionId, controller });
    log.info('Build job starting', { jobId: job.id, sessionId: job.data.sessionId });
    try {
      const result = await processorFn(job, { signal: controller.signal });
      log.info('Build job completed', { jobId: job.id, sessionId: job.data.sessionId });
      // A settled worker is not necessarily a delivered build. Stop, access
      // refusals and model failures must remain immediately retryable.
      if (result?.success === true) recordBuildCompletion(job.data.sessionId, job.data.prompt);
      return result;
    } catch (err) {
      if (err instanceof BuildDrainingError) {
        // Picked up in the instant before the worker paused for a deploy.
        // Put it back rather than failing it; the next instance runs it.
        log.info('Build job re-queued during deploy drain', { jobId: job.id, sessionId: job.data.sessionId });
        await job.moveToDelayed(Date.now() + BUILD_DRAIN_REQUEUE_DELAY_MS, token);
        throw new DelayedError();
      }
      log.error('Build job failed', { jobId: job.id, sessionId: job.data.sessionId, error: err.message });
      captureError(err, {
        job_id: job.id,
        session_id: job.data.sessionId,
        attempts_made: job.attemptsMade,
        surface: 'build_queue_job',
      });
      throw err;
    } finally {
      activeBuildControllers.delete(job.id);
    }
  }, {
    connection: getRedisConfig(),
    concurrency: MAX_CONCURRENT,
  });

  worker.on('error', (err) => {
    recordBuildWorkerError();
    log.error('Build worker error', { error: err.message });
    captureError(err, { surface: 'build_queue_worker' });
  });

  // Stop pulling waiting jobs while a deploy drains; active builds finish.
  // pause(true) is local to this worker (the queue itself stays unpaused in
  // Redis), so the replacement instance starts consuming immediately.
  const w = worker;
  const syncWithDrain = ({ draining }) => {
    if (worker !== w) return;
    const op = draining ? w.pause(true) : w.resume();
    Promise.resolve(op).catch((err) => log.warn('Build worker drain toggle failed', { draining, error: err?.message }));
    log.info(draining ? 'Build worker paused for deploy drain' : 'Build worker resumed after drain');
  };
  unsubscribeDrain?.();
  unsubscribeDrain = onBuildDrainChange(syncWithDrain);
  if (getBuildDrainState().draining) syncWithDrain({ draining: true });

  log.info('Build worker started', { concurrency: MAX_CONCURRENT });
}

/**
 * Add a build job to the queue.
 * Returns the BullMQ Job object.
 *
 * @param {string} sessionId
 * @param {string} prompt
 * @param {object} [opts] - Additional job options
 * @returns {Promise<import('bullmq').Job>}
 */
export async function enqueueBuild(sessionId, prompt, opts = {}) {
  assertBuildAdmissionOpen();
  const q = getBuildQueue();

  // Keep replay protection explicit: callers must settle their optimistic
  // queued state rather than announce a build for which no job exists.
  const prev = recentCompletions.get(sessionId);
  if (
    prev &&
    prev.promptKey === buildPromptKey(prompt) &&
    Date.now() - prev.completedAt < DUPLICATE_BUILD_COOLDOWN_MS
  ) {
    log.warn('Suppressed duplicate build re-fire', {
      sessionId,
      sinceCompletionMs: Date.now() - prev.completedAt,
    });
    throw new BuildQueueAdmissionError({
      reason: 'recent_build_completed',
      message: 'This request just finished. No new build was started.',
      retryAfterSeconds: Math.max(1, Math.ceil((DUPLICATE_BUILD_COOLDOWN_MS - (Date.now() - prev.completedAt)) / 1000)),
    });
  }

  const admission = await checkBuildAdmission({ queue: q, userId: opts.userId || null });
  if (!admission.allowed) throw new BuildQueueAdmissionError(admission);

  const job = await q.add('build', {
    sessionId,
    prompt,
    ...opts,
  }, {
    jobId: `build-${sessionId}-${Date.now()}`,
  });

  const counts = await q.getJobCounts('active', 'waiting');
  log.info('Build enqueued', {
    jobId: job.id,
    sessionId,
    active: counts.active,
    waiting: counts.waiting,
    admission: admission.queue,
  });

  return job;
}

/**
 * Get queue stats.
 */
export async function getBuildQueueStats() {
  const q = getBuildQueue();
  const counts = await q.getJobCounts('active', 'waiting', 'delayed', 'completed', 'failed');
  const retainedFailedJobs = await q.getJobs(['failed'], 0, 49, true);
  const failedSince = Date.now() - BUILD_FAILURE_ALERT_WINDOW_MS;
  const recentFailed = retainedFailedJobs.filter((job) => {
    const failedAt = job?.finishedOn ?? job?.processedOn ?? job?.timestamp ?? 0;
    return Number(failedAt) >= failedSince;
  }).length;
  return {
    ...counts,
    failedRetained: counts.failed || 0,
    failed: recentFailed,
    failureWindowMs: BUILD_FAILURE_ALERT_WINDOW_MS,
    workerErrors: withinWindow(workerErrorTimes).length,
    failedSmokeTests: withinWindow(smokeFailureTimes).length,
  };
}

/**
 * @param {{ active?: number, waiting?: number }} counts
 * @param {{ position?: number }} [opts] the job's real place in line when
 *   known (getQueuedBuildPosition); otherwise a just-enqueued job is assumed
 *   to be last.
 */
export function summarizeBuildQueueStatus(counts = {}, { position: knownPosition } = {}) {
  const active = Math.max(0, Number(counts?.active || 0));
  const waiting = Math.max(0, Number(counts?.waiting || 0));
  const maxConcurrent = Math.max(1, Number(MAX_CONCURRENT || 1));
  const position = Number.isFinite(knownPosition) && knownPosition > 0
    ? Math.floor(knownPosition)
    : Math.max(1, waiting);
  const buildsAhead = Math.max(0, position - 1);
  const queueDepth = Math.max(position, waiting);
  const startsImmediately = active < maxConcurrent && buildsAhead === 0;
  const wavesUntilStart = startsImmediately ? 0 : Math.ceil((active + buildsAhead + 1) / maxConcurrent);
  const estimatedWaitSeconds = wavesUntilStart * DEFAULT_BUILD_WAIT_SECONDS;
  const waitText = estimatedWaitSeconds < 60
    ? 'under a minute'
    : `about ${Math.ceil(estimatedWaitSeconds / 60)} min`;

  return {
    position,
    buildsAhead,
    queueDepth,
    estimatedWaitSeconds,
    queued: !startsImmediately,
    message: startsImmediately
      ? 'Build starting...'
      : `You're in line — position ${position} of ${queueDepth}, ${waitText} to start.`,
  };
}

/**
 * A waiting job's live place in line, or null once it is no longer waiting
 * (started, cancelled, removed). Reads at most BUILD_QUEUE_MAX_WAITING ids.
 */
export async function getQueuedBuildPosition(jobId, { queue: q = getBuildQueue() } = {}) {
  if (!jobId) return null;
  // asc=true lists the waiting jobs next-to-run first.
  const [waitingJobs, counts] = await Promise.all([
    q.getJobs(['waiting'], 0, MAX_WAITING, true),
    q.getJobCounts('active', 'waiting'),
  ]);
  const index = waitingJobs.findIndex((job) => job?.id === jobId);
  if (index < 0) return null;
  return summarizeBuildQueueStatus(counts, { position: index + 1 });
}

export function recordBuildSmokeTestResult({ ok } = {}, now = Date.now()) {
  if (ok) return;
  smokeFailureTimes = [...withinWindow(smokeFailureTimes, now), now];
}

export function resetBuildQueueAlertCounters() {
  workerErrorTimes = [];
  smokeFailureTimes = [];
}

export function evaluateBuildQueueAlerts(stats = {}, opts = {}) {
  const thresholds = { ...BUILD_QUEUE_ALERT_THRESHOLDS, ...(opts.thresholds || {}) };
  const maxConcurrent = Math.max(1, Number(opts.maxConcurrent || MAX_CONCURRENT || 1));
  const active = Math.max(0, Number(stats.active || 0));
  const waiting = Math.max(0, Number(stats.waiting || 0));
  const delayed = Math.max(0, Number(stats.delayed || 0));
  const failed = Math.max(0, Number(stats.failed || 0));
  const failedRetained = Math.max(failed, Number(stats.failedRetained || 0));
  const workerErrors = Math.max(0, Number(stats.workerErrors || 0));
  const failedSmokeTests = Math.max(0, Number(stats.failedSmokeTests || 0));
  const queue = summarizeBuildQueueStatus({ active, waiting, delayed });
  const alerts = [];

  if (waiting > 0 && queue.estimatedWaitSeconds >= thresholds.waitSeconds) {
    alerts.push({
      code: 'queue_wait_saturated',
      severity: 'warning',
      value: queue.estimatedWaitSeconds,
      threshold: thresholds.waitSeconds,
      playbook: 'scale-up-build-workers',
    });
  }
  if (active >= Math.ceil(maxConcurrent * thresholds.activeRatio)) {
    alerts.push({
      code: 'active_builds_saturated',
      severity: 'warning',
      value: active,
      threshold: Math.ceil(maxConcurrent * thresholds.activeRatio),
      playbook: 'scale-up-build-workers',
    });
  }
  if (thresholds.failedJobs > 0 && failed >= thresholds.failedJobs) {
    alerts.push({
      code: 'build_failures_elevated',
      severity: 'warning',
      value: failed,
      threshold: thresholds.failedJobs,
      playbook: 'build-incident-triage',
    });
  }
  if (thresholds.workerErrors > 0 && workerErrors >= thresholds.workerErrors) {
    alerts.push({
      code: 'worker_errors_elevated',
      severity: 'error',
      value: workerErrors,
      threshold: thresholds.workerErrors,
      playbook: 'build-incident-triage',
    });
  }
  if (thresholds.smokeFailures > 0 && failedSmokeTests >= thresholds.smokeFailures) {
    alerts.push({
      code: 'build_smoke_failures',
      severity: 'error',
      value: failedSmokeTests,
      threshold: thresholds.smokeFailures,
      playbook: 'release-gate-rollback',
    });
  }

  const hasError = alerts.some((alert) => alert.severity === 'error');
  return {
    status: hasError ? 'down' : alerts.length > 0 ? 'degraded' : 'ok',
    active,
    waiting,
    delayed,
    failed,
    failedRetained,
    failureWindowMs: stats.failureWindowMs,
    workerErrors,
    failedSmokeTests,
    estimatedWaitSeconds: queue.estimatedWaitSeconds,
    maxConcurrent,
    thresholds,
    alerts,
  };
}

export async function checkBuildQueueHealth({ statsFn = getBuildQueueStats, thresholds, maxConcurrent } = {}) {
  const start = Date.now();
  try {
    const stats = await statsFn();
    return {
      ...evaluateBuildQueueAlerts(stats, { thresholds, maxConcurrent }),
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      status: 'down',
      latencyMs: Date.now() - start,
      reason: err.message,
      alerts: [{
        code: 'build_queue_unavailable',
        severity: 'error',
        playbook: 'build-incident-triage',
      }],
    };
  }
}

async function getUserQueueCounts(q, userId) {
  if (!userId) return { active: 0, waiting: 0, delayed: 0 };
  const jobs = await q.getJobs(['active', 'waiting', 'delayed'], 0, 1000, true);
  const jobsWithState = await Promise.all(jobs.map(async (job) => {
    const state = typeof job.getState === 'function' ? await job.getState() : job?.state;
    return { job, state };
  }));
  return jobsWithState.reduce((acc, { job, state }) => {
    if (job?.data?.userId !== userId) return acc;
    if (state === 'active') {
      acc.active += 1;
      // Lets a refused build point the user at the one holding the slot.
      if (job.data.sessionId) acc.activeSessionIds.push(job.data.sessionId);
    } else if (state === 'delayed') acc.delayed += 1;
    else acc.waiting += 1;
    return acc;
  }, { active: 0, waiting: 0, delayed: 0, activeSessionIds: [] });
}

export async function checkBuildAdmission({ queue: q = getBuildQueue(), userId = null } = {}) {
  const counts = await q.getJobCounts('active', 'waiting', 'delayed');
  const queueStatus = summarizeBuildQueueStatus(counts);
  const active = Math.max(0, Number(counts.active || 0));
  const waiting = Math.max(0, Number(counts.waiting || 0));
  const delayed = Math.max(0, Number(counts.delayed || 0));

  if (waiting >= MAX_WAITING) {
    return {
      allowed: false,
      reason: 'queue_saturated',
      message: 'Build queue is full. Please retry shortly.',
      retryAfterSeconds: queueStatus.estimatedWaitSeconds,
      counts: { active, waiting, delayed },
      queue: queueStatus,
    };
  }

  const user = await getUserQueueCounts(q, userId);
  if (user.active >= MAX_PER_USER_ACTIVE) {
    return {
      allowed: false,
      reason: 'user_active_limit',
      message: 'A build is already running for this account. Please wait for it to finish or cancel it first.',
      retryAfterSeconds: DEFAULT_BUILD_WAIT_SECONDS,
      counts: { active, waiting, delayed },
      user,
      queue: queueStatus,
    };
  }
  if (user.waiting + user.delayed >= MAX_PER_USER_WAITING) {
    return {
      allowed: false,
      reason: 'user_queue_limit',
      message: 'Too many builds are already queued for this account. Please wait for one to start before queuing another.',
      retryAfterSeconds: queueStatus.estimatedWaitSeconds,
      counts: { active, waiting, delayed },
      user,
      queue: queueStatus,
    };
  }

  return {
    allowed: true,
    reason: null,
    retryAfterSeconds: null,
    counts: { active, waiting, delayed },
    user,
    queue: queueStatus,
  };
}

/**
 * True when BullMQ still has a build job for a session. Used by the
 * steering endpoint to recover sessions that were enqueued before the
 * in-memory session state was marked running.
 */
export async function hasQueuedBuildForSession(sessionId) {
  if (!sessionId) return false;
  const q = getBuildQueue();
  const jobs = await q.getJobs(['active', 'waiting', 'delayed'], 0, 200, true);
  return jobs.some((job) => job?.data?.sessionId === sessionId);
}

/** Remove waiting jobs atomically; a worker that won the race is signalled instead. */
export async function cancelBuildJobs(sessionId) {
  const aborted = new Set();
  const abortActive = () => {
    for (const [id, active] of activeBuildControllers) {
      if (active.sessionId !== sessionId) continue;
      active.controller.abort({ code: 'user-cancelled', message: 'Build stopped by user.' });
      aborted.add(id);
    }
  };
  abortActive();
  const jobs = await getBuildQueue().getJobs(['active', 'waiting', 'delayed'], 0, MAX_WAITING + MAX_CONCURRENT, true);
  let removed = 0;
  for (const job of jobs) {
    if (job?.data?.sessionId !== sessionId) continue;
    try {
      await job.remove();
      removed += 1;
    } catch (error) {
      abortActive();
      // A locked job is cancellable only by its owning worker. Do not report
      // Stop or clear the session if that worker cannot be confirmed locally.
      if (!aborted.has(job.id)) throw error;
    }
  }
  abortActive();
  return { removed, active: aborted.size > 0 };
}

/**
 * Startup: builds that were waiting when the previous instance stopped stay
 * queued and run on this instance (the processor restores their session from
 * persistence). The old behavior deleted up to 50 of them, silently dropping
 * every build that queued during a deploy.
 *
 * @returns {Promise<{ waiting: number, delayed: number, resumedQueue: boolean }>}
 */
export async function resumeWaitingBuilds({ queue: q = getBuildQueue() } = {}) {
  let resumedQueue = false;
  if (typeof q.isPaused === 'function' && await q.isPaused()) {
    await q.resume();
    resumedQueue = true;
  }
  const counts = await q.getJobCounts('waiting', 'delayed');
  const waiting = Number(counts.waiting || 0);
  const delayed = Number(counts.delayed || 0);
  if (waiting + delayed > 0 || resumedQueue) {
    log.info('Resuming builds queued before restart', { waiting, delayed, resumedQueue });
  }
  return { waiting, delayed, resumedQueue };
}

/**
 * Graceful shutdown — close queue and worker.
 */
export async function closeBuildQueue() {
  unsubscribeDrain?.();
  unsubscribeDrain = null;
  if (worker) {
    await worker.close();
    worker = null;
  }
  if (queue) {
    await queue.close();
    queue = null;
  }
  log.info('Build queue closed');
}
