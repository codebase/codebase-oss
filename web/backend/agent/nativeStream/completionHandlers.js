import { persistSession } from '../sessionManager.js';
import { buildRunFor } from '../buildRun.js';
import { evaluateBuildOutcome } from '../evaluateBuildOutcome.js';
import { buildSuccessSignal } from './buildSignals.js';
import { classifyBuildTermination } from './abortCause.js';
import {
  announcePreviewReadyEarly,
  qualityPassEmitter,
  qualityPassResult,
  readyPreviewState,
} from './readyEarly.js';
import { finalizePreviewStatePayload } from '../previewStatePayload.js';
import {
  computeConfidence,
  computeModelAttribution,
} from '../build/outcomeMetrics.js';
import { debitBuildCredits } from '../build/creditDebiting.js';
import {
  handleBuildTurnError,
  handleTerminalDoneEvent,
} from './terminalCompletion.js';
import {
  completeProjectAndCommit,
  runBundlerPhase,
} from './postBuildLifecycle.js';
import {
  handleRollback,
  runValidationPhase,
  syncPreviewStateAfterValidation,
  verifyAssetManifest,
} from './postBuildValidation.js';
import { startPostBuildPreview } from './postBuildPreview.js';
import {
  createStandInImageGenerator,
  runBuildImagesPhase,
  runDeferredImagePass,
} from './buildImagesPhase.js';
import { publishPostDoneSummary, startPostDoneTail } from './postDoneTail.js';
import { runAdvisoryReview, takeAdvisoryReview } from './advisoryReview.js';
import { classifyUnresolvedWarnings, partialSuccessHeadline, unresolvedDeliveryFailure } from '../build/partialSuccess.js';
import { buildQualityNotes } from '../build/qualityNotes.js';
import { nextQualityBaseline } from '../repair/qualityBaseline.js';
import { scanEnvVarReferences } from '../envVarScanner.js';
import { listSecretNames } from '../../services/projectSecretsService.js';
import {
  applyCompletionSummary,
  buildCompletionSummary,
  fallbackCompletionSummary,
  persistSuccessfulBuildArtifacts,
  recordBuildLedger,
  recordFollowUpHistory,
} from './postBuildPersistence.js';

export { handleBuildTurnError, handleTerminalDoneEvent };

/**
 * After a successful build, scan the touched files for process.env.X
 * references and emit a WS event so the workspace can surface a "set
 * these in 🔑 Secrets" banner. Runs out-of-band — never blocks the
 * build's done event, never rolls back on scan failure.
 *
 * The set of files comes from the build's `files` array (relative
 * paths the agent wrote). projectDir is resolved from session.
 */
async function fireEnvVarScan({ session, projectId, files, sendAll, log }) {
  if (!Array.isArray(files) || files.length === 0) return;
  const projectDir = session.projectDir;
  if (!projectDir) return;

  const relativePaths = files
    .map((f) => (typeof f === 'string' ? f : f?.path))
    .filter((p) => typeof p === 'string' && p.length > 0);
  if (relativePaths.length === 0) return;

  // listSecretNames returns [] on any error (no Convex, no master KEK,
  // network blip) — that's fine, the scan will just over-report missing
  // until the next build.
  const setSecrets = await listSecretNames(projectId);
  const result = await scanEnvVarReferences(projectDir, relativePaths, setSecrets);

  // Convert Maps/Sets to JSON-safe shapes for the WS payload.
  const byFile = {};
  for (const [f, names] of result.byFile) byFile[f] = [...names].sort();

  const payload = {
    projectId,
    used: [...result.used].sort(),
    missing: result.missing,
    reserved: [...result.reserved].sort(),
    byFile,
    setSecretCount: setSecrets.length,
  };

  log.info('env-vars-detected', {
    sessionId: session.sessionId,
    projectId,
    used: payload.used.length,
    missing: payload.missing.length,
    reserved: payload.reserved.length,
  });

  sendAll('env-vars-detected', payload);
}

function applyMaxTurnsMarker({ doneEvent, session, run, fileCount, isFollowUp, sendAll, log }) {
  const hitMaxTurns = doneEvent.reason === 'max_turns';
  if (hitMaxTurns) {
    log.info('Agent hit max_turns — treating as soft completion', {
      sessionId: session.sessionId,
      fileCount,
      isFollowUp,
    });
    sendAll('progress', {
      message: 'Reached the per-build action cap — say "continue" to keep going.',
      data: 'max-turns-soft',
    });
  }

  if (!run) return;
  run.verdict.lastBuildFailure = hitMaxTurns
    ? {
        reason: 'max_turns',
        hint: 'The previous build hit the max-turns limit. Files written so far are intact — say "continue" to keep going.',
        at: Date.now(),
      }
    : null;
}

