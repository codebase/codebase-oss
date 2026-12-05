import { describe, it, expect } from 'vitest';
import {
  easyMachineReducer,
  initialEasyMachineState,
  isEasyBuildActive,
  isWorkspaceRestorePending,
  resolveEasySurface,
  shouldTerminateEasyBuild,
  type EasyMachineState,
} from './easyModeStateMachine';

describe('shouldTerminateEasyBuild', () => {
  it('lets an explicit aborted outcome win over stale live-build flags', () => {
    expect(shouldTerminateEasyBuild('aborted')).toBe(true);
    expect(shouldTerminateEasyBuild('qa-failed')).toBe(true);
    expect(shouldTerminateEasyBuild('success')).toBe(false);
    expect(shouldTerminateEasyBuild(null)).toBe(false);
  });
});

describe('isEasyBuildActive', () => {
  it('does not let stale generating state block a terminal retry', () => {
    expect(isEasyBuildActive(true, 'aborted')).toBe(false);
    expect(isEasyBuildActive(true, 'qa-failed')).toBe(false);
    expect(isEasyBuildActive(true, 'rolled-back')).toBe(false);
  });

  it('keeps real in-flight and successful transition states locked', () => {
    expect(isEasyBuildActive(true, null)).toBe(true);
    expect(isEasyBuildActive(true, 'success')).toBe(true);
    expect(isEasyBuildActive(false, null)).toBe(false);
  });
});

describe('resolveEasySurface', () => {
  const base = {
    machineState: 'idle' as const,
    isGenerating: false,
    buildCompleted: false,
    buildOutcome: null,
    hasPreview: false,
    previewIsBuilding: false,
    restorePending: false,
  };

  it('shows building immediately when shared state advances before the reducer effect', () => {
    expect(resolveEasySurface({
      ...base,
      machineState: 'complete',
      isGenerating: true,
      buildCompleted: true,
      hasPreview: true,
    })).toBe('building');
  });

  it('keeps a completed preview visible while the preview subscription catches up', () => {
    expect(resolveEasySurface({
      ...base,
      machineState: 'complete',
      buildCompleted: true,
      hasPreview: true,
      previewIsBuilding: true,
    })).toBe('complete');
  });

  it('shows a restoring surface instead of Create while a completed preview hydrates', () => {
    expect(resolveEasySurface({
      ...base,
      machineState: 'complete',
      buildCompleted: true,
    })).toBe('restoring');
    expect(resolveEasySurface({ ...base, restorePending: true })).toBe('restoring');
  });

  it('turns a restore that has outlived its deadline into a truthful failure surface (T1.2)', () => {
    // Restoring must never be permanent: the surface has no prompt bar, retry,
    // or error, so a stuck hydration used to strand the user with a pulsing dot.
    expect(resolveEasySurface({ ...base, restorePending: true, restoreTimedOut: true })).toBe('restore-failed');
    expect(resolveEasySurface({
      ...base, machineState: 'complete', buildCompleted: true, restoreTimedOut: true,
    })).toBe('restore-failed');
    // A timeout flag left over from an earlier attempt never overrides a live
    // build or a preview that did arrive.
    expect(resolveEasySurface({ ...base, isGenerating: true, restoreTimedOut: true })).toBe('building');
    expect(resolveEasySurface({
      ...base, machineState: 'complete', buildCompleted: true, hasPreview: true, restoreTimedOut: true,
    })).toBe('complete');
    expect(resolveEasySurface({ ...base, restoreTimedOut: true })).toBe('idle');
  });

  it('leaves restore-failed for the app once its preview arrives', () => {
    // Before the deadline a pending snapshot may still carry a live build.
    expect(resolveEasySurface({ ...base, restorePending: true, hasPreview: true })).toBe('restoring');
    // After it, a preview that is there (or arrives late) is shown, not a
    // terminal failure screen.
    expect(resolveEasySurface({
      ...base, restorePending: true, restoreTimedOut: true, hasPreview: true,
    })).toBe('complete');
    expect(resolveEasySurface({
      ...base, restorePending: true, restoreTimedOut: true, buildCompleted: true, hasPreview: true,
    })).toBe('complete');
  });

  it('keeps the build surface while a question or plan waits on the user, however long (B5)', () => {
    // Reducer stall guard has already reset to idle; nothing is generating.
    expect(resolveEasySurface({ ...base, machineState: 'idle', awaitingUser: true })).toBe('building');
    // A terminal failure still wins.
    expect(resolveEasySurface({ ...base, buildOutcome: 'failed', awaitingUser: true })).toBe('idle');
  });

  it('keeps the real idle surface for a resolved workspace with no build', () => {
    expect(resolveEasySurface(base)).toBe('idle');
  });

  it('lets a terminal failure without a preview outrank stale generating state', () => {
    expect(resolveEasySurface({
      ...base,
      machineState: 'building',
      isGenerating: true,
      buildCompleted: true,
      buildOutcome: 'failed',
    })).toBe('idle');
  });

  it('keeps the last usable preview for a failed follow-up despite stale live flags', () => {
    expect(resolveEasySurface({
      ...base,
      machineState: 'building',
      isGenerating: true,
      buildOutcome: 'rolled-back',
      hasPreview: true,
    })).toBe('complete');
  });

  it('does not reuse a completed surface while a different route session loads', () => {
    expect(resolveEasySurface({
      ...base,
      machineState: 'complete',
      buildCompleted: true,
      hasPreview: true,
      restorePending: true,
    })).toBe('restoring');
  });
});

