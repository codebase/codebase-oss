/**
 * WebSocket actions for failed follow-up attempts preserved as
 * `attempt/<ms>` branches (see agent/attemptBranch.js).
 *
 *   attempt-diff    { ref }  → attempt-diff { ref, patch, truncated }
 *   restore-attempt { ref }  → attempt-restored { ref, commit, files }
 *
 * Only refs this session preserved are accepted, and a restore is refused
 * while a build runs or once the project has moved past the rollback.
 */
import { send, sendError, sendToSession } from './protocol.js';
import { getSession, persistSession } from '../agent/sessionManager.js';
import { attemptDiff, findPreservedAttempt, restoreAttempt } from '../agent/attemptBranch.js';
import { restorePreviewAfterRollback } from '../agent/buildRepairLoop.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('AttemptHandlers');

const RESTORE_REFUSALS = {
  missing: 'That saved attempt is no longer available.',
  'project-changed': 'The project has changed since that attempt was saved, so it can no longer be restored over it.',
};

function resolveAttempt(ws, parsed, sessionId) {
  const session = getSession(sessionId);
  if (!session?.projectDir) {
    sendError(ws, 'No active project.');
    return {};
  }
  const attempt = findPreservedAttempt(session, parsed?.ref);
  if (!attempt) {
    sendError(ws, RESTORE_REFUSALS.missing);
    return {};
  }
  return { session, attempt };
}

export function handleAttemptDiff(ws, parsed, sessionId) {
  const { session, attempt } = resolveAttempt(ws, parsed, sessionId);
  if (!attempt) return;
  try {
    const { patch, truncated } = attemptDiff(session.projectDir, attempt);
    send(ws, 'attempt-diff', { ref: attempt.ref, patch, truncated, files: attempt.files });
  } catch (err) {
    log.warn('attempt diff failed', { sessionId, ref: attempt.ref, error: err?.message });
    sendError(ws, RESTORE_REFUSALS.missing);
  }
}

export async function handleRestoreAttempt(ws, parsed, sessionId, deps = {}) {
  const { session, attempt } = resolveAttempt(ws, parsed, sessionId);
  if (!attempt) return;
  if (session.state === 'running' || session.buildQueued) {
    sendError(ws, 'Wait for the current build to finish before restoring an attempt.');
    return;
  }
  let result;
  try {
    result = restoreAttempt(session.projectDir, attempt);
  } catch (err) {
    log.warn('attempt restore failed', { sessionId, ref: attempt.ref, error: err?.message });
    result = { ok: false, reason: 'missing' };
  }
  if (!result.ok) {
    sendError(ws, RESTORE_REFUSALS[result.reason] || RESTORE_REFUSALS.missing);
    return;
  }
  const sendAll = (type, payload) => sendToSession(session, ws, type, payload);
  session.lastBuildFailure = null;
  session.preservedAttempts = (session.preservedAttempts || []).filter((a) => a.ref !== attempt.ref);
  log.info('Restored preserved attempt', { sessionId, ref: attempt.ref });
  const refreshPreview = deps.refreshPreview || restorePreviewAfterRollback;
  const preview = await Promise.resolve()
    .then(() => refreshPreview({ session, projectDir: session.projectDir, sendAll }))
    .catch((err) => ({ ok: false, error: err?.message }));
  sendAll('attempt-restored', {
    projectId: session.projectId,
    ref: attempt.ref,
    commit: attempt.commit,
    files: attempt.files,
    previewOk: preview?.ok !== false,
  });
  Promise.resolve(persistSession(session.sessionId)).catch(() => {});
}