function emitBuildCompletion({
  session,
  run,
  projectId,
  files,
  validation,
  summary,
  confidence,
  modelAttribution,
  buildModel,
  finalPreviewValidation,
  buildOutcome,
  needsAttention,
  partialNotes = null,
  sendAll,
  log,
}) {
  if (run.verdict.qaReady !== false) {
    const previewState = readyPreviewState(session, finalPreviewValidation);
    sendAll('completion', {
      projectId,
      summary,
      files,
      warnings: validation.warnings.length > 0 ? validation.warnings : undefined,
      confidence,
      modelAttribution,
      status: needsAttention ? 'incomplete' : partialNotes ? 'success-with-notes' : 'success',
      buildOutcome: buildOutcome.outcome,
      ...(partialNotes ? { notes: partialNotes } : {}),
    });
    sendAll('done', {
      projectId,
      previewState,
      buildOutcome: buildOutcome.outcome,
      ...(needsAttention ? { buildIncomplete: true } : {}),
    });
    // Fire-and-forget: scan the touched files for process.env.X references
    // and tell the workspace which ones the user hasn't set yet. Doesn't
    // block completion. Errors are logged and swallowed — a scan failure
    // must not roll back a successful build.
    fireEnvVarScan({ session, projectId, files, sendAll, log }).catch((err) => {
      log.warn('env-var post-scan failed', { sessionId: session.sessionId, error: err.message });
    });
    return;
  }

  sendAll('progress', {
    message: 'Build needs attention — showing the last working preview when available. See the preview panel for details.',
    data: 'qa-failed',
  });
  sendAll('done', {
    projectId,
    qaFailed: true,
    previewState: {
      status: 'failed',
      reason: finalPreviewValidation?.reason || 'qa-failed',
      hint: finalPreviewValidation?.hint,
    },
  });
  log.info('Build skipped completion: QA gate not satisfied', {
    sessionId: session.sessionId,
    fileCount: files.length,
  });
  log.info('turns.qa_failed', {
    userId: session.userId,
    model: buildModel,
    reason: finalPreviewValidation?.reason || 'qa-failed',
  });
}

function ensurePreviewStateReady({ projectId, currentBuildId, setPreviewState, log }) {
  const previewState = finalizePreviewStatePayload({
    validation: { ok: true, entry: 'index.html', baseDir: '' },
    currentBuildId,
    now: Date.now(),
  });
  setPreviewState({ projectId, previewState }).catch((err) => {
    log.warn('Safety-net previewState write failed', { error: err?.message, projectId });
  });
}

