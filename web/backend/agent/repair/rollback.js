/**
 * Finalize an exhausted validateAndRepair: roll a follow-up back to its
 * pre-build commit (preserving the failed attempt), or restore an initial
 * build's best candidate.
 */
import { execFileSync } from 'child_process';
import { createLogger } from '../../lib/logger.js';
import { preserveFailedAttempt, recordPreservedAttempt } from '../attemptBranch.js';
import { refreshProjectFiles, gitRollback } from '../buildHelpers.js';
import { restorePreviewAfterRollback } from './preview.js';
import { initialRollbackTarget, readHeadCommit } from './state.js';

const log = createLogger('BuildRepairLoop');

const COMMIT_HASH_RE = /^[0-9a-f]{7,40}$/i;

/**
 * `git reset --hard <hash>` without a shell. The hash comes from session
 * state, so anything but a 7-40 char hex commit id is refused (throws; the
 * callers fall back or keep the current tree).
 */
function gitResetHard(projectDir, hash) {
  if (typeof hash !== 'string' || !COMMIT_HASH_RE.test(hash)) {
    throw new Error(`Refusing git reset to invalid commit hash: ${String(hash).slice(0, 80)}`);
  }
  execFileSync('git', ['reset', '--hard', hash], { cwd: projectDir, stdio: 'ignore', timeout: 10_000 });
}

// Shared exhausted-path: roll back follow-ups to the pre-build commit,
// return failure for initial builds. Pulled out so both "attempts used up"
// and "repair turn changed nothing" (futile to revalidate) can take it.
export async function rollbackAndReturn(state, files, warnings) {
  const { session, sendAll, isFollowUp, projectDir, projectId, safeCommitHash } = state;
  log.warn('Repair exhausted, rolling back', {
    sessionId: session.sessionId,
    attempts: state.repairAttempt,
  });
  if (isFollowUp) {
    // Keep the failed attempt reachable before the reset discards it, so
    // the user can still keep it or inspect the diff.
    const preservedAttempt = preserveFailedAttempt({
      projectDir,
      baseCommit: safeCommitHash,
      warnings,
    });
    if (preservedAttempt) {
      recordPreservedAttempt(session, preservedAttempt);
      sendAll('attempt-preserved', { projectId, ...preservedAttempt });
      log.info('Preserved failed follow-up attempt', {
        sessionId: session.sessionId,
        ref: preservedAttempt.ref,
        fileCount: preservedAttempt.fileCount,
      });
    }
    try {
      if (safeCommitHash) {
        gitResetHard(projectDir, safeCommitHash);
      } else {
        await gitRollback(projectDir);
      }
    } catch { await gitRollback(projectDir); }
    const rollbackPreview = await restorePreviewAfterRollback({ session, projectDir, sendAll });
    const restoredFiles = await refreshProjectFiles(projectDir, projectId);
    return { valid: false, files: restoredFiles, warnings, rolledBack: true, rollbackPreview, preservedAttempt, repairAttempts: state.repairAttempt, qaFailedCandidates: session.qaFailedCandidates || [] };
  }
  // Initial build: reset to the best candidate seen so failed repair
  // mutations don't ship, but never past the user's app (see
  // recordInitialCandidate).
  const resetTarget = initialRollbackTarget(state.bestInitialCandidate, await readHeadCommit(state));
  if (resetTarget) {
    try {
      gitResetHard(projectDir, resetTarget);
      log.info('Restored best initial candidate after exhausted repair', {
        sessionId: session.sessionId,
        candidate: resetTarget,
        warningCount: state.bestInitialCandidate.warningCount,
      });
      // dist/ is gitignored: without a rebuild it still holds the discarded
      // repair's bundle, which the preview would serve as this candidate.
      const rollbackPreview = await restorePreviewAfterRollback({ session, projectDir, sendAll });
      const restoredFiles = await refreshProjectFiles(projectDir, projectId);
      // Report the restored tree's own findings, not the discarded one's.
      const restoredWarnings = state.bestInitialCandidate.warnings || warnings;
      return { valid: false, files: restoredFiles, warnings: restoredWarnings, rolledBack: false, restoredBestCandidate: true, rollbackPreview, repairAttempts: state.repairAttempt, qaFailedCandidates: session.qaFailedCandidates || [] };
    } catch (err) {
      log.warn('Best-candidate restore failed; keeping current tree', {
        sessionId: session.sessionId,
        error: err?.message || String(err),
      });
    }
  }
  return { valid: false, files, warnings, rolledBack: false, repairAttempts: state.repairAttempt, qaFailedCandidates: session.qaFailedCandidates || [] };
}
