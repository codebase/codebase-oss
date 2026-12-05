/**
 * BuildRun — the transient state of one build turn.
 *
 * Everything a build owns while it runs lives here, not on the session: the
 * abort controller and its cause, the deadline, the timeline, progress, the
 * task list, token accounting, repair bookkeeping and the verdict. The
 * processor creates one run per admitted turn (initializeBuildTurn), stores it
 * as `session.currentRun`, and hands it to every phase as a parameter. When
 * the turn settles, `finalize()` writes the published result to the session
 * (`lastBuildOutcome` and the few last-build fields read between builds) and
 * clears `currentRun`; nothing from the run survives except what finalize
 * published.
 *
 * `buildRunFor(target)` resolves the run for code that is still handed a
 * session: the live run while a build is in flight, null between builds, and
 * — for a bare object that was never a live session (direct phase calls from
 * tests and harness helpers) — a view whose fields alias the session's legacy
 * per-build field names, so those callers keep their contract.
 */
import { completedOutcomeReport } from '../lib/buildCompletionReport.js';
import { isFollowUpSession } from './sessionShape.js';

const BUILD_RUN = Symbol.for('codebase.buildRun');
const legacyViews = new WeakMap();

export function isBuildRun(value) {
  return Boolean(value) && value[BUILD_RUN] === true;
}

/** `{ ok, reason?, hint? }` of the final validation, or null before it ran. */
function normalizeValidation(validation) {
  return {
    ok: validation?.ok === true,
    ...(validation?.reason ? { reason: validation.reason } : {}),
    ...(validation?.hint ? { hint: validation.hint } : {}),
  };
}

/**
 * The build's verdict. `qaReady` is derived from the final validation result
 * and has exactly one writer, `settle()`: undefined until a verdict exists,
 * then true or false. The failure marker, the pending build error and the
 * validation warnings are plain fields the pipeline sets as it learns them.
 */
function createVerdict() {
  let finalValidation = null;
  return {
    get finalValidation() {
      return finalValidation;
    },
    get qaReady() {
      return finalValidation ? finalValidation.ok : undefined;
    },
    settle(validation) {
      finalValidation = normalizeValidation(validation);
      return finalValidation.ok;
    },
    /** `{ reason, hint, at }` of the failure that ends the build, else null. */
    lastBuildFailure: null,
    /** Tail of the last failed bundler/typecheck output, for the repair loop. */
    lastBuildError: null,
    /** Warnings of the last validation pass; null until a pass ran. */
    validationWarnings: null,
  };
}

export function createBuildRun({
  id = null,
  isFollowUp = false,
  model = null,
  startedAt = Date.now(),
  harnessMode = false,
  routingReceipt = null,
  timeline = null,
  reserved = false,
  qaFailedCandidatesAtStart = 0,
} = {}) {
  const run = {
    [BUILD_RUN]: true,
    /** The build id minted for the preview state (`<projectId>-<ts>`). */
    id,
    isFollowUp,
    model,
    startedAt,
    /** Harness builds skip the browser gates that need the preview router. */
    harnessMode,
    abort: { controller: new AbortController(), cause: null },
    /** The build deadline handle (agent/buildDeadline.js). */
    deadline: null,
    timeline,
    /** The routing receipt admission wrote for this build; shared with the router. */
    routingReceipt,
    progress: { lastStep: 'Starting build...', filesCreated: [], turn: 0 },
    tasks: [],
    taskCounter: 0,
    /** Token accumulator; null once the build is debited. */
    tokens: { input: 0, output: 0, cachedInput: 0 },
    /** `outcome` is the billed outcome label once debited (evaluateBuildOutcome). */
    billing: { debited: false, reserved, outcome: null },
    toolCallCount: 0,
    fileCount: null,
    qaFailedCandidatesAtStart,
    repair: {
      attempts: 0,
      skipModelRepair: false,
      contextReceipt: null,
      contextAttempt: null,
      timeoutContextReceipt: null,
    },
    verdict: createVerdict(),
    review: null,
    governorSummary: null,
    preBuildCommitHash: null,
    preBuildCommitRecorded: false,
    completionSummary: null,
    completionStatus: null,
    previewReadyEarlyAt: null,
    /** scaffoldCommandGuard soft-cap counters, per build. */
    guards: null,
    finalized: false,

    /**
     * Publish the terminal result and detach from the session.
     *
     * `session.lastBuildOutcome` keeps its existing shape (it is persisted and
     * served by the status API). The failure marker, validation warnings and
     * QA verdict are published too: the next turn's prompt context, the
     * attempt handlers and the diagnostics route read them between builds.
     */
    finalize(session, { status, reason = null, files = [], error = null, finishedAt = Date.now() } = {}) {
      const qaFailures = Math.max(
        0,
        (session.qaFailedCandidates?.length || 0) - (run.qaFailedCandidatesAtStart || 0),
      );
      session.lastBuildOutcome = {
        status,
        ...(reason ? { reason } : {}),
        filesCreated: files,
        fileCount: files.length,
        qaFailures,
        finishedAt,
        ...(run.completionStatus ? { completionStatus: run.completionStatus } : {}),
        ...(error ? { error } : {}),
        ...(status === 'completed'
          ? completedOutcomeReport({ summary: run.completionSummary, files })
          : {}),
      };
      session.lastBuildFailure = run.verdict.lastBuildFailure;
      if (run.verdict.validationWarnings !== null) {
        session.lastValidationWarnings = run.verdict.validationWarnings;
      }
      session.qaReady = run.verdict.qaReady;
      session.buildTimeline = run.timeline;
      run.finalized = true;
      if (session.currentRun === run) session.currentRun = null;
      return session.lastBuildOutcome;
    },
  };
  return run;
}