export async function handleSuccessfulBuild({
  doneEvent,
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  currentBuildId,
  fileCount,
  buildModel,
  isFollowUp,
  sendAll,
  creditSystemActive,
  allTools,
  setPreviewState,
  log,
}) {
  applyMaxTurnsMarker({ doneEvent, session, run, fileCount, isFollowUp, sendAll, log });

  if (fileCount === 0) {
    const hint = isFollowUp
      ? 'The model finished without changing any project files. Your previous preview is still available; retry this change.'
      : 'The model finished without writing any project files. Retry the build.';
    run.verdict.lastBuildFailure = {
      reason: 'no-changes',
      hint,
      at: Date.now(),
    };
    if (!isFollowUp) {
      run.verdict.settle({ ok: false, reason: 'no-changes', hint });
      const failedPreviewState = finalizePreviewStatePayload({
        validation: { ok: false, reason: 'no-changes', hint },
        currentBuildId,
        now: Date.now(),
      });
      await setPreviewState({ projectId, previewState: failedPreviewState }).catch((err) => {
        log.warn('No-change previewState write failed', { projectId, error: err?.message });
      });
    }
    log.warn('Build produced no file changes', {
      sessionId: session.sessionId,
      isFollowUp,
      doneReason: doneEvent?.reason,
      hasAgentText: !!doneEvent?.finalMessage,
    });
    sendAll('progress', {
      message: isFollowUp
        ? 'No project files changed — keeping your previous preview.'
        : 'Build produced no project files.',
      data: 'no-changes',
    });
    sendAll('done', {
      projectId,
      qaFailed: true,
      reason: 'no-changes',
      previewState: isFollowUp
        ? { status: 'ready', retainedLastGood: true }
        : { status: 'failed', reason: 'no-changes', hint },
    });
    await debitBuildCredits(
      session,
      buildModel,
      isFollowUp,
      sendAll,
      creditSystemActive,
      { outcome: 'incomplete', consumeTurn: false },
      { log },
    );
    persistSession(session.sessionId);
    return;
  }

  // Before the commit, bundle and QA, every image the model referenced but
  // never wrote gets a same-size stand-in at its real path (SVGs the neutral
  // placeholder), so dist/ and browser QA see resolving images now. The
  // provider round-trips — up to 90s — run after `done` and swap in place.
  const standInImages = createStandInImageGenerator({ projectDir, log });
  await runBuildImagesPhase({
    session,
    projectId,
    projectDir,
    sendAll: (event, payload) => {
      if (event === 'progress' && payload?.data === 'build-images') return;
      sendAll(event, payload);
    },
    log,
    isFollowUp,
    generateImage: standInImages.generate,
  });
  await completeProjectAndCommit({ session, run, projectId, projectDir, isFollowUp, log });
  const bundler = await runBundlerPhase({
    session,
    run,
    projectId,
    projectDir,
    currentBuildId,
    sendAll,
    setPreviewState,
    log,
  });

  // The tree builds and validates: the app exists now. Say so before the
  // browser pass, repair and server start — the slow half of a build is a
  // quality pass over an app the user can already use.
  const earlyPreview = await announcePreviewReadyEarly({
    session,
    run,
    projectId,
    projectDir,
    currentBuildId,
    bundler,
    isFollowUp,
    sendAll,
    setPreviewState,
    log,
  });
  const qualityPass = qualityPassEmitter({ projectId, sendAll });
  qualityPass.started(earlyPreview);
  qualityPass.step('checks', 'Checking your app in a real browser…');

  const validationResult = await runValidationPhase({
    session,
    run,
    sendAll,
    isFollowUp,
    allTools,
  });

  if (validationResult.rolledBack) {
    qualityPass.finished({ result: 'rolled-back', repairAttempts: validationResult.repairAttempts });
  }
  const rolledBack = await handleRollback({
    validationResult,
    session,
    run,
    projectId,
    projectDir,
    currentBuildId,
    buildModel,
    isFollowUp,
    sendAll,
    setPreviewState,
    creditSystemActive,
    log,
  });
  if (rolledBack) return;

  // A first build whose only unresolved findings are browser quality checks
  // still builds and renders: deliver it with notes instead of failing it.
  // The serving check below must still pass, or it stays a hard failure.
  const unresolved = !isFollowUp && !validationResult.valid
    ? classifyUnresolvedWarnings(validationResult.warnings)
    : { partial: false, notes: [] };
  // A restored best candidate whose preview could not be rebuilt would serve
  // the discarded repair's bundle, so it is never delivered.
  const previewRestoreFailed = validationResult.rollbackPreview?.ok === false;
  const deliverable = !previewRestoreFailed && (validationResult.valid || unresolved.partial);

  const finalPreviewValidation = await syncPreviewStateAfterValidation({
    session,
    run,
    projectId,
    projectDir,
    currentBuildId,
    validationResult: deliverable === validationResult.valid
      ? validationResult
      : { ...validationResult, valid: deliverable },
    setPreviewState,
    log,
  });
  const partialSuccess = unresolved.partial && run.verdict.qaReady !== false;
  // The tree stays, so its unresolved findings become the baseline the next
  // follow-up is judged against (a rollback above keeps the previous one).
  session.qualityBaseline = nextQualityBaseline({
    isFollowUp,
    deliverable: deliverable && run.verdict.qaReady !== false,
    validationResult,
  });
  if (partialSuccess) {
    session.qualityNotes = buildQualityNotes(unresolved.notes, {
      headline: partialSuccessHeadline(unresolved.notes),
    });
    if (session.qualityNotes) sendAll('quality-notes', session.qualityNotes);
    // A delivered app that still throws is a failure the status API must name.
    run.verdict.lastBuildFailure = unresolvedDeliveryFailure(unresolved.notes) ?? run.verdict.lastBuildFailure;
    log.info('First build delivered with unresolved quality checks', {
      sessionId: session.sessionId,
      codes: unresolved.notes.map((note) => note.code),
    });
  }

  const validation = {
    valid: validationResult.valid,
    warnings: validationResult.warnings,
  };

  qualityPass.step('finishing', 'Finishing up…');
  await verifyAssetManifest({
    session,
    valid: deliverable,
    sendAll,
    log,
  });
  await startPostBuildPreview({
    session,
    run,
    projectId,
    projectDir,
    valid: deliverable,
    sendAll,
    setPreviewState,
    log,
  });

  recordFollowUpHistory({
    session,
    isFollowUp,
    files: validationResult.files,
    buildModel,
  });
  // Decide before emitting a terminal success. A serving preview can survive
  // an incomplete model turn, but is not proof that the request was finished.
  const buildOutcome = evaluateBuildOutcome({
    buildSuccess: buildSuccessSignal({ bundler, validationResult }),
    qaReady: run.verdict.qaReady !== false,
    partial: partialSuccess,
    fileCount,
    doneReason: doneEvent?.reason,
  });
  const termination = classifyBuildTermination({
    qaReady: run.verdict.qaReady,
    lastBuildFailure: run.verdict.lastBuildFailure,
    buildOutcome: buildOutcome.outcome,
  });
  if (termination.outcomeFailure) run.verdict.lastBuildFailure = { ...termination.outcomeFailure, at: Date.now() };
  const needsAttention = termination.failed;
  const previewAvailable = deliverable && run.verdict.qaReady !== false;
  run.completionStatus = needsAttention ? previewAvailable ? 'incomplete' : 'failed' : 'complete';
  const summary = needsAttention
    ? `${previewAvailable ? 'A preview is available, but this' : 'This'} build did not finish successfully. No credits were charged for this attempt. Ask the agent to continue or describe what needs fixing.`
    : fallbackCompletionSummary({ files: validationResult.files, fileCount, isFollowUp });
  run.completionSummary = summary;

  recordBuildLedger({
    session,
    files: validationResult.files,
    buildModel,
    isFollowUp,
  });
  persistSession(session.sessionId);

  const confidence = computeConfidence({
    valid: validation.valid,
    warningCount: validation.warnings.length,
    repairAttempts: validationResult.repairAttempts,
    fileCount: validationResult.files.length,
    previewErrors: session.previewErrors?.length || 0,
  });
  const modelAttribution = computeModelAttribution(session);

  qualityPass.finished({
    result: qualityPassResult({
      validationResult,
      deliverable,
      qaReady: run.verdict.qaReady,
      partial: partialSuccess,
    }),
    repairAttempts: validationResult.repairAttempts,
    notes: session.qualityNotes || null,
  });
  emitBuildCompletion({
    session,
    run,
    projectId,
    files: validationResult.files,
    validation,
    summary,
    confidence,
    modelAttribution,
    buildModel,
    finalPreviewValidation,
    buildOutcome,
    needsAttention,
    partialNotes: partialSuccess ? unresolved.notes : null,
    sendAll,
    log,
  });

  session._lastBuildTime = Date.now();
  log.info('Build finished', {
    sessionId: session.sessionId,
    fileCount: validationResult.files.length,
    warnings: validation.warnings.length,
    confidence,
    summary,
    qaReady: run.verdict.qaReady,
    buildOutcome: buildOutcome.outcome,
  });

  run.fileCount = validationResult.files.length;
  await debitBuildCredits(session, buildModel, isFollowUp, sendAll, creditSystemActive, buildOutcome, { log });

  if (run.verdict.qaReady !== false) {
    ensurePreviewStateReady({ projectId, currentBuildId, setPreviewState, log });
  }

  schedulePostDoneWork({
    session,
    run,
    projectId,
    projectDir,
    files: validationResult.files,
    fileCount,
    buildModel,
    isFollowUp,
    delivered: deliverable && run.verdict.qaReady !== false && !needsAttention,
    imageRequests: standInImages.requests,
    sendAll,
    log,
  });
}

