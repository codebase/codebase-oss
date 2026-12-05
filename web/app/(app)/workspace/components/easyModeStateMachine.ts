/**
 * Easy Mode visual state machine.
 *
 * Replaces the ad-hoc timer + grace-period logic in WorkspacePage with a
 * deterministic reducer driven by explicit events. The goal is to make
 * the BUILDING wedge impossible to hit:
 *
 * - BUILD_STARTED      → idle/complete → building
 * - BUILD_COMPLETED    → building → complete (requires iframeSrc)
 * - BUILD_ABORTED      → building → idle (backend dropped us)
 * - BUILD_TERMINATED   → building → idle (explicit failure/gate outcome)
 * - SESSION_RESTORED   → any → preserves building if a build is in-flight;
 *                        ends a confirmed-live build the backend no longer runs
 * - TICK               → idle fallback if building has stalled past timeoutMs
 *
 * The reducer is pure so it can be exhaustively tested without rendering
 * the full WorkspacePage, which wires ~20 workspace hooks.
 */

export type EasyState = 'idle' | 'building' | 'complete';
export type EasySurface = EasyState | 'restoring' | 'restore-failed';

/**
 * How long the restoring surface may show before it becomes a failure the
 * user can act on. Hydration is a few round trips; anything past this is a
 * dead subscription, a deleted project, or a backend that is not coming back.
 */
export const RESTORE_TIMEOUT_MS = 20_000;

export interface EasyMachineState {
  state: EasyState;
  /** Timestamp (ms) at which the current BUILDING phase began, or 0. */
  buildStartedAt: number;
  /** Whether the backend has confirmed the build is still alive (stream event received). */
  buildAlive: boolean;
}

export type EasyEvent =
  | { type: 'BUILD_STARTED'; at: number }
  | { type: 'BUILD_PROGRESS'; at: number }
  | { type: 'BUILD_COMPLETED'; hasPreview: boolean }
  | { type: 'BUILD_ABORTED' }
  | { type: 'BUILD_TERMINATED'; hasPreview?: boolean }
  | { type: 'SESSION_RESTORED'; buildRunning: boolean; buildCompleted: boolean; buildStartedAt?: number; hasPreview?: boolean }
  | { type: 'TICK'; now: number; stallMs: number };

export const initialEasyMachineState: EasyMachineState = {
  state: 'idle',
  buildStartedAt: 0,
  buildAlive: false,
};

export function shouldTerminateEasyBuild(buildOutcome: string | null): boolean {
  return buildOutcome !== null && buildOutcome !== 'success';
}

/**
 * A terminal failure can arrive before a stale restored `isGenerating` flag
 * clears. Keep live builds locked, but never let that stale flag strand the
 * retry composer after a failed, rolled-back, or user-aborted build.
 */
export function isEasyBuildActive(
  isGenerating: boolean,
  buildOutcome: string | null,
): boolean {
  return isGenerating && !shouldTerminateEasyBuild(buildOutcome);
}

/**
 * Whether a project route is still hydrating its session or preview.
 *
 * `snapshotSessionId` is the session whose authoritative state the live
 * socket holds: one the backend restored for it, or one it created itself.
 * Null means the lookup finished without a project; undefined means Convex
 * is still resolving it.
 */
export function isWorkspaceRestorePending(params: {
  urlProjectUuid: string | null;
  urlProject: { sessionId?: string | null } | null | undefined;
  currentSessionId: string | null;
  snapshotSessionId: string | null;
  projectId: string | null;
  buildOutcome: string | null;
  buildCompleted: boolean;
}): boolean {
  const {
    urlProjectUuid, urlProject, currentSessionId, snapshotSessionId,
    projectId, buildOutcome, buildCompleted,
  } = params;
  if (!urlProjectUuid) return false;
  if (urlProject === undefined) return true;
  const routeSessionId = urlProject?.sessionId;
  if (routeSessionId && currentSessionId !== routeSessionId) return true;
  if (routeSessionId && snapshotSessionId !== routeSessionId) return true;
  return !projectId && !buildOutcome && !buildCompleted && urlProject !== null;
}

/**
 * Resolve the single customer-facing workspace surface from reducer state and
 * the shared session/preview signals that can update one React commit earlier.
 *
 * Effects synchronize those signals back into the reducer, but rendering from
 * the reducer alone creates a contradictory frame during reload: the sidebar
 * can say a build is running while the main surface falls back to Create. A
 * completed project can likewise flash Create while its preview subscription
 * hydrates. This resolver gives terminal failures first priority, then live
 * work, then a usable preview, and uses a truthful restoring surface for the
 * remaining hydration interval.
 */
