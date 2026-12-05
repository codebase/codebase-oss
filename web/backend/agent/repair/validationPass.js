/**
 * One QA pass of validateAndRepair: static checks, the pending build-error
 * gate, a live-preview refresh, server-side preview validation and browser
 * smoke. A pass that accepts the tree carries the loop's final `result`.
 */
import { serverSideValidate } from '../../codex/buildValidator.js';
import { createLogger } from '../../lib/logger.js';
import { env } from '../../lib/env.js';
import { BuildPhase } from '../buildPhase.js';
import { transitionPhase } from '../buildRuntimeState.js';
import { sanitizeBuildOutput } from '../promptSanitizer.js';
import {
  previewCapabilitiesFromSession,
  previewIntentFromSession,
} from '../previewSmokeTest.js';
import { refreshProjectFiles, validateBuild } from '../buildHelpers.js';
import {
  effectiveProjectType,
  reconcileStaleBuildErrorGate,
  serverSideValidateWithRetry,
} from './checks.js';
import {
  restartLivePreviewServer,
  retrySmokeAfterControlledPreviewRestart,
  shouldRefreshLiveNextPreview,
  shouldRefreshLiveStaticPreview,
  shouldRestartPreviewForRouteFailure,
  smokePreviewWithInfraRetry,
} from './preview.js';
import { repairRun, throwIfAborted, transitionTiming } from './state.js';
import { partitionByBaseline, preExistingQualityWarnings } from './qualityBaseline.js';

const log = createLogger('BuildRepairLoop');

/**
 * @returns {Promise<{ files: object[], projectType: string, validation: { valid: boolean, warnings: string[] }, result?: object }>}
 */
export async function runValidationPass(state) {
  const { session, sendAll } = state;
  const pass = await runStaticChecks(state);
  const { files, projectType, validation } = pass;

  // Harness mode: we can't hit the preview router (temp projects aren't
  // registered), so accept the filesystem-level validation as the final
  // verdict. Without this early return, every harness build falls into
  // the repair loop even when structural checks passed.
  if (validation.valid && repairRun(state).harnessMode) {
    return {
      ...pass,
      result: { valid: true, files, warnings: validation.warnings, rolledBack: false, repairAttempts: state.repairAttempt, qaFailedCandidates: session.qaFailedCandidates || [] },
    };
  }

  // Next dev starts before the model edits the scaffold so users can see a
  // baseline immediately. Large generated rewrites are not guaranteed to be
  // observed atomically by HMR (especially through a bind-mounted sandbox):
  // the old process can keep stale manifests or emit HTML whose _next/static
  // asset names no longer exist. Refresh once per QA iteration so validation
  // observes the exact source tree we are about to accept.
  if (validation.valid && shouldRefreshLiveNextPreview(session)) {
    await refreshLiveNextPreview(state, validation);
  }

  // Static checks passed — run server-side preview validation.
  if (validation.valid) {
    await runServerSidePreviewCheck(state, pass);
  }

  // Static previews serve project files directly, so there is no HMR event
  // to replace the starter iframe after the model finishes. Once both
  // structural and server-side validation pass, the generated tree is a
  // runnable checkpoint: refresh the customer preview before browser QA
  // spends the rest of the build examining it.
  if (validation.valid && shouldRefreshLiveStaticPreview(session, projectType)) {
    sendAll('progress', {
      message: 'Updated preview is ready.',
      data: 'static-preview-refresh',
    });
  }

  if (validation.valid) {
    const result = await runBrowserSmokeCheck(state, pass);
    if (result) return { ...pass, result };
  }
  const result = applyQualityBaseline(state, pass);
  if (result) return { ...pass, result };
  return pass;
}

/**
 * A follow-up answers only for the findings it introduced. Findings already
 * unresolved in the last accepted build (session.qualityBaseline) never cost
 * a repair attempt or a rollback: with nothing new, the pass is accepted and
 * the old findings ride along as quality notes; otherwise the repair turn
 * sees only the new ones.
 */
