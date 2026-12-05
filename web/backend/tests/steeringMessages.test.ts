import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import {
  deleteSteeringEntry,
  drainSteeringMessages,
  enqueuePreviewRuntimeSteering,
  enqueueUserSteering,
  filterPreviewRuntimeErrors,
  getSteeringSnapshot,
  isPreviewTreeStable,
  previewErrorSignature,
} from '../agent/steeringMessages.js';
// @ts-expect-error — plain JS module
import { markBuildQueued } from '../agent/buildRuntimeState.js';
// @ts-expect-error — plain JS module
import { createBuildRun } from '../agent/buildRun.js';

const runtimeError = {
  type: 'runtime',
  message: 'ReferenceError: Widget is not defined',
  source: 'src/App.jsx',
  line: 12,
  col: 8,
};

const resourceError = {
  type: 'resource',
  message: 'Failed to load script: layout-deadbeef.js',
  source: 'layout-deadbeef.js',
  line: 0,
  col: 0,
};

/** A running build whose tree announced preview-ready-early. */
function stableSession(extra: Record<string, unknown> = {}): any {
  return { state: 'running', buildStartedAt: 1_000, previewReadyEarlyAt: 1_500, ...extra };
}

/** Report the same errors twice, ten seconds apart: the persistence floor. */
function steerPersistent(session: any, errors: unknown[], at = 2_000) {
  enqueuePreviewRuntimeSteering(session, errors, { now: () => at });
  return enqueuePreviewRuntimeSteering(session, errors, { now: () => at + 10_000 });
}

describe('steeringMessages', () => {
  it('keeps runtime and resource preview errors for agent steering', () => {
    expect(filterPreviewRuntimeErrors([
      runtimeError,
      resourceError,
      { type: 'info', message: 'ignored' },
    ])).toEqual([runtimeError, resourceError]);
  });

  it('queues preview runtime feedback only while a build is active', () => {
    const idleSession: any = { state: 'idle' };
    expect(enqueuePreviewRuntimeSteering(idleSession, [runtimeError])).toEqual({
      queued: false,
      reason: 'not-running',
    });

    const runningSession = stableSession();
    const result = steerPersistent(runningSession, [runtimeError]);
    expect(result).toEqual(expect.objectContaining({ queued: true, count: 1 }));
    expect(runningSession.steeringQueue).toHaveLength(1);
  });

  it('holds preview errors while the model loop is still writing the tree', () => {
    // Static-scaffold live reload renders a half-written app: missing modules
    // and half-written functions throw until the tree is stable. Session
    // 9f12533a steered one of those into the running build two seconds after
    // preview-content-started.
    const writing: any = { state: 'running', buildStartedAt: 1_000 };
    expect(enqueuePreviewRuntimeSteering(writing, [runtimeError], { now: () => 3_000 })).toEqual({
      queued: false,
      reason: 'preview-unstable',
    });
    expect(enqueuePreviewRuntimeSteering(writing, [runtimeError], { now: () => 30_000 })).toEqual({
      queued: false,
      reason: 'preview-unstable',
    });
    expect(writing.steeringQueue).toBeUndefined();

    // A ready-early from the previous build does not make this build's tree stable.
    const rebuilding: any = { state: 'running', buildStartedAt: 50_000, previewReadyEarlyAt: 20_000 };
    expect(enqueuePreviewRuntimeSteering(rebuilding, [runtimeError], { now: () => 51_000 }).reason).toBe('preview-unstable');
    expect(isPreviewTreeStable(rebuilding)).toBe(false);
    expect(isPreviewTreeStable(stableSession())).toBe(true);
  });

  it('reads readiness from the live build run when a session has one', () => {
    const run = createBuildRun({ startedAt: 1_000 });
    const session: any = { state: 'running', currentRun: run };
    expect(isPreviewTreeStable(session)).toBe(false);
    expect(enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 3_000 }).reason).toBe('preview-unstable');

    run.previewReadyEarlyAt = 60_000;
    expect(isPreviewTreeStable(session)).toBe(true);
    expect(steerPersistent(session, [runtimeError], 61_000).queued).toBe(true);

    // Between builds there is no run: nothing is stable, nothing is steered.
    session.currentRun = null;
    expect(isPreviewTreeStable(session)).toBe(false);
  });

  it('steers a post-ready error once it persists across reports ten seconds apart, and only once', () => {
    const session = stableSession();
    expect(enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 2_000 })).toEqual({
      queued: false,
      reason: 'not-persistent',
    });
    expect(enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 6_000 }).reason).toBe('not-persistent');
    expect(enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 12_000 })).toEqual(
      expect.objectContaining({ queued: true, count: 1 }),
    );
    expect(enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 40_000 })).toEqual({
      queued: false,
      reason: 'duplicate',
    });
    expect(enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 200_000 }).reason).toBe('duplicate');
    expect(session.steeringQueue).toHaveLength(1);
  });

  it('steers only the errors that persisted, not every error in the report', () => {
    const session = stableSession();
    enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 2_000 });
    const result = enqueuePreviewRuntimeSteering(session, [runtimeError, resourceError], { now: () => 12_000 });
    expect(result).toEqual(expect.objectContaining({ queued: true, count: 1 }));
    expect(session.steeringQueue[0].errors).toEqual([runtimeError]);
  });

  it('forgets sightings from an earlier build', () => {
    const session = stableSession();
    enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 2_000 });
    session.buildStartedAt = 20_000;
    session.previewReadyEarlyAt = 25_000;
    expect(enqueuePreviewRuntimeSteering(session, [runtimeError], { now: () => 26_000 }).reason).toBe('not-persistent');
  });

  it('drains queued feedback into user-role messages for the next model turn', () => {
    const session = stableSession();
    steerPersistent(session, [resourceError]);

    const messages = drainSteeringMessages(session);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toEqual({
      role: 'user',
      content: expect.stringContaining('Preview runtime feedback'),
    });
    expect(messages[0].content).toContain('Failed to load script');
    expect(messages[0].content).toContain('Do not ask the user');
    expect(session.steeringQueue).toEqual([]);
  });

  it('uses stable signatures for duplicate detection', () => {
    expect(previewErrorSignature([runtimeError])).toContain('ReferenceError');
  });
});