export function resolveEasySurface(params: {
  machineState: EasyState;
  isGenerating: boolean;
  buildCompleted: boolean;
  buildOutcome: string | null;
  hasPreview: boolean;
  previewIsBuilding: boolean;
  restorePending: boolean;
  /** Set by the page once the restoring surface has shown for RESTORE_TIMEOUT_MS. */
  restoreTimedOut?: boolean;
  /** A question or plan is on screen waiting for the user; this is not a stall. */
  awaitingUser?: boolean;
}): EasySurface {
  const {
    machineState,
    isGenerating,
    buildCompleted,
    buildOutcome,
    hasPreview,
    previewIsBuilding,
    restorePending,
    restoreTimedOut = false,
    awaitingUser = false,
  } = params;

  if (shouldTerminateEasyBuild(buildOutcome)) {
    return hasPreview ? 'complete' : 'idle';
  }
  // The build is paused on the user, not on the backend: keep the build
  // surface up however long they take to answer (product audit B5).
  if (isGenerating || machineState === 'building' || awaitingUser) {
    return 'building';
  }
  if (restorePending) {
    if (!restoreTimedOut) return 'restoring';
    // The snapshot never arrived, but the project's preview did: show the
    // app rather than strand the user on a failure screen.
    return hasPreview ? 'complete' : 'restore-failed';
  }
  if ((machineState === 'complete' || buildCompleted || buildOutcome === 'success') && hasPreview) {
    return 'complete';
  }
  if (
    previewIsBuilding
    || machineState === 'complete'
    || buildCompleted
    || buildOutcome === 'success'
  ) {
    return restoreTimedOut ? 'restore-failed' : 'restoring';
  }
  return 'idle';
}

export function easyMachineReducer(
  prev: EasyMachineState,
  event: EasyEvent,
): EasyMachineState {
  switch (event.type) {
    case 'BUILD_STARTED':
      // Idempotent: if a build is already running, preserve the original
      // start timestamp and the buildAlive flag. The pipeline re-fires
      // BUILD_STARTED on every isGenerating false→true edge (question →
      // plan → build); without this guard the orb's elapsed-time curve
      // resets to 0% on every leg transition.
      if (prev.state === 'building' && prev.buildStartedAt > 0) return prev;
      return { state: 'building', buildStartedAt: event.at, buildAlive: false };

    case 'BUILD_PROGRESS':
      if (prev.state !== 'building') return prev;
      return { ...prev, buildAlive: true };

    case 'BUILD_COMPLETED':
      // Accept from idle too: navigating to /workspace/<uuid> on
      // a previously-finished project sets buildCompleted=true without ever
      // passing through 'building', and the user must land on the preview
      // rather than the IDLE hero. Drop duplicates when already complete.
      if (prev.state === 'complete') return prev;
      return { state: 'complete', buildStartedAt: 0, buildAlive: false };

    case 'BUILD_ABORTED':
      if (prev.state !== 'building') return prev;
      // Don't abort if we've already received progress — the build is
      // alive and the isGenerating gap is just a pipeline stage boundary.
      if (prev.buildAlive) return prev;
      return { state: 'idle', buildStartedAt: 0, buildAlive: false };

    case 'BUILD_TERMINATED':
      // Explicit terminal outcomes outrank a stale completion event. React may
      // receive both in one render after a pre-build cancellation; returning
      // from `complete` here would strand the UI on the wrong success state.
      // A late server acknowledgement may also restore a known-good preview
      // after the optimistic Stop transition already moved to idle.
      if (prev.state === 'idle' && !event.hasPreview) return prev;
      return {
        state: event.hasPreview ? 'complete' : 'idle',
        buildStartedAt: 0,
        buildAlive: false,
      };

    case 'SESSION_RESTORED':
      // Restore to the correct visual state after a mode toggle or page
      // reload. buildRunning/buildCompleted come from the backend's
      // session-restored payload.
      if (event.buildRunning) {
        // Preserve the original start timestamp + buildAlive when we're
        // already in 'building' — same idempotency reason as BUILD_STARTED.
        if (prev.state === 'building' && prev.buildStartedAt > 0) return prev;
        // buildAlive=true: session-restored with buildRunning is the
        // backend explicitly confirming a live build, so subsequent
        // BUILD_ABORTED (fired during a question/plan isGenerating dip
        // before the first BUILD_PROGRESS arrives) becomes a no-op.
        // Without this guard the orb flickers building → idle → building
        // during the first pipeline-stage transition.
        //
        // buildStartedAt comes from localStorage (persisted at BUILD_STARTED)
        // so a mobile tab that reloaded mid-build resumes the orb's elapsed-
        // time curve from the ORIGINAL start, not the reconnect moment —
        // otherwise the progress freezes back near 1%. Falls back to now()
        // when no persisted timestamp exists (older sessions).
        return {
          state: 'building',
          buildStartedAt: event.buildStartedAt && event.buildStartedAt > 0 ? event.buildStartedAt : Date.now(),
          buildAlive: true,
        };
      }
      if (event.buildCompleted) {
        return { state: 'complete', buildStartedAt: 0, buildAlive: false };
      }
      // The backend says nothing is running for a build we had confirmed live
      // (progress seen, or restored as running). The build was interrupted
      // while we were away; buildAlive would otherwise block the TICK stall
      // guard and leave the orb spinning forever. A build that has not shown
      // progress yet may simply not have started server-side, so it keeps
      // building and the stall guard still covers it.
      if (prev.state === 'building' && prev.buildAlive) {
        return { state: event.hasPreview ? 'complete' : 'idle', buildStartedAt: 0, buildAlive: false };
      }
      return prev;

    case 'TICK':
      if (prev.state !== 'building') return prev;
      if (prev.buildStartedAt === 0) return prev;
      const elapsed = event.now - prev.buildStartedAt;
      // If we have never observed a progress event after stallMs ms, treat the
      // build as aborted so the orb cannot wedge on a dead backend.
      if (elapsed > event.stallMs && !prev.buildAlive) {
        return { state: 'idle', buildStartedAt: 0, buildAlive: false };
      }
      return prev;

    default:
      return prev;
  }
}
