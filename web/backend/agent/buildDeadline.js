/**
 * The build turn's one hard clock.
 *
 * Two rules, one abort path:
 *   - wall clock: the whole turn (model stream, QA, repair) must end within
 *     `deadlineMs` (env BUILD_DEADLINE_MS, default 20 min);
 *   - idle: while the model stream runs, no model or tool activity for
 *     `idleMs` (5 min) ends it — a model that has gone silent is not going to
 *     finish on its own.
 *
 * Both fire by aborting whichever controller currently owns the session with
 * a cause from the shared abort vocabulary, and both are salvageable: when the
 * model already changed files, the processor validates what exists instead of
 * failing the build. The soft wrap-up (wrapUpPolicy.js) ends healthy builds
 * well before either rule; these are the backstop.
 *
 * Model-time-only timers (15 min apps / 10 min games) used to sit between the
 * wrap-up and this deadline, and the idle rule had its own non-salvageable
 * abort. Games keep their execution budget in the governor.
 */
import { env } from '../lib/env.js';
import { createLogger } from '../lib/logger.js';
import { captureError } from '../lib/sentry.js';
import { ABORT_CAUSE_CODES, setAbortCause } from './nativeStream/abortCause.js';
import { buildRunFor } from './buildRun.js';

const log = createLogger('BuildDeadline');

/** No model or tool activity for this long ends the model stream. */
export const BUILD_IDLE_MS = 5 * 60_000;
const IDLE_CHECK_INTERVAL_MS = 30_000;

/** Platform-clock aborts; both rescue the files already written. */
export const SALVAGEABLE_ABORT_CODES = new Set([
  ABORT_CAUSE_CODES.buildDeadline,
  ABORT_CAUSE_CODES.idleTimeout,
]);

export function shouldSalvageAbortedBuild({ abortCause, changedFiles }) {
  return SALVAGEABLE_ABORT_CODES.has(abortCause?.code)
    && Array.isArray(changedFiles)
    && changedFiles.length > 0;
}

function minutes(ms) {
  return Math.round(ms / 60_000);
}

/**
 * @param {object} opts
 * @param {object} opts.session        Names the build in logs and Sentry.
 * @param {object} [opts.run]          The build run; owns `abort.controller`,
 *   read at fire time because the salvage pass swaps in a fresh controller the
 *   deadline must still bound. Resolved from the session when omitted.
 * @param {number} [opts.deadlineMs]   Wall-clock limit for the whole turn.
 * @param {number} [opts.idleMs]       Allowed silence during the model stream.
 * @param {Function} [opts.now]        Clock injection for tests.
 * @param {Function} [opts.onFire]     Observer called with the abort cause.
 */
export function createBuildDeadline({
  session,
  run = buildRunFor(session),
  deadlineMs = env.BUILD_DEADLINE_MS,
  idleMs = BUILD_IDLE_MS,
  now = Date.now,
  onFire = null,
} = {}) {
  let lastActivityAt = now();
  let wallTimer = null;
  let idleTimer = null;

  function fire(code, message) {
    const controller = run?.abort.controller;
    if (!controller || controller.signal.aborted) return false;
    const cause = setAbortCause(run, code, message);
    log.error('Build deadline fired', {
      sessionId: session.sessionId,
      code,
      deadlineMs,
      idleMs,
      sinceLastActivityMs: now() - lastActivityAt,
    });
    captureError(new Error(`${code}: ${message}`), {
      session_id: session.sessionId,
      model: session.model,
      project_id: session.projectId,
      build_phase: code,
    });
    onFire?.(cause);
    controller.abort(cause);
    return true;
  }

  const deadline = {
    /** Arm the wall clock for the whole turn. */
    start() {
      clearTimeout(wallTimer);
      wallTimer = setTimeout(() => {
        fire(
          ABORT_CAUSE_CODES.buildDeadline,
          `The build reached its ${minutes(deadlineMs)} minute limit.`,
        );
      }, deadlineMs);
      return deadline;
    },

    /**
     * Arm the idle rule for the model stream. Returns the release function;
     * call it before any salvage or QA pass so their silence is not an idle
     * stall.
     */
    watchIdle() {
      lastActivityAt = now();
      clearInterval(idleTimer);
      idleTimer = setInterval(() => {
        if (now() - lastActivityAt <= idleMs) return;
        fire(
          ABORT_CAUSE_CODES.idleTimeout,
          `No model or tool activity for ${minutes(idleMs)} minutes.`,
        );
      }, IDLE_CHECK_INTERVAL_MS);
      return () => {
        clearInterval(idleTimer);
        idleTimer = null;
      };
    },

    /** Record model or tool activity. */
    touch() {
      lastActivityAt = now();
    },

    get lastActivityAt() {
      return lastActivityAt;
    },

    /** Disarm both rules; the turn is over. */
    stop() {
      clearTimeout(wallTimer);
      clearInterval(idleTimer);
      wallTimer = null;
      idleTimer = null;
    },
  };
  return deadline;
}
