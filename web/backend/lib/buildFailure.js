/**
 * Readable build failures for API callers.
 *
 * A terminal build records a machine reason on session.lastBuildOutcome
 * (an abort cause such as `build-timeout`, a post-build failure such as
 * `rolled-back`, an admission or billing refusal). An agent driving the
 * API has to tell its human what happened and decide whether to try
 * again, so each reason maps to one plain sentence and a retry verdict.
 * The vocabulary mirrors the workspace failure panel (buildFailureCopy.ts).
 */

const FALLBACK_BUDGET_RE = /\bbackup (?:provider|model)\b/i;

const PREVIEW_BROKEN = {
  message: 'The app was built, but its preview did not start or render correctly. Retrying or asking for a fix usually works.',
  retryable: true,
};
const PROVIDER_BUSY = {
  message: 'The AI model provider was temporarily unavailable. Retry, or pick a different model.',
  retryable: true,
};
const NOT_ADMITTED = {
  message: 'The build was not started because the build queue or your concurrent-build limit was full. Retry shortly.',
  retryable: true,
};

/** retryable: whether the same request can succeed later without a human changing anything. */
const FAILURE_COPY = {
  'user-cancelled': { message: 'The build was stopped before it finished.', retryable: true },
  'idle-timeout': { message: 'The build stopped after several minutes with no model or tool activity.', retryable: true },
  'build-timeout': { message: 'The build ran past its time limit before finishing.', retryable: true },
  'build-deadline': { message: 'The build reached its overall time limit before finishing.', retryable: true },
  'budget-exceeded': { message: 'The build hit its per-build spending safety cap before finishing.', retryable: true },
  'key-budget-exhausted': {
    message: 'This API key reached the credit limit its account owner set. The owner can raise it under Settings → API keys, then continue the build.',
    retryable: false,
  },
  'fallback-budget-exceeded': {
    message: 'The main AI provider was down and the backup provider reached its spending limit.',
    retryable: true,
  },
  'question-generation-failed': { message: 'The build could not prepare its plan.', retryable: true },
  aborted: { message: 'The build was stopped before it finished.', retryable: true },
  auth_required: { message: 'This build needs a signed-in account.', retryable: false },
  credit_limit: { message: 'The account does not have enough credits for this build. Add credits, then retry.', retryable: false },
  'insufficient-credits': { message: 'The account does not have enough credits for this build. Add credits, then retry.', retryable: false },
  billing_unavailable: { message: 'Billing was temporarily unavailable, so the build did not run. Nothing was charged.', retryable: true },
  service_unavailable: { message: 'A platform service was temporarily unavailable, so the build did not run.', retryable: true },
  rate_limited: { message: 'Too many builds were started at once. Retry shortly.', retryable: true },
  queue_saturated: NOT_ADMITTED,
  user_active_limit: NOT_ADMITTED,
  user_queue_limit: NOT_ADMITTED,
  builds_draining: { message: 'The build servers were restarting, so the build did not start. Retry shortly.', retryable: true },
  enqueue_failed: { message: 'The build could not be queued.', retryable: true },
  'qa-failed': { message: 'The app was built but failed its final preview check.', retryable: true },
  'rolled-back': {
    message: 'The changes broke the app, so they were rolled back to the last working version.',
    retryable: true,
  },
  'preview-smoke-failed': PREVIEW_BROKEN,
  'preview-unhealthy': PREVIEW_BROKEN,
  'server-start-failed': PREVIEW_BROKEN,
  'agent-stream-failed': { message: 'The connection to the AI model failed partway through the build.', retryable: true },
  max_turns: {
    message: 'The build hit its step limit. The files written so far are kept; ask it to continue.',
    retryable: true,
  },
  incomplete: {
    message: 'The build agent stopped before it finished. The files written so far are kept; ask it to continue.',
    retryable: true,
  },
  'no-changes': { message: 'The build finished without changing any files. Try a more specific prompt.', retryable: true },
  'PROV-BILL-01': PROVIDER_BUSY,
  'PROV-RATE-01': PROVIDER_BUSY,
  'PROV-CAP-01': PROVIDER_BUSY,
  'PROV-AUTH-01': { message: 'The AI model provider rejected the request. Pick a different model.', retryable: true },
  'PROV-GEN-01': { message: 'The AI model provider returned an unexpected error.', retryable: true },
  banned: { message: 'This account cannot start builds.', retryable: false },
  suspended: { message: 'This account is suspended and cannot start builds.', retryable: false },
  'model-blocked': { message: 'The requested model is not available to this account. Pick a different model.', retryable: false },
};

const GENERIC = { code: 'build-failed', message: 'The build failed.', retryable: true };
const TERMINAL_FAILURE_STATUSES = new Set(['failed', 'cancelled', 'rejected']);
const MAX_DETAIL_CHARS = 500;

/**
 * The machine reason for a turn's terminal outcome: the abort cause for a
 * stopped build, the post-build failure (or error code) for a failed one.
 */
export function terminalFailureReason({ aborted, failed, abortCause, lastBuildFailure, caughtError }) {
  if (aborted) return typeof abortCause?.code === 'string' ? abortCause.code : 'aborted';
  if (!failed) return null;
  if (typeof lastBuildFailure?.reason === 'string' && lastBuildFailure.reason) return lastBuildFailure.reason;
  if (typeof caughtError?.code === 'string' && caughtError.code) return caughtError.code;
  return null;
}

/**
 * `{ code, message, retryable, detail? }` for a failed, cancelled or
 * refused build; null while it runs or once it succeeded.
 */
export function describeBuildFailure(outcome) {
  if (!outcome || !TERMINAL_FAILURE_STATUSES.has(outcome.status)) return null;
  const detail = typeof outcome.error === 'string' && outcome.error.trim()
    ? outcome.error.trim().slice(0, MAX_DETAIL_CHARS)
    : null;
  let code = typeof outcome.reason === 'string' && outcome.reason ? outcome.reason : null;
  if (code === 'budget-exceeded' && detail && FALLBACK_BUDGET_RE.test(detail)) code = 'fallback-budget-exceeded';
  if (!code && outcome.status === 'cancelled') code = 'user-cancelled';

  const copy = code ? FAILURE_COPY[code] : null;
  const failure = copy
    ? { code, message: copy.message, retryable: copy.retryable }
    : { ...GENERIC, ...(code ? { code } : {}) };
  if (detail && detail !== failure.message) failure.detail = detail;
  return failure;
}
