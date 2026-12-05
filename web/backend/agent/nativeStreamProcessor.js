/**
 * Native Stream Processor
 *
 * Public build-turn entrypoint. The per-phase implementation lives in
 * ./nativeStream/* so this file stays focused on orchestration.
 */
import { env } from '../lib/env.js';
import { createLogger } from '../lib/logger.js';
import { detectNewFiles } from './buildHelpers.js';
import { createBuildDeadline, shouldSalvageAbortedBuild } from './buildDeadline.js';
import { createBuildEventSink, emitBuildEvent } from './buildEventSink.js';
import { buildRunFor, createBuildRun } from './buildRun.js';
import { createBuildTimeline } from './buildTimeline.js';
import { createSessionBroadcast } from './build/sessionBroadcast.js';
import { emitBuildTimeline } from './build/timelinePhases.js';
import { rotateForNewBuild } from './sessionEventLog.js';
import { getSteeringSnapshot } from './steeringMessages.js';
import { resetTasks } from './taskStore.js';
import { isFollowUpSession } from './sessionShape.js';
import {
  ABORT_CAUSE_CODES,
  classifyBuildTermination,
  getAbortCause,
  setAbortCause,
} from './nativeStream/abortCause.js';
import { terminalFailureReason } from '../lib/buildFailure.js';
import { abandonQueuedPreparation, runBuildAccessGates } from './nativeStream/accessGates.js';
import {
  createBuildIdAndShipBaseline,
  emitInitialBuildEvents,
  ensureScaffoldReady,
} from './nativeStream/buildPreparation.js';
import { callInternalProjectsMutation, settleProjectStatus } from './nativeStream/convexProjectMutations.js';
import { prepareConversation } from './nativeStream/conversationSetup.js';
import {
  handleBuildTurnError,
  handleSuccessfulBuild,
  handleTerminalDoneEvent,
} from './nativeStream/completionHandlers.js';
import { salvageDoneEvent } from './nativeStream/buildSignals.js';
import {
  captureProjectWorktreeState,
  captureCancellationRollbackBaseline,
  createAgentRuntime,
  emitGovernorSummary,
  findProjectWorktreeChanges,
  runModelStreamWithWatchdogs,
} from './nativeStream/modelStreamRunner.js';
import { restoreUserCancelledProject } from './nativeStream/cancellationRollback.js';
import {
  startNarrationInterval,
  startOpeningNarration,
} from './nativeStream/narration.js';
import { markBuildQueued, markBuildStarted } from './buildRuntimeState.js';
import {
  createProviderBuildScheduler,
  enrollAfterProviderPreparation,
} from './providerBuildScheduler.js';
import { providerWaitProgress } from './queueProgress.js';
import { assertBuildAdmissionOpen } from './buildDrainState.js';
import {
  getHealthyAutoModelIds,
  receiptForExplicitModel,
  resolveAutoCapacityOverflow,
  routeAutoSession,
} from '../services/autoModelRouter.js';
import {
  resolveSemanticRecommendation,
} from '../services/semanticRouter.js';
import { checkBuildAllowed } from '../services/creditService.js';
import { isProviderHealthyForRouting } from '../services/providerHealthMonitor.js';
import { persistBuildRuntimeIdle } from './nativeStream/terminalCompletion.js';
import {
  finalizeRoutingTelemetry,
  markRoutingExecutionStarted,
  markRoutingQueued,
} from './routingTelemetry.js';
import { persistFinalRoutingReceiptFailOpen } from './routingReceiptStore.js';
import { recordBuildOutcome } from '../lib/buildOutcomes.js';

const log = createLogger('NativeStreamProcessor');

const MAX_CONCURRENT_BUILDS = env.MAX_CONCURRENT_BUILDS;
const globalBuildScheduler = createProviderBuildScheduler({ global: MAX_CONCURRENT_BUILDS });
const providerBuildScheduler = createProviderBuildScheduler({
  codebase: env.CODEBASE_PROVIDER_MAX_CONCURRENT_BUILDS,
  'codebase-qwen': env.QWEN_PROVIDER_MAX_CONCURRENT_BUILDS,
});
let d4fAdmissionReservations = 0;

