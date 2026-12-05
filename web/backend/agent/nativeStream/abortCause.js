/**
 * Every way a build turn is aborted, by name. The platform's clocks
 * (buildDeadline.js), the spend caps (buildEventProcessor.js) and the user's
 * Stop all set one of these on the build run; terminal handling, salvage,
 * billing and the failure copy all key off the same list.
 */
import { buildRunFor } from '../buildRun.js';

export const ABORT_CAUSE_CODES = Object.freeze({
  /** The user pressed Stop. The only cancellation. */
  userCancelled: 'user-cancelled',
  /** The build's wall-clock deadline passed (buildDeadline.js). */
  buildDeadline: 'build-deadline',
  /** No model or tool activity for the idle window (buildDeadline.js). */
  idleTimeout: 'idle-timeout',
  /** The per-build or fallback-provider spend cap. */
  budgetExceeded: 'budget-exceeded',
  /** The API key owner's own credit limit. */
  keyBudgetExhausted: 'key-budget-exhausted',
  /** A controller aborted without naming a cause. */
  aborted: 'aborted',
});

/**
 * Record why the build is being aborted. The first cause wins: a later abort
 * (the deadline firing on an already-cancelled build) must not relabel it.
 * `target` is the build run, or a session the run is resolved from.
 */
export function setAbortCause(target, code, message) {
  const run = buildRunFor(target);
  const cause = { code, message };
  if (!run) return cause;
  if (run.abort.cause?.code) return run.abort.cause;
  run.abort.cause = cause;
  return cause;
}

export function getAbortCause(target) {
  const run = buildRunFor(target);
  const signalReason = run?.abort.controller?.signal?.reason;
  if (
    signalReason
    && typeof signalReason === 'object'
    && typeof signalReason.code === 'string'
    && typeof signalReason.message === 'string'
  ) {
    return signalReason;
  }
  return run?.abort.cause || {
    code: ABORT_CAUSE_CODES.aborted,
    message: 'The build was stopped before it finished.',
  };
}

/**
 * Billed outcomes (evaluateBuildOutcome) that are not a delivered build, with
 * the failure the status API reports when nothing more specific was recorded.
 * The bill and the status must agree: a build billed as one of these is never
 * reported `completed`, and a build billed `success` is never reported failed
 * on a post-build marker alone.
 */
const UNDELIVERED_OUTCOME_FAILURES = Object.freeze({
  incomplete: {
    reason: 'incomplete',
    hint: 'The build agent stopped before it finished. Files written so far are kept; say "continue" to keep going.',
  },
  qa_failed: { reason: 'qa-failed', hint: 'The app was built but failed its final preview check.' },
  rolled_back: { reason: 'rolled-back', hint: 'The changes broke the app, so they were rolled back.' },
  failed: { reason: 'build-failed', hint: 'The build failed.' },
});

/**
 * How a build ended, for its terminal outcome. Only the user's Stop is a
 * cancellation: a budget cap, the build deadline or the idle rule aborting the
 * build is a failure the user did not ask for. A deadline or idle abort the
 * platform salvaged (validated the files already written) is not an abort at
 * all — it completes or fails on the salvage result like any other build.
 *
 * `buildOutcome` is the outcome the build was billed with (run.billing.outcome).
 * `outcomeFailure` is the failure marker to record when the bill alone says
 * the build was not delivered; null when a more specific one already exists.
 */
export function classifyBuildTermination({
  signalAborted,
  salvaged = false,
  abortCause = null,
  caughtError = null,
  lastBuildFailure = null,
  qaReady,
  buildOutcome = null,
}) {
  const stopped = Boolean(signalAborted) && !salvaged;
  const cancelled = stopped && abortCause?.code === ABORT_CAUSE_CODES.userCancelled;
  const serverAborted = stopped && !cancelled;
  const undelivered = Object.hasOwn(UNDELIVERED_OUTCOME_FAILURES, buildOutcome ?? '');
  const charged = buildOutcome === 'success';
  const failed = !cancelled && (
    serverAborted
    || !!caughtError
    || qaReady === false
    || undelivered
    || (!!lastBuildFailure && !charged)
  );
  const outcomeFailure = failed && undelivered && !serverAborted && !caughtError && !lastBuildFailure
    ? { ...UNDELIVERED_OUTCOME_FAILURES[buildOutcome] }
    : null;
  return {
    cancelled,
    serverAborted,
    failed,
    outcomeFailure,
    terminalStatus: cancelled ? 'cancelled' : failed ? 'failed' : 'completed',
  };
}
