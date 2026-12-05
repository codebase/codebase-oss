/**
 * Terminal outcome for a build that never reached the queue.
 *
 * A build can be refused (account already building, queue full, deploy
 * draining) or fail while it is being prepared. That happens after several
 * awaits, so the socket that asked for it is often gone: project creation
 * navigates the browser and reconnects. The outcome therefore goes to every
 * socket on the session, into the build replay buffer, and onto the
 * persisted session, so a reconnect or reload still shows the prompt and why
 * it did not run.
 */
import { randomUUID } from 'crypto';
import { getSession, persistSession } from '../agent/sessionManager.js';
import { markBuildRuntimeIdle } from '../agent/buildRuntimeState.js';
import { recordBuildEvent } from '../agent/buildEventSink.js';
import { createLogger } from '../lib/logger.js';
import { buildAdmissionUserMessage } from './buildQueueUpdates.js';
import { sendToSession } from './protocol.js';

const log = createLogger('PreQueueOutcome');

/** Admission refusals: nothing ran, nothing is wrong with the prompt. */
export const ADMISSION_REJECTION_CODES = new Set([
  'queue_saturated',
  'user_active_limit',
  'user_queue_limit',
  'builds_draining',
  'recent_build_completed',
]);

const MAX_RECORDED_PROMPT_CHARS = 4_000;

export function isAdmissionRejection(error) {
  return ADMISSION_REJECTION_CODES.has(/** @type {any} */ (error)?.code);
}

/**
 * The account's other running build, if this backend holds it. Only the
 * project handle is exposed: a session id is a bearer credential.
 */
export function describeActiveBuild(error, lookup = getSession) {
  const ids = /** @type {any} */ (error)?.admission?.user?.activeSessionIds;
  if (!Array.isArray(ids)) return null;
  for (const id of ids) {
    const other = lookup(id);
    if (other?.projectUuid) {
      return { projectUuid: other.projectUuid, appName: other.appName || null };
    }
  }
  return null;
}

/**
 * The model router reads qaFailures off the last outcome. A refusal says
 * nothing about build quality, so carry the previous build's signal forward.
 */
function carriedQaFailures(previous) {
  if (!previous) return 0;
  return Math.max(0, Number(previous.qaFailures) || 0) + (previous.status === 'failed' ? 1 : 0);
}

/**
 * Record, persist and deliver a pre-queue refusal or failure. Idempotent per
 * error: nested catches along the same call chain do not send it twice.
 *
 * @returns {Promise<object|null>} the recorded outcome
 */
export async function recordPreQueueOutcome(session, fallbackWs, error, { prompt } = {}) {
  if (!session) return null;
  if (error && typeof error === 'object' && error.preQueueOutcomeRecorded) return session.lastBuildOutcome;

  const rejected = isAdmissionRejection(error);
  const detail = error instanceof Error ? error.message : String(error);
  const message = rejected
    ? (buildAdmissionUserMessage(error) || detail)
    : `Build failed: ${detail}`;
  const reason = rejected ? error.code : 'enqueue_failed';
  const userPrompt = String(prompt ?? session.originalPrompt ?? '').slice(0, MAX_RECORDED_PROMPT_CHARS);
  const activeBuild = rejected ? describeActiveBuild(error) : null;
  const outcome = {
    id: randomUUID(),
    status: rejected ? 'rejected' : 'failed',
    reason,
    error: message,
    prompt: userPrompt,
    ...(activeBuild ? { activeBuild } : {}),
    qaFailures: carriedQaFailures(session.lastBuildOutcome),
    filesCreated: [],
    fileCount: 0,
    finishedAt: Date.now(),
  };

  session.lastBuildOutcome = outcome;
  markBuildRuntimeIdle(session);
  if (error && typeof error === 'object') error.preQueueOutcomeRecorded = true;

  const payload = {
    message,
    errorType: rejected ? 'build_rejected' : 'build_failed',
    reason,
    outcomeId: outcome.id,
    prompt: userPrompt,
    ...(activeBuild ? { activeBuild } : {}),
    ...(Number.isFinite(error?.retryAfterSeconds) ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
  };
  recordBuildEvent(session.sessionId, 'error', payload);
  sendToSession(session, fallbackWs, 'error', payload);

  log.warn(rejected ? 'Build refused before queueing' : 'Build failed before queueing', {
    sessionId: session.sessionId,
    reason,
    error: detail,
  });

  if (session.sessionId) {
    try {
      await persistSession(session.sessionId);
    } catch (persistError) {
      log.warn('Failed to persist pre-queue outcome', { sessionId: session.sessionId, error: persistError.message });
    }
  }
  return outcome;
}

/** True when a caller further down the chain already told the session. */
export function preQueueOutcomeRecorded(error) {
  return Boolean(error && typeof error === 'object' && error.preQueueOutcomeRecorded);
}
