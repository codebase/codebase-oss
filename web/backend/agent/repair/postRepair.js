/**
 * After a repair turn: verify it changed real sources, then commit it and
 * run the controlled rebuild (or live Next typecheck) that the next QA pass
 * depends on.
 */
import path from 'path';
import { createLogger } from '../../lib/logger.js';
import { sanitizeBuildOutput } from '../promptSanitizer.js';
import { startServer, stopServer } from '../../services/processManager.js';
import { loadScaffoldManifest } from '../scaffoldManifest.js';
import { refreshProjectFiles, gitCommit } from '../buildHelpers.js';
import {
  effectiveProjectType,
  nextAppRouteChange,
  runControlledLiveNextTypecheck,
  runRepairBuild,
  shouldAttemptPostRepairBuild,
  shouldTypecheckLiveNextRepair,
} from './checks.js';
import { diffRepairSourceSnapshots, snapshotRepairSource } from './snapshots.js';
import { repairRun, shouldRetryMissingRouteNoOpRepair, shouldRetryUntouchedRootNoOpRepair } from './state.js';

const log = createLogger('BuildRepairLoop');

/**
 * The error text a failed post-repair check leaves in lastBuildError. A
 * rejection can carry no stderr/stdout/message (or not be an Error at all);
 * that must still replace the previous error rather than throw and leave it
 * stale.
 */
function postRepairFailureText(err, command) {
  const output = String(err?.stderr || err?.stdout || err?.message || '').trim();
  return sanitizeBuildOutput((output || `${command} failed without output`).slice(-2500));
}

/**
 * Measure what the repair actually changed in user-owned sources. A repair
 * that changed nothing either earns one bounded retry ('retry') or ends the
 * loop ('no-op'); otherwise the reported file count is corrected ('changed').
 */
export async function checkRepairSourceChanges(state, { validation, repairSourceBefore, repairResult }) {
  const { session, sendAll, projectDir, maxRepairAttempts } = state;
  const repairSourceAfter = await snapshotRepairSource(projectDir);
  const changedRepairSources = diffRepairSourceSnapshots(repairSourceBefore, repairSourceAfter);
  if (changedRepairSources.length === 0) {
    if (shouldRetryUntouchedRootNoOpRepair({
      warnings: validation.warnings,
      deterministicRecoveryReason: repairRun(state)?.routingReceipt?.deterministicRecovery?.reason,
      modelRepairAttempts: state.modelRepairAttempts,
      maxRepairAttempts,
      retryUsed: state.untouchedRootNoOpRetryUsed,
    })) {
      state.untouchedRootNoOpRetryUsed = true;
      log.warn('Untouched-root repair made no source changes; using the remaining bounded repair slot', {
        sessionId: session.sessionId,
        attempt: state.repairAttempt,
        modelRepairAttempts: state.modelRepairAttempts,
        maxRepairAttempts,
        reportedFilesFixed: repairResult.fileCount,
      });
      sendAll('progress', {
        message: 'The root replacement did not apply - retrying the named root once...',
        data: 'untouched-root-no-op-retry',
      });
      return 'retry';
    }
    if (shouldRetryMissingRouteNoOpRepair({
      warnings: validation.warnings,
      modelRepairAttempts: state.modelRepairAttempts,
      maxRepairAttempts,
      retryUsed: state.missingRouteNoOpRetryUsed,
    })) {
      state.missingRouteNoOpRetryUsed = true;
      log.warn('Missing-route repair made no source changes; using the remaining bounded repair slot', {
        sessionId: session.sessionId,
        attempt: state.repairAttempt,
        modelRepairAttempts: state.modelRepairAttempts,
        maxRepairAttempts,
        reportedFilesFixed: repairResult.fileCount,
      });
      sendAll('progress', {
        message: 'The missing routes were not written - retrying the listed routes once...',
        data: 'missing-route-no-op-retry',
      });
      return 'retry';
    }
    log.warn('Repair turn made no user source/config changes — skipping futile revalidation', {
      sessionId: session.sessionId,
      attempt: state.repairAttempt,
      reportedFilesFixed: repairResult.fileCount,
    });
    return 'no-op';
  }
  repairResult.fileCount = changedRepairSources.length;
  return 'changed';
}

/**
 * Commit the repair, re-run the controlled build or live Next typecheck for
 * projects whose QA depends on it, and report the attempt complete.
 */
