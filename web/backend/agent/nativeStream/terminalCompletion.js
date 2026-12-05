import { getAbortCause } from './abortCause.js';
import path from 'path';
import { existsSync } from 'fs';
import { captureError } from '../../lib/sentry.js';
import { sendRedactedProviderError } from '../providerErrors.js';
import { finalizePreviewStatePayload, normalizePreviewFailureReason } from '../previewStatePayload.js';
import { evaluateBuildOutcome } from '../evaluateBuildOutcome.js';
import { debitBuildCredits } from '../build/creditDebiting.js';
import { persistSession } from '../sessionManager.js';
import { markBuildRuntimeIdle } from '../buildRuntimeState.js';
import { buildRunFor } from '../buildRun.js';

export async function persistBuildRuntimeIdle(session) {
  markBuildRuntimeIdle(session);
  await persistSession(session.sessionId);
}

/**
 * Partial-success fallback for terminal error/abort paths.
 *
 * When the agent loop ends in `error` (stuck_repetition, max_turns,
 * provider failure mid-stream) or `aborted` (user-stop, idle-timeout)
 * but the project on disk has an `index.html`, the preview can still
 * render — the model produced something usable before getting stuck.
 *
 * Mark previewState `ready` so the workspace iframe surfaces what was
 * built instead of leaving the user stuck on "Building your app" while
 * a working partial result exists on disk. Without this fallback, every
 * error path leaves the project visibly broken in the GUI even when
 * curl-hitting the preview URL works fine — the symptom we hit all
 * day on simple builds that stalled near the end.
 *
 * Static projects only — proxy/built-frontend projects need a real
 * preview server, which the post-build pipeline owns. If a partial
 * static `index.html` is on disk we surface it.
 *
 * @returns {boolean} true if previewState was written as ready
 */
async function maybeMarkPartialReady({ session, projectId, currentBuildId, setPreviewState, log }) {
  try {
    const projectDir = session?.projectDir;
    if (!projectDir) return false;
    if (!existsSync(path.join(projectDir, 'index.html'))) return false;
    const previewState = finalizePreviewStatePayload({
      validation: { ok: true, entry: 'index.html', baseDir: '' },
      currentBuildId,
      now: Date.now(),
    });
    const wrote = await setPreviewState({ projectId, previewState });
    log?.info?.('Partial-success previewState=ready (files on disk)', {
      sessionId: session.sessionId,
      projectId,
      convexAcked: wrote !== false,
    });
    // Treat a silently-failed Convex write as no-recovery so the caller
    // falls through to the regular failed/aborted previewState branch.
    return wrote !== false;
  } catch (err) {
    log?.debug?.('partial-ready previewState skipped', { error: err?.message });
    return false;
  }
}

