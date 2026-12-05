/**
 * validateAndRepair loop state: the explicit object its phases share (pass
 * counters, timing, the safe rollback commit), plus the pass budgets, no-op
 * retry allowances and best-initial-candidate bookkeeping that decide
 * whether another repair pass runs.
 */
import { buildRunFor } from '../buildRun.js';
import { defaultStarterRootTarget } from './guidance.js';

/**
 * Everything validateAndRepair carries between passes. Fields that never
 * change after setup are listed first; the counters and flags below them are
 * the only values phases mutate. `run` is the build turn this loop validates
 * (agent/buildRun.js); its verdict and repair bookkeeping live there.
 */
export async function createRepairState({
  session,
  run = buildRunFor(session),
  sendAll,
  isFollowUp,
  allTools,
  initialWarnings = [],
  maxRepairAttempts,
}) {
  const projectDir = session.projectDir;
  const projectId = session.projectId;
  const signal = run?.abort.controller?.signal;

  // Remember safe commit (pre-build) for rollback. Prefer the SHA recorded
  // before the build commit was made; HEAD~1 is only a fallback, and it is
  // wrong whenever that commit was a no-op — it would then reset past the
  // user's last good build. bd code-pta8.
  let safeCommitHash = run?.preBuildCommitHash || null;
  if (!safeCommitHash) {
    try {
      const { execSync } = await import('child_process');
      safeCommitHash = execSync('git rev-parse HEAD~1', {
        cwd: projectDir, encoding: 'utf-8', timeout: 5000,
      }).trim();
    } catch { /* gitRollback fallback still works */ }
  }

  return {
    session,
    run,
    sendAll,
    isFollowUp,
    allTools,
    projectDir,
    projectId,
    signal,
    maxRepairAttempts,
    safeCommitHash,
    repairAttempt: 0,
    modelRepairAttempts: 0,
    deterministicRepairAttempts: 0,
    bestInitialCandidate: null,
    untouchedRootNoOpRetryUsed: false,
    missingRouteNoOpRetryUsed: false,
    timingPhase: null,
    timingStartedAt: 0,
    qaDurationMs: 0,
    repairDurationMs: 0,
    pendingInitialWarnings: Array.isArray(initialWarnings)
      ? initialWarnings.map((warning) => String(warning || '')).filter(Boolean)
      : [],
  };
}

/** The build run a repair state validates (direct callers may hand a bare state). */
export function repairRun(state) {
  return state.run ?? buildRunFor(state.session);
}

export function throwIfAborted(state) {
  const { signal } = state;
  if (!signal?.aborted) return;
  const error = new Error(signal.reason?.message || 'Build stopped before validation finished.');
  error.name = 'AbortError';
  throw error;
}

export async function readHeadCommit(state) {
  try {
    const { execSync } = await import('child_process');
    return execSync('git rev-parse HEAD', {
      cwd: state.projectDir, encoding: 'utf-8', timeout: 5000,
    }).trim();
  } catch { return null; }
}

export function transitionTiming(state, nextPhase = null) {
  const now = Date.now();
  if (state.timingPhase === 'qa') state.qaDurationMs += Math.max(0, now - state.timingStartedAt);
  if (state.timingPhase === 'repair') state.repairDurationMs += Math.max(0, now - state.timingStartedAt);
  state.timingPhase = nextPhase;
  state.timingStartedAt = nextPhase ? now : 0;
}

export function withTiming(state, result) {
  transitionTiming(state, null);
  return { ...result, qaDurationMs: state.qaDurationMs, repairDurationMs: state.repairDurationMs };
}

/**
 * Initial builds have no prior user state to roll back to — the pre-build
 * commit is the pristine scaffold, and restoring it would discard the user's
 * whole app. But failed repair mutations must not ship either: a repair pass
 * can leave the tree worse than the candidate it started from. Track the
 * candidate with the fewest validation warnings seen this session; on
 * exhaustion the loop resets to it, so repairs that helped survive and
 * repairs that made things worse are discarded.
 */
export function recordInitialCandidate(best, { hash, warningCount, warnings } = {}) {
  if (!hash) return best;
  if (!best || warningCount < best.warningCount) {
    return Array.isArray(warnings) ? { hash, warningCount, warnings: [...warnings] } : { hash, warningCount };
  }
  return best;
}

export function initialRollbackTarget(best, currentHash) {
  if (!best?.hash || !currentHash || best.hash === currentHash) return null;
  return best.hash;
}

export function shouldTryDeterministicRepair({
  maxRepairAttempts,
  deterministicRepairAttempts = 0,
}) {
  return deterministicRepairAttempts < maxRepairAttempts + 1;
}

/**
 * Each budget is governed solely by its own counter. Sharing the repairAttempt
 * ceiling let deterministic housekeeping starve the model: three cosmetic
 * auto-fixes pushed repairAttempt past the cap and the build failed with
 * modelRepairAttempts still at zero — the model never saw the real problem.
 * The loop stays bounded because every pass increments exactly one counter
 * and both are capped.
 */
export function shouldTryModelRepair({
  modelRepairAttempts = 0,
  maxRepairAttempts,
}) {
  return modelRepairAttempts < maxRepairAttempts;
}

export function shouldRetryUntouchedRootNoOpRepair({
  warnings = [],
  deterministicRecoveryReason = '',
  modelRepairAttempts = 0,
  maxRepairAttempts = 0,
  retryUsed = false,
} = {}) {
  return !retryUsed
    && deterministicRecoveryReason === 'validate-files-after-model-timeout'
    && Boolean(defaultStarterRootTarget(warnings))
    && modelRepairAttempts < maxRepairAttempts;
}

export function shouldRetryMissingRouteNoOpRepair({
  warnings = [],
  modelRepairAttempts = 0,
  maxRepairAttempts = 0,
  retryUsed = false,
} = {}) {
  const joined = warnings.map((warning) => String(warning || '')).join('\n');
  return !retryUsed
    && /\bbrowser-route-error\b[\s\S]*\b404 document\b/i.test(joined)
    && modelRepairAttempts < maxRepairAttempts;
}