export async function commitAndRebuildAfterRepair(state, { deterministic, nextAppRoutesBeforeRepair, repairResult }) {
  const { session, sendAll, projectDir, projectId } = state;
  let nextRouteTypeRefresh = null;
  if (nextAppRoutesBeforeRepair) {
    const afterRepairFiles = await refreshProjectFiles(projectDir, projectId);
    nextRouteTypeRefresh = {
      ...nextAppRouteChange({
        beforeRoutes: nextAppRoutesBeforeRepair,
        afterFiles: afterRepairFiles,
      }),
      afterFiles: afterRepairFiles,
    };
    if (nextRouteTypeRefresh.changed) {
      sendAll('progress', {
        message: 'Refreshing Next.js generated route types after repair...',
        data: 'next-route-types-refresh',
      });
    }
  }

  await gitCommit(projectDir, `repair-${state.repairAttempt}: ${deterministic.applied ? deterministic.note : 'fix validation warnings'}`);

  // Re-run build after repair for projects whose QA depends on bundler
  // output or framework compilation. The model is blocked from invoking
  // build commands itself; this controlled pass feeds errors back into
  // the repair loop and clears the run's lastBuildError on success.
  if (shouldAttemptPostRepairBuild(session, repairRun(state))) {
    // Only a missing/unparseable package.json legitimately skips the
    // rebuild. Everything else in this block (server stop/start, manifest
    // load, git commit) failing silently used to leave the preview server
    // dead — and the next iteration's browser smoke then blamed the app
    // for the corpse (audit T1.4a).
    let pkg = null;
    try {
      const pkgPath = path.join(projectDir, 'package.json');
      const { promises: fsRepair } = await import('fs');
      pkg = JSON.parse(await fsRepair.readFile(pkgPath, 'utf-8'));
    } catch { /* no package.json or parse error — skip rebuild */ }
    try {
      if (pkg?.scripts?.build) {
        const typechecked = shouldTypecheckLiveNextRepair(session)
          && await runLiveNextTypecheck(state, { nextAppRoutesBeforeRepair, nextRouteTypeRefresh });
        if (!typechecked) {
          await runControlledRebuild(state);
        }
        await gitCommit(
          projectDir,
          `repair-${state.repairAttempt}: ${typechecked ? 'tsc --noEmit' : 'npm run build'}`,
        );
      }
    } catch (postRepairErr) {
      log.warn('Post-repair rebuild step failed; continuing to validation', {
        sessionId: session.sessionId,
        error: postRepairErr?.message || String(postRepairErr),
      });
    }
  } else {
    log.debug('Skipping post-repair rebuild for project type', {
      sessionId: session.sessionId,
      projectType: effectiveProjectType(session),
      scaffoldId: session.scaffoldId,
    });
  }

  sendAll('repair-completed', { attempt: state.repairAttempt, filesFixed: repairResult.fileCount });
  log.info('Repair attempt completed', {
    sessionId: session.sessionId,
    attempt: state.repairAttempt,
    filesFixed: repairResult.fileCount,
  });
}

/**
 * A checker that cannot start (tsc missing or not executable) says nothing
 * about the app. Its `spawn …/tsc ENOENT` must never become lastBuildError:
 * the model would be told "npm run build failed" and burn a repair attempt
 * on a platform problem it cannot fix.
 */
function isTypecheckerSpawnFailure(err) {
  return (err?.code === 'ENOENT' || err?.code === 'EACCES')
    && String(err?.syscall || '').startsWith('spawn')
    && /(^|[/\\])tsc$/.test(String(err?.path || ''));
}

/**
 * Type-check a live Next preview without disturbing `next dev`. Returns
 * false when tsc could not be started, so the caller falls back to the
 * controlled rebuild.
 */
async function runLiveNextTypecheck(state, { nextAppRoutesBeforeRepair, nextRouteTypeRefresh }) {
  const { session, sendAll, projectDir } = state;
  const verdict = repairRun(state)?.verdict ?? null;
  sendAll('progress', {
    message: 'Type-checking the live preview after repair...',
    data: 'tsc --noEmit',
  });
  try {
    const typecheckResult = await runControlledLiveNextTypecheck({
      projectDir,
      session,
      beforeRoutes: nextAppRoutesBeforeRepair || [],
      afterFiles: nextRouteTypeRefresh?.afterFiles || [],
    });
    if (typecheckResult.changed) {
      log.info('Regenerated Next route types under controlled preview restart', {
        sessionId: session.sessionId,
        invalidated: typecheckResult.invalidated,
        beforeRoutes: typecheckResult.before,
        afterRoutes: typecheckResult.after,
      });
    }
    if (verdict) verdict.lastBuildError = null;
  } catch (typecheckErr) {
    if (isTypecheckerSpawnFailure(typecheckErr)) {
      log.warn('Live Next typecheck could not start; falling back to the controlled rebuild', {
        sessionId: session.sessionId,
        attempt: state.repairAttempt,
        error: typecheckErr.message,
      });
      return false;
    }
    if (verdict) verdict.lastBuildError = postRepairFailureText(typecheckErr, 'tsc --noEmit');
  }
  return true;
}

/**
 * `npm run build` with the preview server stopped around it, so the build
 * never races a running dev server over the same output directories.
 */
async function runControlledRebuild(state) {
  const { session, sendAll, projectDir } = state;
  const verdict = repairRun(state)?.verdict ?? null;
  sendAll('progress', { message: 'Rebuilding after repair...', data: 'npm run build' });
  const shouldRestartPreview = Boolean(session.devServerPort);
  const manifest = shouldRestartPreview && session.scaffoldId
    ? await loadScaffoldManifest(session.scaffoldId)
    : null;
  if (shouldRestartPreview) {
    await stopServer(session.projectId);
  }
  try {
    await runRepairBuild(projectDir);
    if (verdict) verdict.lastBuildError = null;
  } catch (rebuildErr) {
    if (verdict) verdict.lastBuildError = postRepairFailureText(rebuildErr, 'npm run build');
  } finally {
    if (shouldRestartPreview) {
      try {
        const restartedPort = await startServer(session.projectId, projectDir, session.devServerPort, { manifest });
        session.devServerPort = restartedPort || session.devServerPort;
      } catch (restartErr) {
        log.error('Post-repair preview restart failed; next QA pass will see a dead server', {
          sessionId: session.sessionId,
          error: restartErr?.message || String(restartErr),
        });
      }
    }
  }
}