function applyQualityBaseline(state, { files, validation }) {
  const { session, sendAll } = state;
  const verdict = repairRun(state).verdict;
  if (!state.isFollowUp || validation.valid || !session.qualityBaseline) return null;
  const { preExisting, introduced } = partitionByBaseline(validation.warnings, session.qualityBaseline);
  if (preExisting.length === 0) return null;
  log.info('Follow-up validation found pre-existing findings', {
    sessionId: session.sessionId,
    preExisting: preExisting.length,
    introduced: introduced.length,
    repairAttempt: state.repairAttempt,
  });
  if (introduced.length > 0) {
    validation.warnings = introduced;
    verdict.validationWarnings = introduced;
    return null;
  }
  sendAll('progress', {
    message: 'Your change passed. Issues from the previous version remain and are listed as notes.',
    data: 'pre-existing-findings',
  });
  return {
    valid: true,
    files,
    warnings: validation.warnings,
    qualityWarnings: preExistingQualityWarnings(preExisting),
    preExistingWarnings: preExisting,
    rolledBack: false,
    repairAttempts: state.repairAttempt,
    qaFailedCandidates: session.qaFailedCandidates || [],
  };
}

async function runStaticChecks(state) {
  const { session, sendAll, projectDir, projectId } = state;
  const run = repairRun(state);
  const verdict = run.verdict;
  throwIfAborted(state);
  transitionTiming(state, 'qa');
  // The validation ladder (static checks → server-side validate → browser
  // smoke) is the QA phase; the status surface and steering rules key off it.
  transitionPhase(session, BuildPhase.QA, 'post-build-validation');
  const files = await refreshProjectFiles(projectDir, projectId);
  const projectType = effectiveProjectType(session);
  if (projectType && session.projectType !== projectType) {
    session.projectType = projectType;
  }
  const validation = await validateBuild(projectDir, files, projectType);
  throwIfAborted(state);
  verdict.validationWarnings = validation.warnings;

  if (verdict.lastBuildError) {
    const buildErrorGate = await reconcileStaleBuildErrorGate({ session, run, projectDir });
    if (buildErrorGate.gate) {
      validation.valid = false;
      validation.warnings.push(`npm run build failed: ${verdict.lastBuildError}`);
      verdict.validationWarnings = validation.warnings;
    }
  }

  // The final preview gate runs independently after the main repair ladder.
  // If it catches a persistent hydration mismatch that the first smoke pass
  // missed, feed that exact browser evidence into one fresh repair pass
  // instead of pretending the failure came from npm or silently failing with
  // zero repair attempts. Consume it once so a successful repair can be
  // validated normally on the next loop iteration.
  if (state.pendingInitialWarnings.length > 0) {
    validation.valid = false;
    validation.warnings.push(...state.pendingInitialWarnings);
    state.pendingInitialWarnings = [];
    verdict.validationWarnings = validation.warnings;
  }

  if (validation.warnings.length > 0) {
    log.warn('Build validation warnings', {
      sessionId: session.sessionId,
      warnings: validation.warnings,
      repairAttempt: state.repairAttempt,
    });
    for (const w of validation.warnings) {
      sendAll('progress', { message: `Warning: ${w}`, data: w });
    }
  }
  return { files, projectType, validation };
}

async function refreshLiveNextPreview(state, validation) {
  const { session, sendAll, projectDir } = state;
  const verdict = repairRun(state).verdict;
  sendAll('progress', {
    message: state.repairAttempt > 0
      ? 'Refreshing the Next.js preview after repair...'
      : 'Refreshing the Next.js preview for final checks...',
    data: 'next-preview-restarting',
  });
  try {
    await restartLivePreviewServer({ session, projectDir });
    throwIfAborted(state);
    sendAll('progress', {
      message: 'Updated preview is ready.',
      data: 'next-preview-refresh',
    });
  } catch (restartError) {
    const warning = `Next preview refresh failed: ${String(restartError?.message || restartError).slice(-2500)}`;
    verdict.lastBuildError = sanitizeBuildOutput(warning);
    validation.valid = false;
    validation.warnings.push(warning);
    verdict.validationWarnings = validation.warnings;
    log.warn('Next preview refresh failed before validation', {
      sessionId: session.sessionId,
      repairAttempt: state.repairAttempt,
      error: warning,
    });
  }
}

