import path from 'path';
import { validateAndRepair } from '../buildRepairLoop.js';
import { finalizePreviewStatePayload } from '../previewStatePayload.js';
import {
  finishBuildTimelinePhase,
  startBuildTimelinePhase,
} from '../build/timelinePhases.js';
import { evaluateBuildOutcome } from '../evaluateBuildOutcome.js';
import { debitBuildCredits } from '../build/creditDebiting.js';
import { writeBuildManifest } from '../build/buildManifest.js';
import { classifyBuildOutcomeTelemetry } from '../build/outcomeMetrics.js';
import { buildQualityNotes } from '../build/qualityNotes.js';
import { validateAndSyncPreviewState } from './previewStateSync.js';
import { buildRunFor } from '../buildRun.js';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('PostBuildValidation');

export async function runValidationPhase({
  session,
  run = buildRunFor(session),
  sendAll,
  isFollowUp,
  allTools,
  initialWarnings = [],
  priorRepairAttempts = 0,
}) {
  const endValidatePhase = startBuildTimelinePhase(session, 'validate', {
    repairLoop: true,
  });
  const result = await validateAndRepair(
    session,
    sendAll,
    isFollowUp,
    allTools,
    { initialWarnings },
  );
  result.repairAttempts = (result.repairAttempts ?? 0) + priorRepairAttempts;
  if (run) run.repair.attempts = result.repairAttempts ?? 0;
  const outcomeClass = classifyBuildOutcomeTelemetry(result);
  // Advisory findings from a passing build surface as quality notes — the
  // user chooses whether to spend a follow-up on them. Never blocks, never
  // reruns repairs automatically.
  // A follow-up accepted over findings it inherited says so: the change is
  // done, the notes predate it.
  session.qualityNotes = result.valid
    ? buildQualityNotes(result.qualityWarnings || [], result.preExistingWarnings?.length
      ? { headline: 'Your change is ready. Some earlier issues are still open' }
      : undefined)
    : null;
  if (session.qualityNotes) sendAll('quality-notes', session.qualityNotes);
  // Advisory fire-rate telemetry: one structured line per fired code, per
  // passing build. This is the promotion rule's evidence stream and the
  // scaffold-fix worklist — a check that fires constantly on one scaffold
  // marks a scaffold/prompt bug to fix once, for everyone.
  if (result.valid) {
    for (const warning of result.qualityWarnings || []) {
      if (!warning?.code) continue;
      log.info('advisory-check-fired', {
        code: warning.code,
        scaffoldId: session.scaffoldId || null,
        outcomeClass,
        sessionId: session.sessionId,
      });
    }
  }
  finishBuildTimelinePhase(endValidatePhase, {
    success: result.valid,
    warningCount: result.warnings.length,
    rolledBack: result.rolledBack,
    repairAttempts: result.repairAttempts,
    outcomeClass,
  });
  const endQaPhase = startBuildTimelinePhase(session, 'qa');
  finishBuildTimelinePhase(endQaPhase, {
    durationMs: result.qaDurationMs ?? 0,
    success: result.valid,
  });
  const endRepairPhase = startBuildTimelinePhase(session, 'repair');
  finishBuildTimelinePhase(endRepairPhase, {
    durationMs: result.repairDurationMs ?? 0,
    attempts: result.repairAttempts,
    success: result.valid,
  });
  // Audit record for downloads/publish: best-effort, never blocks the build.
  await writeBuildManifest({ session, validationResult: result, sendAll });
  return result;
}