export function routingPromptForBuild({ prompt, session, isFollowUp }) {
  const originalPrompt = String(session?.originalPrompt || '').trim();
  const followUpPrompt = String(session?.lastFollowUpPrompt || '').trim();
  if (isFollowUp && followUpPrompt) return followUpPrompt;
  return !isFollowUp && originalPrompt ? originalPrompt : String(prompt || '');
}

/**
 * QA-failure signal for model routing: how badly did the PREVIOUS build go?
 *
 * Only the last build counts. The router escalates to Pro at two failures,
 * and the signal used to be the session-wide snapshot count — append-only —
 * so a session that had two bad builds on day one was escalated for every
 * turn after, no matter how clean the recent builds were (H1).
 */
export function qaFailuresForRouting(session = {}) {
  const outcome = session.lastBuildOutcome;
  if (!outcome) return 0;
  return Math.max(0, Number(outcome.qaFailures) || 0)
    + (outcome.status === 'failed' ? 1 : 0);
}

export function getBuildQueueStats() {
  const { active, pending } = globalBuildScheduler.stats('global');
  return {
    active,
    pending,
    providers: providerBuildScheduler.allStats(),
  };
}

/**
 * Run a build turn using the native agent loop.
 *
 * @param {string} prompt - Build instruction.
 * @param {object} session - SessionEntry from sessionManager.
 * @param {object} target - BuildEventSink or legacy WebSocket-like target.
 */