async function runServerSidePreviewCheck(state, { files, projectType, validation }) {
  const { session, sendAll, projectDir, projectId } = state;
  const verdict = repairRun(state).verdict;
  const ssvRun = await serverSideValidateWithRetry(
    () => serverSideValidate(projectId, projectDir, files, projectType),
  );
  throwIfAborted(state);
  if (ssvRun.ssv && ssvRun.ssv.errors.length > 0) {
    const ssvWarnings = ssvRun.ssv.errors.map(e => e.message);
    validation.valid = false;
    validation.warnings.push(...ssvWarnings);
    verdict.validationWarnings = validation.warnings;
    log.warn('Server-side validation found issues', {
      sessionId: session.sessionId,
      errors: ssvRun.ssv.errors,
      repairAttempt: state.repairAttempt,
    });
    for (const w of ssvWarnings) {
      sendAll('progress', { message: `Preview check: ${w}`, data: w });
    }
  } else if (ssvRun.platformError) {
    // The check itself broke (network timeout, preview router down) twice.
    // That is our failure, not the app's: never hand it to the model as
    // something to repair or spend a repair attempt on it. The browser
    // smoke below still has to load the preview before the build passes.
    log.warn('Server-side validation unavailable; relying on browser smoke', {
      sessionId: session.sessionId,
      error: ssvRun.platformError,
    });
    sendAll('progress', {
      message: 'Preview pre-check was unavailable; verifying in the browser instead.',
      data: 'ssv-unavailable',
    });
  }
}

async function runBrowserSmokeCheck(state, { files, projectType, validation }) {
  const { session, sendAll, projectDir, projectId, signal } = state;
  const verdict = repairRun(state).verdict;
  const previewUrl = `http://127.0.0.1:${env.PORT}/preview/${projectId}/`;
  let smoke = await smokePreviewWithInfraRetry({
    url: previewUrl,
    timeoutMs: 20_000,
    maxRoutes: 4,
    auditProfile: 'delivery',
    expectedIntent: previewIntentFromSession(session),
    expectedCapabilities: previewCapabilitiesFromSession(session),
    signal,
  });
  throwIfAborted(state);
  if (shouldRestartPreviewForRouteFailure({
    smoke,
    projectType,
    devServerPort: session.devServerPort,
    scaffoldId: session.scaffoldId,
    repairAttempt: state.repairAttempt,
  })) {
    log.warn('Framework preview returned a stale or unavailable response; restarting before model repair', {
      sessionId: session.sessionId,
      port: session.devServerPort,
      evidence: smoke.evidence,
    });
    const retry = await retrySmokeAfterControlledPreviewRestart({
      smoke,
      session,
      projectDir,
      projectType,
      repairAttempt: state.repairAttempt,
      smokeOptions: {
        url: previewUrl,
        timeoutMs: 20_000,
        maxRoutes: 4,
        auditProfile: 'delivery',
        expectedIntent: previewIntentFromSession(session),
        expectedCapabilities: previewCapabilitiesFromSession(session),
        signal,
      },
      throwIfAborted: () => throwIfAborted(state),
    });
    smoke = retry.smoke;
    if (retry.restartError) {
      verdict.lastBuildError = sanitizeBuildOutput(smoke.evidence);
      log.warn('Framework preview restart failed; feeding error into repair loop', {
        sessionId: session.sessionId,
        error: smoke.evidence,
      });
    }
  }
  if (!smoke.ok) {
    const warning = `Browser preview check failed: ${smoke.reason}${smoke.evidence ? ` — ${smoke.evidence}` : ''}`;
    validation.valid = false;
    validation.warnings.push(warning);
    verdict.validationWarnings = validation.warnings;
    log.warn('Browser preview validation found issues', {
      sessionId: session.sessionId,
      reason: smoke.reason,
      evidence: smoke.evidence,
      repairAttempt: state.repairAttempt,
    });
    sendAll('progress', { message: `Preview check: ${warning}`, data: 'browser-preview-check' });
  } else {
    // Browser QA may compile routes that were not loaded in the customer's
    // iframe. Reload once after the accepted graph passes so the next click
    // cannot inherit pre-QA Next dev chunks.
    if (shouldRefreshLiveNextPreview(session)) {
      sendAll('progress', {
        message: 'Final preview verified.',
        data: 'next-preview-refresh',
      });
    }
    // Soft warnings from a passing smoke run are the advisory telemetry
    // the quality-notes contract feeds on — dropping them here erased
    // the entire signal (audit Tier 2).
    return { valid: true, files, warnings: validation.warnings, qualityWarnings: smoke.warnings || [], rolledBack: false, repairAttempts: state.repairAttempt, qaFailedCandidates: session.qaFailedCandidates || [] };
  }
  return null;
}