describe('user steering', () => {
  it('refuses to enqueue when the session is not running', () => {
    const session: any = { state: 'idle' };
    expect(enqueueUserSteering(session, 'continue')).toEqual({
      queued: false,
      reason: 'not-running',
    });
  });

  it('rejects empty / whitespace-only steers', () => {
    const session: any = { state: 'running' };
    expect(enqueueUserSteering(session, '   ')).toEqual({ queued: false, reason: 'empty' });
    expect(enqueueUserSteering(session, '')).toEqual({ queued: false, reason: 'empty' });
  });

  it('rejects steers over 4 000 chars', () => {
    const session: any = { state: 'running' };
    expect(enqueueUserSteering(session, 'x'.repeat(4_001))).toEqual({
      queued: false,
      reason: 'too-long',
    });
  });

  it('assigns an id, trims whitespace, fires onSteeringChange', () => {
    const events: any[] = [];
    const session: any = {
      state: 'running',
      onSteeringChange: (snap: any[], meta: any) => events.push({ snap, meta }),
    };
    const result = enqueueUserSteering(session, '  fix the header  ', { now: () => 1_000 });
    expect(result.queued).toBe(true);
    expect(result.id).toMatch(/^steer-1000-/);
    expect(session.steeringQueue).toHaveLength(1);
    expect(session.steeringQueue[0].text).toBe('fix the header');
    expect(events).toHaveLength(1);
    expect(events[0].meta.reason).toBe('enqueued');
    expect(events[0].snap[0].text).toBe('fix the header');
  });

  it('accepts steers while a build is queued before the worker starts', () => {
    const session: any = { state: 'idle', abortController: null };
    markBuildQueued(session, 'Build queued — waiting for an available worker...');

    const result = enqueueUserSteering(session, 'make the cards denser', { now: () => 1_000 });

    expect(result.queued).toBe(true);
    expect(session.steeringQueue[0].text).toBe('make the cards denser');
    expect(session.buildProgress.lastStep).toContain('Build queued');
  });

  it('caps the user-steer queue at 5', () => {
    const session: any = { state: 'running' };
    for (let i = 0; i < 5; i += 1) {
      expect(enqueueUserSteering(session, `s${i}`).queued).toBe(true);
    }
    expect(enqueueUserSteering(session, 's6')).toEqual({
      queued: false,
      reason: 'queue-full',
      cap: 5,
    });
    expect(session.steeringQueue).toHaveLength(5);
  });

  it('user steers bypass the preview-runtime dedup cooldown', () => {
    const session: any = { state: 'running' };
    expect(enqueueUserSteering(session, 'continue', { now: () => 1_000 }).queued).toBe(true);
    expect(enqueueUserSteering(session, 'continue', { now: () => 1_500 }).queued).toBe(true);
    expect(session.steeringQueue).toHaveLength(2);
  });

  it('deleteSteeringEntry removes by id and returns false for unknown ids', () => {
    const session: any = { state: 'running' };
    const { id } = enqueueUserSteering(session, 'first');
    enqueueUserSteering(session, 'second');
    expect(deleteSteeringEntry(session, id)).toBe(true);
    expect(session.steeringQueue).toHaveLength(1);
    expect(deleteSteeringEntry(session, 'steer-bogus')).toBe(false);
  });

  it('drains all user-steer entries on the next turn', () => {
    const session: any = { state: 'running' };
    enqueueUserSteering(session, 'first', { now: () => 1_000 });
    enqueueUserSteering(session, 'second', { now: () => 2_000 });
    enqueueUserSteering(session, 'third', { now: () => 3_000 });

    const messages = drainSteeringMessages(session);
    expect(messages).toHaveLength(3);
    expect(messages[0].content).toContain('User steering');
    expect(messages[0].content).toContain('first');
    expect(messages[2].content).toContain('third');
    expect(session.steeringQueue).toEqual([]);
  });

  it('drains user steers and preview-runtime errors together in FIFO order', () => {
    const session = stableSession();
    enqueueUserSteering(session, 'before', { now: () => 1_000 });
    steerPersistent(session, [runtimeError], 2_000);
    enqueueUserSteering(session, 'after', { now: () => 13_000 });

    const messages = drainSteeringMessages(session);
    expect(messages).toHaveLength(3);
    expect(messages[0].content).toContain('before');
    expect(messages[1].content).toContain('Preview runtime feedback');
    expect(messages[2].content).toContain('after');
  });

  it('getSteeringSnapshot exposes only user-steer entries to the UI', () => {
    const session = stableSession();
    enqueueUserSteering(session, 'visible');
    expect(steerPersistent(session, [runtimeError]).queued).toBe(true);

    const snap = getSteeringSnapshot(session);
    expect(snap).toHaveLength(1);
    expect(snap[0].text).toBe('visible');
    expect(snap[0].kind).toBe('user-steer');
  });

  it('drain fires onSteeringChange with reason="drained"', () => {
    const events: any[] = [];
    const session: any = {
      state: 'running',
      onSteeringChange: (_snap: any[], meta: any) => events.push(meta),
    };
    enqueueUserSteering(session, 'one');
    drainSteeringMessages(session);
    expect(events.map((e) => e.reason)).toEqual(['enqueued', 'drained']);
  });
});