export async function runBuildTurn(prompt, session, target, {
  trafficClass = session.isQaSession === true ? 'qa' : 'organic',
  signal,
} = {}) {
  const eventSink = createBuildEventSink(target);
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  session.pendingBuildController = controller;
  try {
    controller.signal.throwIfAborted();
    assertBuildAdmissionOpen();
    return await scheduleBuildTurn(prompt, session, eventSink, { trafficClass, controller });
  } catch (error) {
    if (controller.signal.aborted && controller.signal.reason?.code === 'user-cancelled') {
      await abandonQueuedPreparation({ session, eventSink, error, abortCause: controller.signal.reason, log });
      finalizeRoutingTelemetry(session.currentRoutingReceipt, {
        terminalStatus: 'cancelled', repairAttempts: 0, fileCount: 0,
      });
      await persistFinalRoutingReceiptFailOpen(session);
      return;
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    if (session.pendingBuildController === controller) delete session.pendingBuildController;
  }
}

async function scheduleBuildTurn(prompt, session, eventSink, { trafficClass, controller }) {
  const { signal } = controller;
  const isFollowUp = isFollowUpSession(session);
  const routingPrompt = routingPromptForBuild({ prompt, session, isFollowUp });
  let routingReceipt = routeAutoSession(session, {
    prompt: routingPrompt,
    isFollowUp,
    availableModelIds: getHealthyAutoModelIds({
      isProviderHealthy: isProviderHealthyForRouting,
    }),
  }) || receiptForExplicitModel(session, { isFollowUp });
  if (routingReceipt) {
    routingReceipt.trafficClass = trafficClass === 'qa' ? 'qa' : 'organic';
    routingReceipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: routingReceipt,
      prompt: routingPrompt,
      isFollowUp,
      qaFailures: qaFailuresForRouting(session),
      checkPremiumAllowed: (modelId) => checkBuildAllowed(session.userId, modelId),
      isProviderHealthy: isProviderHealthyForRouting,
    });
    signal.throwIfAborted();
    emitBuildEvent(eventSink, 'model-routing', routingReceipt);
    if (routingReceipt.noHealthyProvider) {
      log.warn('No healthy model provider at build admission — serving blind default', {
        sessionId: session.sessionId,
        model: routingReceipt.model,
        preferredModel: routingReceipt.preferredModel,
      });
    }
    log.info('Codebase Auto routed build', {
      sessionId: session.sessionId,
      ...routingReceipt,
    });
  }
  const d4fQueue = providerBuildScheduler.stats('codebase');
  const d4fCapacityUsed = d4fQueue.active
    + d4fQueue.pending
    + d4fAdmissionReservations;
  const capacityDecision = await resolveAutoCapacityOverflow({
    session,
    receipt: routingReceipt,
    capacityUsed: d4fCapacityUsed,
    capacityLimit: d4fQueue.limit,
    targetHealthy: isProviderHealthyForRouting('deepseek'),
    checkAllowed: checkBuildAllowed,
    reason: 'd4f-capacity-overflow',
  });
  signal.throwIfAborted();
  routingReceipt = capacityDecision.receipt;
  if (capacityDecision.rerouted) {
    emitBuildEvent(eventSink, 'model-routing', routingReceipt);
    log.info('Rerouted saturated D4F build to overflow model', {
      sessionId: session.sessionId,
      d4fQueue,
      d4fAdmissionReservations,
      selectedModel: routingReceipt.selectedModel,
    });
  }
  let d4fReservation = false;
  if (session.provider === 'codebase') {
    d4fAdmissionReservations += 1;
    d4fReservation = true;
  }
  const releaseD4fReservation = () => {
    if (!d4fReservation) return;
    d4fReservation = false;
    d4fAdmissionReservations = Math.max(0, d4fAdmissionReservations - 1);
  };
  const { active, pending } = getBuildQueueStats();
  if (pending > 0) {
    emitBuildEvent(eventSink, 'progress', {
      message: `Queued — ${active} builds ahead`,
      data: `Queued (${pending} waiting)`,
    });
  }
  const providerId = session.provider || 'unknown';
  const providerQueue = providerBuildScheduler.stats(providerId);
  const providerCapacityQueued = providerId === 'codebase'
    && d4fQueue.limit
    && d4fCapacityUsed >= d4fQueue.limit;
  const requiresProviderPreparation = providerCapacityQueued
    || (providerQueue.limit && providerQueue.active >= providerQueue.limit);
  const isQueued = pending > 0
    || requiresProviderPreparation;
  if (isQueued) {
    markBuildQueued(
      session,
      requiresProviderPreparation
        ? 'Preparing preview while waiting for model capacity'
        : 'Waiting for an available build slot',
      { queued: true },
    );
  }
  return enrollAfterProviderPreparation({
    requiresPreparation: requiresProviderPreparation,
    announcePreparation: () => {
      emitBuildEvent(eventSink, 'progress', {
        message: 'Preparing preview while waiting for model capacity',
        data: 'provider-capacity-preparing',
        queueKind: 'preparing',
      });
    },
    prepare: async () => {
      try {
        const access = await runBuildAccessGates({ session, eventSink, log });
        signal.throwIfAborted();
        if (access.halted) {
          releaseD4fReservation();
          return { halted: true };
        }
        session._queuedAccess = access;
        session.buildTimeline = createBuildTimeline({
          baseMeta: {
            sessionId: session.sessionId,
            projectId: session.projectId,
            model: session.model,
          },
        });
        const sendAll = createSessionBroadcast(session, eventSink);
        emitInitialBuildEvents({ session, sendAll, isFollowUp });
        await ensureScaffoldReady({
          session,
          projectId: session.projectId,
          projectDir: session.projectDir,
          isFollowUp,
          sendAll,
          log,
        });
        signal.throwIfAborted();
        const setProjectMutation = (name) => (args) =>
          callInternalProjectsMutation(name, args, { log });
        const currentBuildId = await createBuildIdAndShipBaseline({
          session,
          projectId: session.projectId,
          projectDir: session.projectDir,
          isFollowUp,
          sendAll,
          log,
          setPreviewState: setProjectMutation('setPreviewState'),
          setLatestBuildId: setProjectMutation('setLatestBuildId'),
        });
        signal.throwIfAborted();
        session._queuedBaseline = { currentBuildId };
        emitBuildEvent(eventSink, 'progress', {
          message: 'Preview prepared; waiting for model capacity',
          data: 'baseline-prepared-queued',
          queueKind: 'preparing',
        });
        return { halted: false };
      } catch (error) {
        releaseD4fReservation();
        if (!signal.aborted) await abandonQueuedPreparation({ session, eventSink, error, log });
        throw error;
      }
    },
    enroll: () => {
      signal.throwIfAborted();
      const enqueueStats = getBuildQueueStats();
      markRoutingQueued(routingReceipt, {
        globalQueue: enqueueStats,
        providerQueue: providerBuildScheduler.stats(providerId),
      });
      return providerBuildScheduler.schedule(
        providerId,
        () => {
          releaseD4fReservation();
          return globalBuildScheduler.schedule('global', () => {
            markRoutingExecutionStarted(routingReceipt);
            return _runBuildTurnInner(prompt, session, eventSink, controller);
          }, { signal });
        },
        {
          signal,
          onWait: (snapshot) => {
            if (signal.aborted) return;
            const progress = providerWaitProgress(snapshot);
            markBuildQueued(session, progress.message, progress);
            emitBuildEvent(eventSink, 'progress', progress);
          },
        },
      );
    },
  }).finally(releaseD4fReservation);
}

