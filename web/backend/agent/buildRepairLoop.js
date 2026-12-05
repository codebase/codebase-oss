/**
 * Build Repair Loop
 *
 * Validates a completed build and, if warnings exist, feeds them back to the
 * agent on the same conversation for a self-healing fix attempt. Retries up
 * to MAX_REPAIR_ATTEMPTS, then rolls back (for follow-ups) or returns failure.
 *
 * Extracted from nativeStreamProcessor.js. The phases and helpers live under
 * ./repair/; this module keeps the orchestrator and re-exports the helpers
 * under their historical names.
 */
import { env } from '../lib/env.js';
import { buildRunFor } from './buildRun.js';
import { createRepairState, withTiming } from './repair/state.js';
import { runValidationPass } from './repair/validationPass.js';
import { planRepairAttempt, runRepairAttempt } from './repair/repairTurn.js';
import { checkRepairSourceChanges, commitAndRebuildAfterRepair } from './repair/postRepair.js';
import { rollbackAndReturn } from './repair/rollback.js';

export {
  runRepairBuild,
  runRepairTypecheck,
  effectiveProjectType,
  shouldRunPostRepairBuild,
  shouldAttemptPostRepairBuild,
  reconcileStaleBuildErrorGate,
  shouldTypecheckLiveNextRepair,
  nextAppRoutePaths,
  nextAppRouteChange,
  invalidateNextGeneratedRouteTypes,
  resolveContainedPreviewCwd,
  runControlledLiveNextTypecheck,
  serverSideValidateWithRetry,
} from './repair/checks.js';

export {
  pruneFailedCandidateSnapshots,
  snapshotRepairSource,
  diffRepairSourceSnapshots,
  preserveQaFailedCandidate,
} from './repair/snapshots.js';

export {
  isLocalPreviewNavigationAbort,
  isTransientHydrationMismatch,
  isTransientPreviewInfraFailure,
  previewInfraRetryDelaysFor,
  shouldRestartPreviewForRouteFailure,
  smokePreviewWithInfraRetry,
  shouldRefreshLiveNextPreview,
  shouldRefreshLiveStaticPreview,
  restartLivePreviewServer,
  retrySmokeAfterControlledPreviewRestart,
  shouldRebuildStaticOutputAfterRollback,
  restorePreviewAfterRollback,
} from './repair/preview.js';

export {
  selectRepairTurnTools,
  selectPostTimeoutRootRepairTools,
  repairModelTarget,
  shouldUseFreshTimeoutRepairContext,
  prepareRepairConversation,
  createPostTimeoutRootRepairGuard,
} from './repair/context.js';

export {
  buildRepairEvidenceGuidance,
  defaultStarterRootTarget,
  getScaffoldRepairReminders,
  buildRepairPrompt,
} from './repair/guidance.js';

export {
  addKaplayAreaForMissingOnClick,
  addKaplayAreasForOnClickHandlers,
  replaceInvalidKaplayFitScale,
  removeUnsupportedKaplaySolidComponents,
  replaceUnsupportedKaplayDrawRectSizeOptions,
  removeDuplicateKaplayComponentRadius,
  replaceUnsupportedKaplayCurveObjects,
} from './repair/kaplayFixes.js';

export {
  tryDeterministicBuildRepair,
  tryDeterministicBuildRepairSafely,
} from './repair/deterministic.js';

export {
  recordInitialCandidate,
  initialRollbackTarget,
  shouldTryDeterministicRepair,
  shouldTryModelRepair,
  shouldRetryUntouchedRootNoOpRepair,
  shouldRetryMissingRouteNoOpRepair,
} from './repair/state.js';

/**
 * Validate a completed build and attempt self-healing repairs if broken.
 * Feeds validation errors back to the agent on the same conversation for a fix attempt.
 *
 * The build run (verdict, repair bookkeeping, abort signal) is the session's
 * current run; direct callers that hand a bare session get a view onto it.
 *
 * @returns {Promise<{valid: boolean, files: object[], warnings: string[], rolledBack: boolean, repairAttempts: number, qaFailedCandidates?: object[]}>}
 */
export async function validateAndRepair(
  session,
  sendAll,
  isFollowUp,
  allTools,
  { initialWarnings = [] } = {},
) {
  const run = buildRunFor(session);
  // Keep repair bounded, but allow one follow-up model pass when validation
  // exposes a second compiler error after the first repair. Deterministic
  // cleanup may still run first without consuming this model-call budget.
  // Past the build deadline only validation and deterministic fixes run.
  const maxRepairAttempts = run?.repair.skipModelRepair ? 0 : Math.min(env.MAX_REPAIR_ATTEMPTS, 2);
  const state = await createRepairState({
    session,
    run,
    sendAll,
    isFollowUp,
    allTools,
    initialWarnings,
    maxRepairAttempts,
  });

  while (true) {
    const pass = await runValidationPass(state);
    if (pass.result) return withTiming(state, pass.result);
    const { files, validation } = pass;

    const attempt = await planRepairAttempt(state, pass);
    if (!attempt) {
      return withTiming(state, await rollbackAndReturn(state, files, validation.warnings));
    }
    const { deterministic, nextAppRoutesBeforeRepair, repairSourceBefore } = attempt;

    const repairResult = await runRepairAttempt(state, pass, attempt);

    const sourceChange = await checkRepairSourceChanges(state, { validation, repairSourceBefore, repairResult });
    if (sourceChange === 'retry') continue;
    if (sourceChange === 'no-op') {
      return withTiming(state, await rollbackAndReturn(state, files, validation.warnings));
    }

    await commitAndRebuildAfterRepair(state, { deterministic, nextAppRoutesBeforeRepair, repairResult });

    // Loop back to validate...
  }
}