export async function handleTerminalDoneEvent({
  doneEvent,
  session,
  run = buildRunFor(session),
  abortCause,
  projectId,
  currentBuildId,
  fileCount = 0,
  buildModel,
  isFollowUp,
  sendAll,
  creditSystemActive,
  setPreviewState,
  log,
}) {
  if (!doneEvent || doneEvent.reason === 'aborted' || doneEvent.reason === 'error') {
    await markAnonBuildFailed(session, log);
  }

  if (!doneEvent) {
    sendAll('error', { message: 'Build ended unexpectedly' });
    sendAll('done', {
      projectId,
      qaFailed: true,
      previewState: { status: 'failed', reason: 'unexpected-end' },
    });
    persistSession(session.sessionId);
    return true;
  }

  if (doneEvent.reason === 'aborted') {
    if (run) {
      run.verdict.lastBuildFailure = {
        reason: abortCause.code,
        hint: abortCause.message,
        at: Date.now(),
      };
    }
    // Check partial-success BEFORE sending WS events so the stopped
    // payload carries the correct previewState on the first message.
    const cancellationRollback = run?.routingReceipt?.cancellationRollback;
    const cancellationRestoreFailed = abortCause?.code === 'user-cancelled'
      && cancellationRollback?.previewRestored === false;
    const retainedLastGood = isFollowUp && fileCount === 0 && !cancellationRestoreFailed;
    const recovered = !cancellationRestoreFailed && (
      retainedLastGood
      || await maybeMarkPartialReady({ session, projectId, currentBuildId, setPreviewState, log })
    );
    const wsPreviewState = recovered
      ? {
          status: 'ready',
          ...(retainedLastGood ? { retainedLastGood: true } : { partialOutput: true }),
        }
      : {
          status: 'failed',
          reason: normalizePreviewFailureReason(abortCause.code),
          hint: `${abortCause.message} Retry or ask the AI to continue from where it left off.`,
        };
    sendAll('stopped', { cause: abortCause.code, message: abortCause.message, previewState: wsPreviewState });
    if (!recovered) {
      try {
        await setPreviewState({
          projectId,
          previewState: {
            status: 'failed',
            error: {
              reason: normalizePreviewFailureReason(abortCause.code),
              hint: `${abortCause.message} Retry or ask the AI to continue from where it left off.`,
            },
            buildId: currentBuildId,
            validatedAt: Date.now(),
          },
        });
      } catch (err) {
        log.warn('Failed to write aborted previewState', {
          sessionId: session.sessionId,
          error: err?.message,
        });
      }
    }
    const abortedOutcome = evaluateBuildOutcome({ aborted: true, abortCode: getAbortCause(run).code });
    await debitBuildCredits(session, buildModel, isFollowUp, sendAll, creditSystemActive, abortedOutcome, { log });
    persistSession(session.sessionId);
    return true;
  }

  if (doneEvent.reason === 'error') {
    sendRedactedProviderError(sendAll, doneEvent.error || 'Build failed', session, log);
    const failedOutcome = evaluateBuildOutcome({
      error: doneEvent.error instanceof Error
        ? doneEvent.error
        : new Error('Build failed'),
    });
    if (run) {
      run.verdict.lastBuildFailure = {
        reason: doneEvent.reason,
        hint: `The previous build failed: ${String(doneEvent.error || 'unknown error').slice(0, 300)}`,
        at: Date.now(),
      };
    }
    // Check partial-success before sending `done` so the WS payload
    // carries the correct previewState.
    const retainedLastGood = isFollowUp && fileCount === 0;
    const recovered = retainedLastGood
      || await maybeMarkPartialReady({ session, projectId, currentBuildId, setPreviewState, log });
    sendAll('done', {
      projectId,
      qaFailed: true,
      reason: 'model-error',
      previewState: recovered
        ? {
            status: 'ready',
            ...(retainedLastGood ? { retainedLastGood: true } : { partialOutput: true }),
          }
        : { status: 'failed', reason: 'build-error' },
    });
    await debitBuildCredits(session, buildModel, isFollowUp, sendAll, creditSystemActive, failedOutcome, { log });
    persistSession(session.sessionId);
    return true;
  }

  return false;
}

export async function markAnonBuildFailed(session, log) {
  if (!session._anonIdentifier) return;

  try {
    const { markBuildFailed } = await import('../../services/freeTurnService.js');
    await markBuildFailed(session._anonIdentifier);
  } catch (err) {
    log.warn('markBuildFailed failed (non-fatal)', { error: err.message });
  }
}

export async function handleBuildTurnError({
  error,
  session,
  run = buildRunFor(session),
  abortCause,
  projectId,
  buildModel,
  isFollowUp,
  sendAll,
  creditSystemActive,
  log,
}) {
  await markAnonBuildFailed(session, log);

  // Provider/repair layers can wrap an abort and replace the original
  // AbortError. The build's signal and its server-owned abort cause remain the
  // authoritative cancellation proof; otherwise a real Stop can be surfaced
  // as qa-failed even though the build receipt and rollback say cancelled.
  const isAbort = error.name === 'AbortError'
    || Boolean(run?.abort.controller?.signal?.aborted && abortCause?.code);
  if (isAbort) {
    const restoredLastGood = isFollowUp
      && run?.routingReceipt?.cancellationRollback?.restored === true
      && run?.routingReceipt?.cancellationRollback?.previewRestored !== false;
    sendAll('stopped', {
      cause: abortCause.code,
      message: abortCause.message,
      previewState: restoredLastGood
        ? { status: 'ready', retainedLastGood: true }
        : { status: 'failed', reason: abortCause.code },
    });
    if (run) {
      run.verdict.lastBuildFailure = {
        reason: abortCause.code,
        hint: abortCause.message,
        at: Date.now(),
      };
    }
  } else {
    log.error('Build turn error', {
      sessionId: session.sessionId,
      error: error.message,
    });
    captureError(error, {
      session_id: session.sessionId,
      model: session.model,
      project_id: projectId,
      build_phase: 'agent_loop',
      is_follow_up: isFollowUp,
    });
    sendRedactedProviderError(sendAll, error, session, log);
    sendAll('done', {
      projectId,
      qaFailed: true,
      previewState: { status: 'failed', reason: 'build-error' },
    });
  }

  const errorOutcome = evaluateBuildOutcome(isAbort ? { aborted: true, abortCode: getAbortCause(run).code } : { error });
  await debitBuildCredits(session, buildModel, isFollowUp, sendAll, creditSystemActive, errorOutcome, { log });
  persistSession(session.sessionId);
}