/**
 * Stop a running build.
 */
export function stopBuild(sessionId, sessions) {
  const entry = sessions.get(sessionId);
  const run = buildRunFor(entry);
  const controller = run?.abort.controller || entry?.pendingBuildController;
  if (controller && !controller.signal.aborted) {
    const cause = setAbortCause(run, 'user-cancelled', 'Build stopped by user.');
    controller.abort(cause);

    // Keep the run and running state attached until the build's finally
    // block settles. Repair and QA code read this same signal, and detaching
    // it here lets those phases continue after a successful cancel. It would
    // also allow another build to start while the old one is still unwinding.
    // The run's finalize() owns the eventual cleanup.

    // "Stop" needs to mean "stop everything." Without clearing the steering
    // queue, any follow-ups the user queued mid-build (or the repair loop's
    // preview-error injections) would auto-fire on the next manual prompt,
    // which feels like the build won't actually stop. Drop them all.
    if (Array.isArray(entry.steeringQueue) && entry.steeringQueue.length > 0) {
      const droppedCount = entry.steeringQueue.length;
      entry.steeringQueue.length = 0;
      if (typeof entry.onSteeringChange === 'function') {
        try { entry.onSteeringChange(); } catch { /* listener disposed */ }
      }
      log.info('Steering queue cleared on stop', { sessionId, dropped: droppedCount });
    }

    // BuildPhase moves to aborting so any in-flight repair/QA loop sees
    // the transition on its next check and bails out. Wrapped in a guard:
    // transition() throws if the current phase doesn't allow → aborting
    // (e.g. already idle), which is fine for the stop path.
    if (entry.phase && typeof entry.phase.transition === 'function') {
      try { entry.phase.transition('aborting', { reason: 'user-cancelled' }); } catch { /* phase already terminal */ }
    }

    log.info('Build stopped', { sessionId });
    return true;
  }
  return false;
}

/**
 * Get a git diff summary for follow-up context.
 */
export async function gitDiffSummary(projectDir) {
  try {
    const { execSync } = await import('child_process');
    const diff = execSync(
      'git diff HEAD~1 -- . ":(exclude)AGENTS.md" ":(exclude).codebase-metadata.json" ":(exclude)plan.md" ":(exclude).phrase" 2>/dev/null || echo ""',
      { cwd: projectDir, encoding: 'utf-8', timeout: 5_000 },
    ).trim();
    return diff ? diff.slice(0, 4000) : '';
  } catch {
    return '';
  }
}

/**
 * Start the build turn: lifecycle markers, then ONE BuildRun that owns every
 * per-build value for the rest of the turn (agent/buildRun.js). The run is
 * stored as `session.currentRun` for readers that only hold the session
 * (stop, status, restore) and passed explicitly to every phase.
 */