export async function handleRollback({
  validationResult,
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  currentBuildId,
  buildModel,
  isFollowUp,
  sendAll,
  setPreviewState,
  creditSystemActive,
  log,
}) {
  if (!validationResult.rolledBack) return false;

  const { files, repairAttempts, preservedAttempt } = validationResult;
  const attemptNote = preservedAttempt
    ? ` Your changes are not lost: I saved the attempt (${preservedAttempt.summary}). You can keep it anyway or review the diff.`
    : ' Describe the change again, or split it into smaller steps.';
  log.info('Build rolled back after repair attempts', {
    sessionId: session.sessionId,
    fileCount: files.length,
    repairAttempts,
  });

  // The bundler phase already wrote previewState from the failed candidate
  // tree. Re-derive it from the restored tree so entry/baseDir/buildId
  // describe what is actually being served, rather than leaving a stale
  // 'ready' pointing at a build that no longer exists on disk.
  //
  // lastBuildError belongs to the candidate we just discarded, and
  // validateAndSyncPreviewState turns it into buildExitCode: 1. Leaving it set
  // would mark the restored tree failed on project types whose static output
  // is not rebuilt after a rollback (nextjs is absent from
  // shouldRebuildStaticOutputAfterRollback), contradicting the retained-last-good
  // result we are about to report. Same stale-error trap documented in
  // syncPreviewStateAfterValidation below.
  if (run) run.verdict.lastBuildError = null;
  let restored = null;
  if (typeof setPreviewState === 'function' && projectDir) {
    restored = await validateAndSyncPreviewState({
      session,
      run,
      projectId,
      projectDir,
      currentBuildId,
      setPreviewState,
    }).catch((err) => {
      log.warn('post-rollback previewState resync failed', {
        error: err?.message,
        projectId,
      });
      return null;
    });
  }

  // Report what the restored tree actually validated as. Asserting 'ready'
  // unconditionally here would reintroduce code-pta8 one level down: a restored
  // tree that no longer serves would still be announced as ready.
  const restoredOk = validationResult.rollbackPreview?.ok !== false && restored?.ok === true;
  const versionLabel = restoredOk ? 'previous working version' : 'previous version';
  sendAll('progress', {
    message: `Rolled back to ${versionLabel}`,
    data: 'Rolled back',
  });
  sendAll('completion', {
    projectId,
    summary: `I tried to fix the issues (${repairAttempts} attempt${repairAttempts !== 1 ? 's' : ''}) but couldn't resolve them, so I rolled back to the ${versionLabel}.${attemptNote}`,
    files,
    rolledBack: true,
    ...(preservedAttempt ? { preservedAttempt } : {}),
  });
  // A rollback is a failed turn even when the restored tree is servable.
  // Only describe it as working after the restored preview has passed the
  // actual validation above; restoring files alone is not that proof.
  const hint = `Repair failed after ${repairAttempts} attempt${repairAttempts !== 1 ? 's' : ''}; your ${versionLabel} was restored.`;
  if (run) run.verdict.lastBuildFailure = { reason: 'rolled-back', hint, at: Date.now() };
  sendAll('done', {
    projectId,
    qaFailed: true,
    reason: 'rolled-back',
    previewState: restoredOk
      ? { status: 'ready', retainedLastGood: true }
      : {
          status: 'failed',
          reason: restored?.reason || 'qa-failed',
          hint: restored?.hint || 'The restored version could not be served.',
        },
  });
  const rollbackOutcome = evaluateBuildOutcome({ repair: { rolledBack: true } });
  await debitBuildCredits(session, buildModel, isFollowUp, sendAll, creditSystemActive, rollbackOutcome, { log });
  return true;
}

