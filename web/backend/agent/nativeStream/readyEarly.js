/**
 * Ready-early protocol.
 *
 * A build's app exists minutes before its chat says "done": once the model
 * loop has ended and the tree has built (where the scaffold needs a build) and
 * passed the static validator, the preview is servable. Everything after that
 * — browser smoke, repair, server start, summary — is a quality pass over an
 * app the user can already look at. These helpers announce that moment and
 * describe the pass so the workspace can show "Ready — still polishing"
 * instead of a building screen, while `done` and billing stay where they are.
 *
 * Events:
 *   preview-ready-early { projectId, previewState, isFollowUp, sinceBuildStartMs }
 *   quality-pass        { projectId, phase: 'started', readyEarly }
 *                       { projectId, phase: 'step', step, message }
 *                       { projectId, phase: 'finished', result, patched,
 *                         repairAttempts, notes }
 */
import { validateAndSyncPreviewState } from './previewStateSync.js';
import { buildRunFor } from '../buildRun.js';

const PROXY_PROJECT_TYPES = new Set(['node-backend', 'fullstack', 'nextjs']);

/** The previewState clients mount from; the same shape rides on `done`. */
export function readyPreviewState(session, validation) {
  const proxyMode = validation?.proxyMode === true
    || (validation?.proxyMode == null && PROXY_PROJECT_TYPES.has(session?.projectType));
  return {
    status: 'ready',
    proxyMode,
    entry: proxyMode ? '' : (validation?.entry ?? 'index.html'),
    ...(validation?.proxyPort ? { proxyPort: validation.proxyPort } : {}),
  };
}

/**
 * What the bundler phase already established about the tree.
 *   validation object — the static validator passed; announce
 *   null              — the tree is known not to be servable yet
 *   undefined         — nothing was validated (no package or no index.html
 *                       check happened); the caller runs the validator itself
 */
export function earlyValidationFromBundler({ bundler, session, run = buildRunFor(session) }) {
  if (!bundler) return null;
  if (run?.verdict.lastBuildError) return null;
  if (bundler.buildResult && bundler.buildResult.success !== true) return null;
  if (bundler.validation === undefined) return undefined;
  return bundler.validation?.ok ? bundler.validation : null;
}

export async function announcePreviewReadyEarly({
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  currentBuildId,
  bundler,
  isFollowUp,
  sendAll,
  setPreviewState,
  log,
  validateFn = validateAndSyncPreviewState,
}) {
  let validation = earlyValidationFromBundler({ bundler, session, run });
  if (validation === undefined) {
    validation = await validateFn({
      session,
      run,
      projectId,
      projectDir,
      currentBuildId,
      setPreviewState,
      skipBrowserSmoke: true,
    }).catch((err) => {
      log?.warn?.('ready-early static validation failed', { projectId, error: err?.message });
      return null;
    });
    if (!validation?.ok) validation = null;
  }
  if (!validation) return null;

  const previewState = readyPreviewState(session, validation);
  const sinceBuildStartMs = session.buildStartedAt ? Date.now() - session.buildStartedAt : null;
  if (run) run.previewReadyEarlyAt = Date.now();
  sendAll('preview-ready-early', { projectId, previewState, isFollowUp, sinceBuildStartMs });
  log?.info?.('preview-ready-early', {
    sessionId: session.sessionId,
    projectId,
    isFollowUp,
    projectType: session.projectType,
    sinceBuildStartMs,
  });
  return previewState;
}

/** How the quality pass ended, for the `finished` event. */
export function qualityPassResult({ validationResult, deliverable, qaReady, partial }) {
  if (validationResult?.rolledBack) return 'rolled-back';
  if (!deliverable || qaReady === false) return 'failed';
  if (partial) return 'notes';
  if ((validationResult?.repairAttempts || 0) > 0) return 'patched';
  return 'clean';
}

export function qualityPassEmitter({ projectId, sendAll }) {
  return {
    started(readyEarly) {
      sendAll('quality-pass', { projectId, phase: 'started', readyEarly: Boolean(readyEarly) });
    },
    step(step, message) {
      sendAll('quality-pass', { projectId, phase: 'step', step, message });
    },
    finished({ result, repairAttempts = 0, notes = null }) {
      sendAll('quality-pass', {
        projectId,
        phase: 'finished',
        result,
        patched: result !== 'rolled-back' && result !== 'failed' && repairAttempts > 0,
        repairAttempts,
        notes,
      });
    },
  };
}