function initializeBuildTurn(session, controller) {
  markBuildStarted(session);
  rotateForNewBuild(session.sessionId).catch(() => {});

  const projectId = session.projectId;
  const isFollowUp = isFollowUpSession(session);
  session.buildCount = (session.buildCount || 0) + 1;
  const buildModel = session.model;
  // A queued build prepared its scaffold before admission; keep that timeline.
  const timeline = session._queuedBaseline && session.buildTimeline
    ? session.buildTimeline
    : createBuildTimeline({
        baseMeta: {
          sessionId: session.sessionId,
          projectId,
          model: buildModel,
        },
      });
  const run = createBuildRun({
    id: session._queuedBaseline?.currentBuildId ?? null,
    isFollowUp,
    model: buildModel,
    startedAt: session.buildStartedAt,
    harnessMode: session._harnessMode === true,
    routingReceipt: session.currentRoutingReceipt ?? null,
    timeline,
    // The credit reservation admission took now belongs to this build; the
    // debit releases it when the build settles.
    reserved: session._buildReserved === true,
    qaFailedCandidatesAtStart: session.qaFailedCandidates?.length || 0,
  });
  session._buildReserved = false;
  if (controller) run.abort.controller = controller;
  session.currentRun = run;
  if (session.pendingBuildController === controller) delete session.pendingBuildController;

  return {
    run,
    projectDir: session.projectDir,
    projectId,
    isFollowUp,
    buildModel,
  };
}

function attachSessionBroadcasters(session, eventSink) {
  const sendAll = createSessionBroadcast(session, eventSink);
  resetTasks(session, sendAll);
  session.onSteeringChange = () => {
    sendAll('steering-queue', { items: getSteeringSnapshot(session) });
  };
  session._steeringBroadcasterAttached = true;
  return sendAll;
}

function clearBuildRuntime({ narrationInterval, narrationController }) {
  narrationController?.abort();
  if (narrationInterval) clearInterval(narrationInterval);
}