export async function syncPreviewStateAfterValidation({
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  currentBuildId,
  validationResult,
  setPreviewState,
  log,
  validateAndSyncPreviewStateFn = validateAndSyncPreviewState,
}) {
  const { valid, warnings } = validationResult;
  if (valid) {
    // The repair ladder is authoritative for the current tree. A failed
    // pre-repair build can leave lastBuildError populated even after the
    // repaired files pass static, server, and browser QA. Do not feed that
    // obsolete error back into the final filesystem verdict.
    run.verdict.lastBuildError = null;
    const finalPreviewValidation = await validateAndSyncPreviewStateFn({
      session,
      run,
      projectId,
      projectDir,
      currentBuildId,
      setPreviewState,
      // validateAndRepair already ran the authoritative browser GUI smoke on
      // this exact tree, including requested reload-persistence interactions.
      // Final state sync only needs the serving shape; a second smoke added
      // latency and could turn the same passing tree into a false failure.
      skipBrowserSmoke: true,
    });
    const qaReady = run.verdict.settle(finalPreviewValidation);
    run.verdict.lastBuildFailure = qaReady
      ? null
      : {
          reason: finalPreviewValidation?.reason || 'qa-failed',
          hint: finalPreviewValidation?.hint || 'Final preview validation failed.',
          at: Date.now(),
        };
    return finalPreviewValidation;
  }

  const finalPreviewValidation = {
    ok: false,
    reason: 'qa-failed',
    hint: warnings[0] || 'Validation failed after build repair.',
    buildLog: warnings.join('\n').slice(-3000),
  };
  run.verdict.settle(finalPreviewValidation);
  run.verdict.lastBuildFailure = {
    reason: finalPreviewValidation.reason,
    hint: finalPreviewValidation.hint,
    at: Date.now(),
  };
  try {
    const previewState = finalizePreviewStatePayload({
      validation: finalPreviewValidation,
      currentBuildId,
      now: Date.now(),
    });
    await setPreviewState({
      projectId,
      previewState,
    });
  } catch (vErr) {
    log.warn('post-repair previewState write failed', { error: vErr.message, projectId });
  }
  return finalPreviewValidation;
}

export async function verifyAssetManifest({ session, valid, sendAll, log }) {
  if (!valid || !['built-frontend', 'fullstack', 'nextjs'].includes(session.projectType)) {
    return;
  }

  try {
    const { promises: fsp } = await import('fs');
    const distDir = path.join(session.projectDir, 'dist');
    const nextStaticDir = path.join(session.projectDir, '.next', 'static');
    await fsp.stat(nextStaticDir).catch(() => null);
    const entryHtml = session.projectType === 'nextjs'
      ? path.join(session.projectDir, '.next', 'server', 'app', 'index.html')
      : path.join(distDir, 'index.html');

    const htmlExists = await fsp.access(entryHtml).then(() => true).catch(() => false);
    if (!htmlExists) return;

    const html = await fsp.readFile(entryHtml, 'utf-8');
    const refs = [
      ...[...html.matchAll(/href="([^"]+\.css)"/g)].map((match) => ({ type: 'CSS', ref: match[1] })),
      ...[...html.matchAll(/src="([^"]+\.js)"/g)].map((match) => ({ type: 'JS', ref: match[1] })),
      ...[...html.matchAll(/href="([^"]+\.woff2?)"/g)].map((match) => ({ type: 'Font', ref: match[1] })),
    ].filter((ref) => !ref.ref.startsWith('http'));

    const verified = [];
    for (const { type, ref } of refs) {
      const clean = ref.replace(/^\.\//, '');
      const absPath = path.join(distDir, clean);
      const exists = await fsp.access(absPath).then(() => true).catch(() => false);
      verified.push({ type, file: path.basename(clean), exists });
    }

    if (verified.length === 0) return;

    const allPresent = verified.every((asset) => asset.exists);
    const summary = verified.map((asset) => `${asset.exists ? '✓' : '✗'} ${asset.type}: ${asset.file}`).join(', ');
    if (allPresent) {
      sendAll('progress', {
        message: `Build verified — all ${verified.length} referenced assets present`,
        data: summary,
      });
    } else {
      const missing = verified.filter((asset) => !asset.exists);
      sendAll('progress', {
        message: `Build warning — ${missing.length} referenced asset(s) missing`,
        data: summary,
      });
    }
  } catch (err) {
    log.debug('Post-build asset verification skipped', { error: err.message });
  }
}
