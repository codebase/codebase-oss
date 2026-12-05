/**
 * The repair turn of validateAndRepair: planning a pass against the repair
 * budgets, announcing it, and either applying a deterministic fix or running
 * a bounded agent loop on the repair model.
 */
import { agentLoop } from '../agentLoop.js';
import { createProviderClientWithFallback as createProviderClient } from '../providers.js';
import { recordProviderFallback } from '../providerFallbackReceipt.js';
import { createToolHandlers } from '../toolHandlers.js';
import { createSubagentHandler } from '../subagent.js';
import { createCommandGuardHook } from '../scaffoldCommandGuard.js';
import { createLogger } from '../../lib/logger.js';
import { flag } from '../../lib/env.js';
import { processAgentEvents } from '../buildEventProcessor.js';
import { createSourceDiagnosticsConsumer } from '../diagnosticsRunner.js';
import { BuildPhase } from '../buildPhase.js';
import { transitionPhase } from '../buildRuntimeState.js';
import {
  readHeadCommit,
  recordInitialCandidate,
  shouldTryDeterministicRepair,
  shouldTryModelRepair,
  repairRun,
  throwIfAborted,
  transitionTiming,
} from './state.js';
import { nextAppRoutePaths, shouldTypecheckLiveNextRepair } from './checks.js';
import { preserveQaFailedCandidate, snapshotRepairSource } from './snapshots.js';
import { tryDeterministicBuildRepairSafely } from './deterministic.js';
import { buildRepairPrompt, defaultStarterRootTarget } from './guidance.js';
import {
  createPostTimeoutRootRepairGuard,
  repairModelTarget,
  prepareRepairConversation,
  selectPostTimeoutRootRepairTools,
} from './context.js';

const log = createLogger('BuildRepairLoop');

const MAX_REPAIR_TURNS = 6;
const REPAIR_TIMEOUT_MS = 120_000;
const ROOT_REPAIR_TOOL_DEADLINE_MS = 25_000;

/**
 * Prepare a repair pass after a failed QA pass: preserve the failed
 * candidate, snapshot sources, try a deterministic fix, and check the
 * budgets. Returns null when no repair of either kind may run.
 */
export async function planRepairAttempt(state, { files, validation }) {
  const { session, sendAll, isFollowUp, projectDir, projectId, maxRepairAttempts } = state;
  await preserveQaFailedCandidate({
    session,
    projectDir,
    projectId,
    repairAttempt: state.repairAttempt,
    warnings: validation.warnings,
    sendAll,
  });
  throwIfAborted(state);

  const nextAppRoutesBeforeRepair = shouldTypecheckLiveNextRepair(session)
    ? nextAppRoutePaths(files)
    : null;
  // HEAD here is the exact tree that produced this iteration's warnings —
  // repair commits land later — so the pairing is sound.
  if (!isFollowUp) {
    state.bestInitialCandidate = recordInitialCandidate(state.bestInitialCandidate, {
      hash: await readHeadCommit(state),
      warningCount: validation.warnings.length,
      warnings: validation.warnings,
    });
  }
  const repairSourceBefore = await snapshotRepairSource(projectDir);
  const canTryDeterministicRepair = shouldTryDeterministicRepair({
    maxRepairAttempts,
    deterministicRepairAttempts: state.deterministicRepairAttempts,
  });
  const deterministic = canTryDeterministicRepair
    ? await tryDeterministicBuildRepairSafely({ session, run: repairRun(state), projectDir, warnings: validation.warnings })
    : { applied: false };
  throwIfAborted(state);

  // Deterministic housekeeping and model repairs share a hard total-pass
  // ceiling, but only model calls consume the model budget. This lets a
  // starter-root cleanup and external-font cleanup converge before one real
  // browser-layout repair without adding a model call or an unbounded loop.
  const normalModelRepair = shouldTryModelRepair({
    modelRepairAttempts: state.modelRepairAttempts,
    maxRepairAttempts,
  });
  if (!deterministic.applied && !normalModelRepair) {
    return null;
  }
  return { nextAppRoutesBeforeRepair, repairSourceBefore, deterministic };
}