/**
 * Resolve the build run for a session (or pass a run through). A live
 * session answers with its current run, or null between builds. A bare object
 * that was never a live session gets a view onto its legacy per-build fields.
 */
export function buildRunFor(target) {
  if (!target) return null;
  if (isBuildRun(target)) return target;
  if ('currentRun' in target) return target.currentRun;
  return legacyViewFor(target);
}

/** The per-build progress record: the run's, else the queued admission record. */
export function buildProgressOf(session) {
  if (!session) return null;
  return session.currentRun?.progress ?? session.buildProgress ?? null;
}

/** The task checklist of the build in flight. */
export function buildTasksOf(session) {
  if (!session) return [];
  const tasks = session.currentRun?.tasks ?? session.tasks;
  return Array.isArray(tasks) ? tasks : [];
}

/** The phase timeline: the run's while building, else the last published one. */
export function buildTimelineOf(session) {
  if (!session) return null;
  return session.currentRun?.timeline ?? session.buildTimeline ?? null;
}

/** The QA verdict of the build in flight, else the last published one. */
export function qaReadyOf(session) {
  if (!session) return undefined;
  return session.currentRun ? session.currentRun.verdict.qaReady : session.qaReady;
}

function aliased(session, name) {
  return {
    get: () => session[name],
    set: (value) => { session[name] = value; },
    enumerable: true,
    configurable: true,
  };
}

function legacyViewFor(session) {
  let view = legacyViews.get(session);
  if (view) return view;

  const verdict = Object.defineProperties({
    settle(validation) {
      session.qaReady = normalizeValidation(validation).ok;
      return session.qaReady;
    },
  }, {
    qaReady: aliased(session, 'qaReady'),
    finalValidation: {
      get: () => (session.qaReady === undefined ? null : { ok: session.qaReady === true }),
      enumerable: true,
    },
    lastBuildFailure: aliased(session, 'lastBuildFailure'),
    lastBuildError: aliased(session, 'lastBuildError'),
    validationWarnings: {
      get: () => session.lastValidationWarnings ?? null,
      set: (value) => { session.lastValidationWarnings = value; },
      enumerable: true,
    },
  });

  view = Object.defineProperties({
    [BUILD_RUN]: true,
    abort: Object.defineProperties({}, {
      controller: aliased(session, 'abortController'),
      cause: aliased(session, 'abortCause'),
    }),
    billing: Object.defineProperties({}, {
      debited: aliased(session, '_buildDebited'),
      reserved: aliased(session, '_buildReserved'),
      outcome: aliased(session, '_buildOutcome'),
    }),
    repair: Object.defineProperties({}, {
      attempts: aliased(session, '_repairAttempts'),
      skipModelRepair: aliased(session, '_skipModelRepair'),
      contextReceipt: aliased(session, '_repairContextReceipt'),
      contextAttempt: aliased(session, '_repairContextAttempt'),
      timeoutContextReceipt: aliased(session, '_timeoutRepairContextReceipt'),
    }),
    verdict,
    deadline: null,
    finalized: false,
    finalize() {
      throw new Error('A legacy build-run view cannot finalize; run the build through runBuildTurn.');
    },
  }, {
    id: aliased(session, 'currentBuildId'),
    isFollowUp: { get: () => isFollowUpSession(session), enumerable: true },
    model: aliased(session, 'model'),
    startedAt: aliased(session, 'buildStartedAt'),
    harnessMode: { get: () => session._harnessMode === true, enumerable: true },
    timeline: aliased(session, 'buildTimeline'),
    routingReceipt: aliased(session, 'currentRoutingReceipt'),
    progress: aliased(session, 'buildProgress'),
    tasks: aliased(session, 'tasks'),
    taskCounter: aliased(session, '_taskCounter'),
    tokens: aliased(session, '_buildTokens'),
    toolCallCount: aliased(session, '_buildToolCallCount'),
    fileCount: aliased(session, '_buildFileCount'),
    qaFailedCandidatesAtStart: aliased(session, '_qaFailedCandidatesAtStart'),
    review: aliased(session, '_reviewMetrics'),
    governorSummary: aliased(session, '_governorSummary'),
    preBuildCommitHash: aliased(session, 'preBuildCommitHash'),
    // Legacy sessions scoped the capture to a build turn via buildCount.
    preBuildCommitRecorded: {
      get: () => session._preBuildCommitTurn === (session.buildCount ?? 0),
      set: (value) => {
        if (value) session._preBuildCommitTurn = session.buildCount ?? 0;
        else delete session._preBuildCommitTurn;
      },
      enumerable: true,
    },
    completionSummary: aliased(session, '_buildCompletionSummary'),
    completionStatus: aliased(session, '_buildCompletionStatus'),
    previewReadyEarlyAt: aliased(session, 'previewReadyEarlyAt'),
    guards: aliased(session, '_guardCounters'),
  });
  legacyViews.set(session, view);
  return view;
}