/**
 * Everything a finished build still owes that the user does not need to wait
 * for: the summarizer's sentence, the real images behind the stand-ins, and
 * object-storage / memory persistence. Runs detached; a new build turn aborts
 * it (postDoneTail.js). The verdict and the bill are already final.
 */
function schedulePostDoneWork({
  session,
  run,
  projectId,
  projectDir,
  files,
  fileCount,
  buildModel,
  isFollowUp,
  delivered,
  imageRequests,
  sendAll,
  log,
}) {
  const buildStartedAt = session.buildStartedAt;
  if (!delivered) takeAdvisoryReview(session);
  startPostDoneTail(session, async (signal, tail) => {
    let summary = run.completionSummary || fallbackCompletionSummary({ files, fileCount, isFollowUp });
    if (delivered) {
      const pending = buildCompletionSummary({ session, run, files, fileCount, isFollowUp, log });
      publishPostDoneSummary(tail, pending);
      const written = await pending;
      if (signal.aborted) return;
      if (written && written !== summary && applyCompletionSummary({ session, run, summary: written, isFollowUp, buildStartedAt })) {
        summary = written;
        sendAll('completion-summary', { projectId, summary });
        persistSession(session.sessionId);
      }
    }
    persistSuccessfulBuildArtifacts({
      session,
      projectDir,
      files,
      fileCount,
      buildModel,
      isFollowUp,
      summary,
      log,
    });
    if (!delivered || signal.aborted) return;
    await runDeferredImagePass({
      session,
      projectId,
      projectDir,
      requests: imageRequests,
      sendAll,
      log,
      signal,
    });
    if (signal.aborted) return;
    const review = takeAdvisoryReview(session);
    if (review) {
      await runAdvisoryReview({ session, projectId, sendAll, log, signal, ops: review });
    }
  }, { log });
}