async function _runBuildTurnInner(prompt, session, eventSink, controller) {
  controller.signal.throwIfAborted();
  const access = session._queuedAccess
    || await runBuildAccessGates({ session, eventSink, log });
  controller.signal.throwIfAborted();
  delete session._queuedAccess;
  if (access.halted) return;

  // Admission failures are not build turns. Initializing before this gate
  // incremented buildCount and made the user's first legitimate retry route as
  // a follow-up even though no model/tool execution had ever been admitted.
  const {
    run,
    projectDir,
    projectId,
    isFollowUp,
    buildModel,
  } = initializeBuildTurn(session, controller);
  // The controller the model stream runs under. A salvage pass swaps a fresh
  // controller into the run; the terminal classification below still asks
  // whether the model stream itself was cut off.
  const modelAbortController = run.abort.controller;

  if (!session.buildLedger) session.buildLedger = [];

  const sendAll = attachSessionBroadcasters(session, eventSink);

  let timelineEmitted = false;
  const emitTimelineOnce = (terminal = {}) => {
    if (timelineEmitted) return;
    timelineEmitted = true;
    emitBuildTimeline(session, sendAll, terminal);
  };

  const setProjectMutation = (name) => (args) =>
    callInternalProjectsMutation(name, args, { log });
  const setPreviewState = setProjectMutation('setPreviewState');

  // The one hard clock for this turn: wall-clock deadline for everything,
  // idle rule while the model stream runs (armed in runModelStreamWithWatchdogs).
  const deadline = createBuildDeadline({ session, run }).start();
  run.deadline = deadline;
  let narrationInterval = null;
  const narrationController = new AbortController();
  const actionLog = [];
  let caughtError = null;
  /** Abort codes already given a salvage pass; the deadline pass is final. */
  const salvagedCodes = new Set();
  let currentBuildId = null;
  let runtime = null;
  let modelWorktreeBefore = null;
  let cancellationBaseline = null;
  let cancellationRollback = null;

  const restoreUserCancelledTurn = async (abortCause) => {
    if (abortCause?.code !== 'user-cancelled' || cancellationRollback) return cancellationRollback;
    try {
      cancellationRollback = await restoreUserCancelledProject({
        abortCause,
        projectDir,
        session,
        sendAll,
        baseline: cancellationBaseline,
      });
    } catch (error) {
      cancellationRollback = {
        restored: false,
        reason: error?.message || 'rollback-error',
        paths: [],
        previewRestored: false,
      };
    }
    const detail = {
      restored: cancellationRollback.restored,
      reason: cancellationRollback.reason,
      fileCount: cancellationRollback.paths.length,
      previewRestored: cancellationRollback.previewRestored,
    };
    if (run.routingReceipt) {
      run.routingReceipt.cancellationRollback = { ...detail, at: Date.now() };
    }
    log[cancellationRollback.restored ? 'info' : 'error']('Cancelled build source rollback', {
      sessionId: session.sessionId,
      ...detail,
    });
    return cancellationRollback;
  };

  /**
   * A deadline or idle abort with files on disk is validated, not failed:
   * the same salvage path for both platform clocks, billed and classified
   * alike. An idle stall keeps the bounded model repair (the wall clock
   * still bounds it); past the wall clock, validate what exists and spend
   * no more model time. A failing follow-up is kept on an attempt branch
   * and rolled back; a first build that renders ships with notes.
   */
  const attemptDeadlineSalvage = async (abortCause) => {
    const code = abortCause?.code;
    const finalPass = code === ABORT_CAUSE_CODES.buildDeadline;
    if (salvagedCodes.has(code) || salvagedCodes.has(ABORT_CAUSE_CODES.buildDeadline)) return false;
    const changedFiles = await findProjectWorktreeChanges(projectDir, modelWorktreeBefore);
    if (!shouldSalvageAbortedBuild({ abortCause, changedFiles })) return false;

    salvagedCodes.add(code);
    if (finalPass) run.repair.skipModelRepair = true;
    run.abort.controller = new AbortController();
    run.abort.cause = null;
    if (run.routingReceipt) {
      run.routingReceipt.deterministicRecovery = {
        reason: 'validate-files-after-model-timeout',
        files: changedFiles,
        at: Date.now(),
      };
    }
    log.warn('Validating project files produced before the build was cut off', {
      sessionId: session.sessionId,
      abortCode: code,
      fileCount: changedFiles.length,
    });
    sendAll('progress', {
      message: finalPass
        ? 'The build reached its time limit; checking the app it already built...'
        : 'The model stopped responding; checking the app it already built...',
      data: 'timeout-build-validation',
    });
    try {
      await handleSuccessfulBuild({
        doneEvent: salvageDoneEvent(abortCause),
        session,
        run,
        projectId,
        projectDir,
        currentBuildId,
        fileCount: changedFiles.length,
        buildModel,
        isFollowUp,
        sendAll,
        creditSystemActive: access.creditSystemActive,
        allTools: runtime?.allTools || [],
        setPreviewState,
        log,
      });
    } catch (salvageError) {
      // The wall clock can pass while an idle-stall salvage is still
      // repairing; give it the final no-repair pass instead of failing.
      if (!finalPass && await attemptDeadlineSalvage(getAbortCause(run))) return true;
      caughtError = salvageError;
      await handleBuildTurnError({
        error: salvageError,
        session,
        run,
        abortCause: getAbortCause(run),
        projectId,
        buildModel,
        isFollowUp,
        sendAll,
        creditSystemActive: access.creditSystemActive,
        log,
      });
    }
    return true;
  };

  try {
    log.info('Build starting', {
      sessionId: session.sessionId,
      model: session.model,
      provider: session.provider,
      isFollowUp,
      queueActive: getBuildQueueStats().active,
    });

    const queuedBaseline = session._queuedBaseline;
    delete session._queuedBaseline;
    if (!queuedBaseline) {
      emitInitialBuildEvents({ session, sendAll, isFollowUp });
      await ensureScaffoldReady({
        session,
        projectId,
        projectDir,
        isFollowUp,
        sendAll,
        log,
      });
    }

    currentBuildId = queuedBaseline?.currentBuildId
      || await createBuildIdAndShipBaseline({
        session,
        projectId,
        projectDir,
        isFollowUp,
        sendAll,
        log,
        setPreviewState,
        setLatestBuildId: setProjectMutation('setLatestBuildId'),
      });

    const openingNarration = startOpeningNarration({
      session, isFollowUp, sendAll, log, signal: narrationController.signal,
    });
    narrationInterval = startNarrationInterval({
      session,
      isFollowUp,
      sendAll,
      actionLog,
      log,
      signal: narrationController.signal,
      openingNarration,
    });

    await detectNewFiles(session);
    const conversation = await prepareConversation({
      prompt,
      session,
      projectDir,
      isFollowUp,
      sendAll,
      log,
    });

    runtime = createAgentRuntime({
      session,
      projectDir,
      isFollowUp,
      sendAll,
      abortController: modelAbortController,
      log,
    });
    modelWorktreeBefore = await captureProjectWorktreeState(projectDir);
    cancellationBaseline = await captureCancellationRollbackBaseline(projectDir);

    const { fileCount, doneEvent, lastAgentMessage } = await runModelStreamWithWatchdogs({
      session,
      run,
      isFollowUp,
      conversation,
      actionLog,
      sendAll,
      abortController: modelAbortController,
      deadline,
      ...runtime,
      log,
    });

    // Stop the narration, but DON'T mark the runtime idle yet — the
    // repair/QA/preview passes below (handleSuccessfulBuild) are still part of
    // the build and still bounded by the deadline. The runtime goes idle and
    // the outcome is recorded once, in the finally, so the status endpoint
    // reads 'building' through repair.
    clearBuildRuntime({ narrationInterval, narrationController });

    const abortCause = getAbortCause(run);
    log.info('Build stream ended', {
      sessionId: session.sessionId,
      fileCount,
      hasAgentText: !!lastAgentMessage,
      doneReason: doneEvent?.reason,
    });
    emitGovernorSummary({
      governor: runtime.governor,
      session,
      run,
      doneEvent,
      sendAll,
      log,
    });

    await restoreUserCancelledTurn(abortCause);

    if (await attemptDeadlineSalvage(abortCause)) return;

    const terminalHandled = await handleTerminalDoneEvent({
      doneEvent,
      session,
      run,
      abortCause,
      projectId,
      currentBuildId,
      fileCount: cancellationRollback?.restored ? 0 : fileCount,
      buildModel,
      isFollowUp,
      sendAll,
      creditSystemActive: access.creditSystemActive,
      setPreviewState,
      log,
    });
    if (terminalHandled) return;

    await handleSuccessfulBuild({
      doneEvent,
      session,
      run,
      projectId,
      projectDir,
      currentBuildId,
      fileCount,
      buildModel,
      isFollowUp,
      sendAll,
      creditSystemActive: access.creditSystemActive,
      allTools: runtime.allTools,
      setPreviewState,
      log,
    });
  } catch (error) {
    clearBuildRuntime({ narrationInterval, narrationController });
    const abortCause = getAbortCause(run);

    await restoreUserCancelledTurn(abortCause);

    if (!await attemptDeadlineSalvage(abortCause)) {
      caughtError = error;
      await handleBuildTurnError({
        error,
        session,
        run,
        abortCause,
        projectId,
        buildModel,
        isFollowUp,
        sendAll,
        creditSystemActive: access.creditSystemActive,
        log,
      });
    }
  } finally {
    deadline.stop();
    if (session._autoFixInProgress) {
      session._autoFixInProgress = false;
      session._autoFixStartedAt = null;
    }
    // Single source of truth for the status endpoint, recorded after repair/QA
    // (which run inside handleSuccessfulBuild) so it reflects the post-repair
    // result — not the raw stream doneReason. Mirrors the timeline terminalState.
    // Read buildProgress before markBuildRuntimeIdle nulls it.
    const { verdict } = run;
    const finalAbortCause = modelAbortController.signal.aborted ? getAbortCause(run) : null;
    const {
      cancelled: aborted, serverAborted, failed, terminalStatus, outcomeFailure,
    } = classifyBuildTermination({
      signalAborted: modelAbortController.signal.aborted,
      salvaged: salvagedCodes.size > 0,
      abortCause: finalAbortCause,
      caughtError,
      lastBuildFailure: verdict.lastBuildFailure,
      qaReady: verdict.qaReady,
      // The bill and the status come from one verdict: a build billed as
      // undelivered is never reported completed (session ee79dcab).
      buildOutcome: run.billing.outcome,
    });
    if (outcomeFailure) verdict.lastBuildFailure = { ...outcomeFailure, at: Date.now() };
    if (aborted) await restoreUserCancelledTurn(finalAbortCause);
    const files = cancellationRollback?.restored
      ? []
      : run.progress?.filesCreated || [];
    // A charged build keeps a soft marker (max_turns) for the next turn's
    // context, but a completed status carries no error.
    const failureError = !failed && !aborted ? null : caughtError?.message
      || verdict.lastBuildFailure?.hint
      || verdict.lastBuildFailure?.reason
      || (serverAborted ? finalAbortCause?.message : null)
      || (failed ? 'build failed' : null);
    void recordBuildOutcome({ status: terminalStatus, reason: failed ? failureError : null });
    // A server-side abort's own code (budget-exceeded, build-deadline, ...)
    // names the failure; terminalFailureReason reads it on its abort branch.
    const failureReason = terminalFailureReason({
      aborted: aborted || serverAborted,
      failed,
      abortCause: aborted || serverAborted ? finalAbortCause : null,
      lastBuildFailure: verdict.lastBuildFailure,
      caughtError,
    });
    // Publishes session.lastBuildOutcome (the status API's record) and the
    // last-build fields read between builds, then detaches the run.
    run.finalize(session, {
      status: terminalStatus,
      reason: failureReason,
      files,
      error: failureError,
    });
    const qaPassed = session.currentRoutingReceipt?.qaResult === 'PASS'
      ? true
      : session.currentRoutingReceipt?.qaResult === 'FAIL'
        ? false
        : undefined;
    finalizeRoutingTelemetry(session.currentRoutingReceipt, {
      terminalStatus,
      qaPassed,
      repairAttempts: run.repair.attempts,
      fileCount: files.length,
    });
    await persistFinalRoutingReceiptFailOpen(session);
    await settleProjectStatus(session, aborted || failed ? 'failed' : 'ready', { log });
    await persistBuildRuntimeIdle(session);
    emitTimelineOnce({
      terminalState: terminalStatus,
    });

    // Notify the user about either terminal success or failure if they opted
    // in. Cancellation stays silent because it is an intentional user action.
    // Fire-and-forget + lazy-imported so a notification path issue can never
    // affect the build outcome.
    if (!aborted) {
      import('../services/buildNotifier.js')
        .then((m) => m.notifyBuildTerminal({
          userId: session.userId,
          projectId: session.projectId,
          appName: session.appName,
          sessionId: session.sessionId,
          buildNumber: session.currentRoutingReceipt?.buildNumber || session.buildCount || 1,
          outcome: failed ? 'failed' : 'success',
        }))
        .catch(() => {});

      // Cache the Open Graph screenshot + title for shared-link unfurls. The
      // preview server is live now; the cache on disk survives its idle-stop.
      // Fire-and-forget — never blocks or fails the build.
      if (!failed && session.projectId && session.projectDir) {
        import('../services/ogPreview.js')
          .then((m) => m.generateOgPreview(session.projectId, session.projectDir))
          .catch(() => {});
      }
    }
  }
}