describe('easyMachineReducer', () => {
  it('starts in idle', () => {
    expect(initialEasyMachineState.state).toBe('idle');
  });

  it('BUILD_STARTED transitions idle → building', () => {
    const next = easyMachineReducer(initialEasyMachineState, {
      type: 'BUILD_STARTED',
      at: 1000,
    });
    expect(next.state).toBe('building');
    expect(next.buildStartedAt).toBe(1000);
    expect(next.buildAlive).toBe(false);
  });

  it('BUILD_COMPLETED with preview transitions building → complete', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: true,
    };
    const next = easyMachineReducer(building, {
      type: 'BUILD_COMPLETED',
      hasPreview: true,
    });
    expect(next.state).toBe('complete');
  });

  it('BUILD_COMPLETED without preview still transitions to complete (UI gates on iframeSrc)', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: true,
    };
    const next = easyMachineReducer(building, {
      type: 'BUILD_COMPLETED',
      hasPreview: false,
    });
    expect(next.state).toBe('complete');
  });

  it('BUILD_COMPLETED transitions idle → complete (loading a finished project from URL)', () => {
    // Regression: navigating to /workspace/<uuid> on a previously
    // completed project sets buildCompleted=true asynchronously without
    // ever passing through 'building'. The user must land on the preview,
    // not the IDLE hero.
    const next = easyMachineReducer(initialEasyMachineState, {
      type: 'BUILD_COMPLETED',
      hasPreview: true,
    });
    expect(next.state).toBe('complete');
  });

  it('BUILD_COMPLETED is a no-op when already complete (drops duplicates)', () => {
    const complete: EasyMachineState = {
      state: 'complete',
      buildStartedAt: 0,
      buildAlive: false,
    };
    const next = easyMachineReducer(complete, {
      type: 'BUILD_COMPLETED',
      hasPreview: true,
    });
    expect(next).toBe(complete);
  });

  it('SESSION_RESTORED during build does NOT snap back to idle', () => {
    // Regression test for the documented bug: session restore arriving
    // shortly after submit must not clear isGenerating → idle prematurely.
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: false,
    };
    const next = easyMachineReducer(building, {
      type: 'SESSION_RESTORED',
      buildRunning: false,
      buildCompleted: false,
    });
    expect(next.state).toBe('building');
  });

  it('SESSION_RESTORED with no running build ends a confirmed-live build (no endless orb)', () => {
    const live: EasyMachineState = { state: 'building', buildStartedAt: 1000, buildAlive: true };
    expect(easyMachineReducer(live, {
      type: 'SESSION_RESTORED', buildRunning: false, buildCompleted: false,
    }).state).toBe('idle');
    expect(easyMachineReducer(live, {
      type: 'SESSION_RESTORED', buildRunning: false, buildCompleted: false, hasPreview: true,
    }).state).toBe('complete');
    // And the stall guard can no longer be blocked by the stale buildAlive.
    const after = easyMachineReducer(live, { type: 'SESSION_RESTORED', buildRunning: false, buildCompleted: false });
    expect(after.buildAlive).toBe(false);
  });

  it('SESSION_RESTORED with buildRunning transitions idle → building', () => {
    const next = easyMachineReducer(initialEasyMachineState, {
      type: 'SESSION_RESTORED',
      buildRunning: true,
      buildCompleted: false,
    });
    expect(next.state).toBe('building');
  });

  it('SESSION_RESTORED resumes the ORIGINAL build start time (no restart snap)', () => {
    // The server now sends the authoritative buildStartedAt on reconnect; the
    // resumed orb must use it, not the reconnect moment.
    const originalStart = 1000;
    const next = easyMachineReducer(initialEasyMachineState, {
      type: 'SESSION_RESTORED',
      buildRunning: true,
      buildCompleted: false,
      buildStartedAt: originalStart,
    });
    expect(next.state).toBe('building');
    expect(next.buildStartedAt).toBe(originalStart);
  });

  it('SESSION_RESTORED with buildCompleted transitions idle → complete', () => {
    const next = easyMachineReducer(initialEasyMachineState, {
      type: 'SESSION_RESTORED',
      buildRunning: false,
      buildCompleted: true,
    });
    expect(next.state).toBe('complete');
  });

  it('TICK: building with no progress past stallMs → idle (no wedge)', () => {
    // Regression test: killing the backend mid-stream must let the orb
    // recover to idle within the stall window, without a flicker through
    // an intermediate state.
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: false,
    };
    const next = easyMachineReducer(building, {
      type: 'TICK',
      now: 1000 + 30_000,
      stallMs: 29_000,
    });
    expect(next.state).toBe('idle');
  });

  it('TICK: building with recent progress stays building', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: true,
    };
    const next = easyMachineReducer(building, {
      type: 'TICK',
      now: 1000 + 60_000,
      stallMs: 29_000,
    });
    expect(next.state).toBe('building');
  });

  it('BUILD_ABORTED from building (not alive) → idle', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: false,
    };
    const next = easyMachineReducer(building, { type: 'BUILD_ABORTED' });
    expect(next.state).toBe('idle');
  });

  it('BUILD_ABORTED from building (alive) is suppressed — pipeline stage boundary', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: true,
    };
    const next = easyMachineReducer(building, { type: 'BUILD_ABORTED' });
    expect(next.state).toBe('building');
  });

  it('BUILD_TERMINATED exits a live build after an explicit backend failure', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: true,
    };
    const next = easyMachineReducer(building, { type: 'BUILD_TERMINATED' });
    expect(next.state).toBe('idle');
    expect(next.buildStartedAt).toBe(0);
    expect(next.buildAlive).toBe(false);
  });

  it('BUILD_TERMINATED overrides a stale completed transition', () => {
    const completed: EasyMachineState = {
      state: 'complete',
      buildStartedAt: 0,
      buildAlive: false,
    };

    expect(easyMachineReducer(completed, { type: 'BUILD_TERMINATED' })).toEqual(initialEasyMachineState);
  });

  it('BUILD_TERMINATED returns to an existing preview after a stopped follow-up', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: false,
    };

    expect(easyMachineReducer(building, { type: 'BUILD_TERMINATED', hasPreview: true })).toEqual({
      state: 'complete',
      buildStartedAt: 0,
      buildAlive: false,
    });
  });

  it('restores a preserved preview when the server acknowledgement follows optimistic idle', () => {
    expect(easyMachineReducer(initialEasyMachineState, {
      type: 'BUILD_TERMINATED',
      hasPreview: true,
    })).toEqual({
      state: 'complete',
      buildStartedAt: 0,
      buildAlive: false,
    });
  });

  it('keeps building across an early Easy Mode auto-answer handoff', () => {
    // Regression: the first adaptive question can briefly flip
    // isGenerating false before the backend emits a real progress step.
    // Once Easy Mode has observed backend activity, the progress UI must
    // stay mounted instead of flashing back to the prompt screen.
    const started = easyMachineReducer(initialEasyMachineState, {
      type: 'BUILD_STARTED',
      at: 1000,
    });
    const handoff = easyMachineReducer(started, {
      type: 'BUILD_PROGRESS',
      at: 1100,
    });
    const afterDrop = easyMachineReducer(handoff, { type: 'BUILD_ABORTED' });
    expect(afterDrop.state).toBe('building');
  });

  it('BUILD_ABORTED from idle is a no-op', () => {
    const next = easyMachineReducer(initialEasyMachineState, {
      type: 'BUILD_ABORTED',
    });
    expect(next).toBe(initialEasyMachineState);
  });

  it('BUILD_PROGRESS marks build alive', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: false,
    };
    const next = easyMachineReducer(building, {
      type: 'BUILD_PROGRESS',
      at: 2000,
    });
    expect(next.buildAlive).toBe(true);
  });

  it('BUILD_STARTED while already building preserves the original timestamp', () => {
    // Regression: the pipeline re-fires BUILD_STARTED on every isGenerating
    // false→true edge (question → plan → build). A naive implementation
    // resets buildStartedAt and buildAlive, snapping the orb back to 0%.
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: true,
    };
    const next = easyMachineReducer(building, {
      type: 'BUILD_STARTED',
      at: 5000,
    });
    expect(next).toBe(building);
  });

  it('SESSION_RESTORED with buildRunning while already building preserves timestamp', () => {
    const building: EasyMachineState = {
      state: 'building',
      buildStartedAt: 1000,
      buildAlive: true,
    };
    const next = easyMachineReducer(building, {
      type: 'SESSION_RESTORED',
      buildRunning: true,
      buildCompleted: false,
    });
    expect(next).toBe(building);
  });

  it('SESSION_RESTORED restores the persisted buildStartedAt (mobile reload fix)', () => {
    // A mobile tab that reloaded mid-build must resume the orb's elapsed-time
    // curve from the ORIGINAL start, not the reconnect moment, otherwise the
    // progress freezes back near 1%. The persisted timestamp comes from
    // localStorage via WorkspacePage.
    const next = easyMachineReducer(initialEasyMachineState, {
      type: 'SESSION_RESTORED',
      buildRunning: true,
      buildCompleted: false,
      buildStartedAt: 12345,
    });
    expect(next.state).toBe('building');
    expect(next.buildStartedAt).toBe(12345);
    expect(next.buildAlive).toBe(true);
  });

  it('SESSION_RESTORED falls back to a fresh timestamp when none is persisted', () => {
    const next = easyMachineReducer(initialEasyMachineState, {
      type: 'SESSION_RESTORED',
      buildRunning: true,
      buildCompleted: false,
    });
    expect(next.state).toBe('building');
    expect(next.buildStartedAt).toBeGreaterThan(0);
  });
});

describe('isWorkspaceRestorePending', () => {
  const route = {
    urlProjectUuid: 'project-uuid',
    urlProject: { sessionId: 's1' },
    currentSessionId: 's1',
    snapshotSessionId: 's1',
    projectId: 'p1',
    buildOutcome: null,
    buildCompleted: false,
  };

  it('is settled once the socket holds the route session and its project', () => {
    expect(isWorkspaceRestorePending(route)).toBe(false);
    expect(isWorkspaceRestorePending({ ...route, urlProjectUuid: null, urlProject: undefined })).toBe(false);
  });

  it('waits for the project lookup, the session switch and its snapshot', () => {
    expect(isWorkspaceRestorePending({ ...route, urlProject: undefined })).toBe(true);
    expect(isWorkspaceRestorePending({ ...route, currentSessionId: 's0' })).toBe(true);
    expect(isWorkspaceRestorePending({ ...route, snapshotSessionId: null })).toBe(true);
    expect(isWorkspaceRestorePending({ ...route, projectId: null })).toBe(true);
  });

  it('does not wait on a project the lookup did not find', () => {
    expect(isWorkspaceRestorePending({ ...route, urlProject: null, projectId: null })).toBe(false);
  });
});