/**
 * Run one repair pass: count it against the right budget, announce it, then
 * apply the deterministic fix or run a model repair turn.
 */
export async function runRepairAttempt(state, { files, validation }, { deterministic }) {
  const { session, sendAll, maxRepairAttempts } = state;
  // ── REPAIR TURN ──
  state.repairAttempt++;
  if (deterministic.applied) state.deterministicRepairAttempts++;
  else {
    state.modelRepairAttempts++;
  }
  const repairTarget = deterministic.applied ? null : repairModelTarget(session);
  transitionTiming(state, 'repair');
  transitionPhase(session, BuildPhase.REPAIR, `repair-attempt-${state.repairAttempt}`);
  log.info('Starting self-healing repair', {
    sessionId: session.sessionId,
    attempt: state.repairAttempt,
    maxAttempts: maxRepairAttempts + 1,
    modelAttempts: state.modelRepairAttempts,
    deterministicAttempts: state.deterministicRepairAttempts,
    repairKind: deterministic.applied ? 'deterministic' : 'model',
    repairModel: repairTarget?.model || null,
    ...(repairTarget?.escalationSkipped ? { escalationSkipped: repairTarget.escalationSkipped } : {}),
    warnings: validation.warnings,
  });

  const issueCount = validation.warnings.length;
  const issueLabel = `${issueCount || 'some'} issue${issueCount !== 1 ? 's' : ''}`;
  const repairModelLabel = repairTarget?.model === 'deepseek-v4-pro'
    ? 'DeepSeek V4 Pro'
    : 'The repair model';
  const repairProgressStep = deterministic.applied
    ? `Applying a targeted platform fix for ${issueLabel}...`
    : `${repairModelLabel} is repairing ${issueLabel}...`;
  const progress = repairRun(state)?.progress;
  if (progress) progress.lastStep = repairProgressStep;
  sendAll('repair-started', {
    attempt: state.repairAttempt,
    maxAttempts: maxRepairAttempts + 1,
    issues: validation.warnings,
    repairKind: deterministic.applied ? 'deterministic' : 'model',
    repairModel: repairTarget?.model || null,
  });

  // Deterministic fast-path: if this failure has a known, reliable fix
  // (e.g. the Next static-export prerender crash), apply it directly and
  // skip the model turn — it's faster and the model can't reliably fix it.
  let repairResult;
  if (deterministic.applied) {
    sendAll('progress', { message: `Auto-fix: ${deterministic.note}`, data: 'auto-repair' });
    log.info('Applied deterministic build repair', { sessionId: session.sessionId, attempt: state.repairAttempt, file: deterministic.file });
    repairResult = { fileCount: 1 };
  } else {
    repairResult = await runModelRepairTurn(state, { files, validation, repairTarget });
  }
  return repairResult;
}

/**
 * One bounded model repair turn on a fresh repair conversation. Returns the
 * agent loop's result; the caller measures real source changes itself.
 */
export async function runModelRepairTurn(state, { files, validation, repairTarget }) {
  const { session, sendAll, projectDir, signal, allTools } = state;
  const repairPrompt = buildRepairPrompt({
    session,
    files,
    warnings: validation.warnings,
    lastBuildError: repairRun(state)?.verdict.lastBuildError,
  });

  const repairTimeoutSignal = AbortSignal.timeout(REPAIR_TIMEOUT_MS);
  const repairSignal = signal
    ? AbortSignal.any([signal, repairTimeoutSignal])
    : repairTimeoutSignal;
  const escalatedRepair = repairTarget.model !== session.model
    || repairTarget.provider !== session.provider;
  const provider = createProviderClient(repairTarget.provider, {
    onFallback: (fallback) => recordProviderFallback(
      session,
      { ...fallback, phase: 'repair' },
      sendAll,
    ),
  });
  const receipt = repairRun(state)?.routingReceipt;
  if (escalatedRepair && receipt) {
    receipt.recoveryEscalation = {
      reason: 'in-house-qa-repair',
      fromModel: session.model,
      toModel: repairTarget.model,
      at: Date.now(),
    };
    receipt.actualModel = repairTarget.model;
  }
  if (escalatedRepair) {
    log.warn('Escalating QA repair', {
      sessionId: session.sessionId,
      fromModel: session.model,
      toModel: repairTarget.model,
    });
  }
  const untouchedRootTarget = defaultStarterRootTarget(validation.warnings);
  const untouchedRootRepair = Boolean(untouchedRootTarget);
  const repairConversation = await prepareRepairConversation({
    session,
    projectDir,
    repairTarget,
    repairPrompt,
    // Repair only needs the current project, original intent, and exact QA
    // evidence. Reusing the full generation transcript can push a focused
    // repair past the provider's first-tool timeout before it edits a file.
    forceFreshContext: true,
    repairAttempt: state.repairAttempt,
  });
  const postTimeoutRootGuard = createPostTimeoutRootRepairGuard({
    enabled: untouchedRootRepair,
    targetPath: untouchedRootTarget,
  });
  const commandGuard = createCommandGuardHook(session, repairRun(state));
  const toolHandlers = createToolHandlers(projectDir, {
    sessionId: session.sessionId,
    projectId: session.projectId,
    scaffoldId: session.scaffoldId,
    session,
    sendAll,
  });
  toolHandlers.dispatch_agent = createSubagentHandler({
    session,
    provider,
    model: repairTarget.model,
    projectPath: projectDir,
    currentDepth: 0,
    signal: repairSignal,
    // The subagent's shell guard protects only what its scaffold lists.
    scaffoldId: session.scaffoldId,
    sessionId: session.sessionId,
    projectId: session.projectId,
  });

  // Diagnostics injection (Phase 2.2) — same gate as the primary
  // loop. The repair turn edits files; running tsc after each completed
  // assistant edit batch gives the model a fast signal about whether its repair actually
  // landed type-safe code. On by default as of 2026-05-08; set
  // FEATURE_DIAGNOSTICS_INJECTION=false to disable.
  const repairPostEdit = flag('FEATURE_DIAGNOSTICS_INJECTION', true) && projectDir
    ? createSourceDiagnosticsConsumer({
        projectRoot: projectDir,
        signal: repairSignal,
      })
    : null;

  const repairLoop = agentLoop({
    provider,
    model: repairTarget.model,
    conversation: repairConversation,
    tools: selectPostTimeoutRootRepairTools(allTools, untouchedRootRepair, untouchedRootTarget),
    toolHandlers,
    signal: repairSignal,
    maxTurns: MAX_REPAIR_TURNS,
    requiredToolUntilSuccess: untouchedRootRepair ? 'write_file' : null,
    noToolCallDeadlineMs: untouchedRootRepair ? ROOT_REPAIR_TOOL_DEADLINE_MS : undefined,
    // Refuses build-collision commands (next build / npm run build /
    // rm -rf .next) for proxy-mode scaffolds. The repair loop is where
    // the screenshot-mode failure originates — without this guard the
    // model can still ignore the strengthened repair prompt and trigger
    // the dev/build collision.
    beforeToolCall: (toolCall) => postTimeoutRootGuard(toolCall) || commandGuard(toolCall),
    postEdit: repairPostEdit,
  });

  const repairResult = await processAgentEvents(repairLoop, {
    session,
    run: repairRun(state),
    sendAll,
    actionLog: [],
    phase: null,
    onAction: () => {},
    emitTurnStartPlaceholder: false,
  });
  throwIfAborted(state);
  if (repairTimeoutSignal.aborted) {
    log.warn('Repair time limit reached; validating partial changes', {
      sessionId: session.sessionId,
      timeoutMs: REPAIR_TIMEOUT_MS,
      filesFixed: repairResult.fileCount,
    });
    sendAll('progress', {
      message: 'Repair time limit reached — checking the changes made so far…',
      data: 'repair-time-limit',
    });
  }
  return repairResult;
}
