/**
 * BuildRun owns a build turn's transient state; finalize() publishes the
 * result to the session in the shape the status API and persistence already
 * read, and detaches the run. A second build on the same session starts from
 * a fresh run.
 */
import { describe, expect, it } from 'vitest';
import {
  buildProgressOf,
  buildRunFor,
  buildTasksOf,
  buildTimelineOf,
  createBuildRun,
  isBuildRun,
  qaReadyOf,
  // @ts-expect-error JS module without types
} from '../agent/buildRun.js';
// @ts-expect-error JS module without types
import { createSessionShape, isFollowUpSession } from '../agent/sessionShape.js';
// @ts-expect-error JS module without types
import { createBuildTimeline } from '../agent/buildTimeline.js';

function liveSession(overrides: Record<string, unknown> = {}) {
  return createSessionShape({ sessionId: 's1', projectId: 'p1', model: 'm', ...overrides });
}

describe('createBuildRun', () => {
  it('starts every per-build field fresh', () => {
    const run = createBuildRun({ isFollowUp: false, model: 'm' });
    expect(isBuildRun(run)).toBe(true);
    expect(run.abort.controller.signal.aborted).toBe(false);
    expect(run.abort.cause).toBeNull();
    expect(run.tokens).toEqual({ input: 0, output: 0, cachedInput: 0 });
    expect(run.billing).toEqual({ debited: false, reserved: false, outcome: null });
    expect(run.progress).toEqual({ lastStep: 'Starting build...', filesCreated: [], turn: 0 });
    expect(run.repair.attempts).toBe(0);
    expect(run.verdict.qaReady).toBeUndefined();
    expect(run.verdict.lastBuildFailure).toBeNull();
    expect(run.verdict.lastBuildError).toBeNull();
    expect(run.verdict.validationWarnings).toBeNull();
  });

  it('derives qaReady from the one settle() path', () => {
    const run = createBuildRun();
    expect(run.verdict.qaReady).toBeUndefined();
    expect(run.verdict.settle({ ok: true, entry: 'index.html' })).toBe(true);
    expect(run.verdict.qaReady).toBe(true);
    run.verdict.settle({ ok: false, reason: 'qa-failed', hint: 'broken' });
    expect(run.verdict.qaReady).toBe(false);
    expect(run.verdict.finalValidation).toEqual({ ok: false, reason: 'qa-failed', hint: 'broken' });
  });
});

describe('finalize', () => {
  it('publishes lastBuildOutcome in the existing shape and clears currentRun', () => {
    const session = liveSession({ qaFailedCandidates: [{ path: 'a' }, { path: 'b' }] });
    const timeline = createBuildTimeline({ now: () => 1 });
    const run = createBuildRun({ timeline, qaFailedCandidatesAtStart: 1 });
    session.currentRun = run;
    run.completionSummary = 'Built a todo app.';
    run.verdict.settle({ ok: true });
    run.verdict.validationWarnings = ['w1'];

    const outcome = run.finalize(session, {
      status: 'completed',
      files: ['index.html', 'app.js'],
      finishedAt: 1_700_000_000_000,
    });

    expect(outcome).toEqual({
      status: 'completed',
      filesCreated: ['index.html', 'app.js'],
      fileCount: 2,
      qaFailures: 1,
      finishedAt: 1_700_000_000_000,
      summary: 'Built a todo app.',
      changedFiles: ['index.html', 'app.js'],
    });
    expect(session.lastBuildOutcome).toBe(outcome);
    expect(session.currentRun).toBeNull();
    expect(run.finalized).toBe(true);
    expect(session.qaReady).toBe(true);
    expect(session.lastBuildFailure).toBeNull();
    expect(session.lastValidationWarnings).toEqual(['w1']);
    expect(session.buildTimeline).toBe(timeline);
  });

  it('reports a failure with its reason and error, without a completion report', () => {
    const session = liveSession();
    const run = createBuildRun();
    session.currentRun = run;
    run.completionSummary = 'stale';
    run.verdict.lastBuildFailure = { reason: 'qa-failed', hint: 'Final preview validation failed.', at: 5 };
    run.verdict.settle({ ok: false, reason: 'qa-failed' });

    const outcome = run.finalize(session, {
      status: 'failed',
      reason: 'qa-failed',
      files: [],
      error: 'Final preview validation failed.',
      finishedAt: 7,
    });

    expect(outcome).toEqual({
      status: 'failed',
      reason: 'qa-failed',
      filesCreated: [],
      fileCount: 0,
      qaFailures: 0,
      finishedAt: 7,
      error: 'Final preview validation failed.',
    });
    expect(session.lastBuildFailure).toEqual({ reason: 'qa-failed', hint: 'Final preview validation failed.', at: 5 });
    expect(session.qaReady).toBe(false);
  });

  it('keeps the previous validation warnings when this build never validated', () => {
    const session = liveSession({ lastValidationWarnings: ['from last build'] });
    const run = createBuildRun();
    session.currentRun = run;
    run.finalize(session, { status: 'cancelled', files: [] });
    expect(session.lastValidationWarnings).toEqual(['from last build']);
  });

  it('gives two consecutive builds on one session fresh state', () => {
    const session = liveSession();
    const first = createBuildRun({ isFollowUp: false });
    session.currentRun = first;
    first.tokens.input = 500;
    first.repair.attempts = 2;
    first.toolCallCount = 9;
    first.verdict.settle({ ok: false, reason: 'qa-failed' });
    first.finalize(session, { status: 'failed', reason: 'qa-failed' });

    const second = createBuildRun({ isFollowUp: true });
    session.currentRun = second;
    expect(second).not.toBe(first);
    expect(second.tokens).toEqual({ input: 0, output: 0, cachedInput: 0 });
    expect(second.repair.attempts).toBe(0);
    expect(second.toolCallCount).toBe(0);
    expect(second.verdict.qaReady).toBeUndefined();
    expect(second.abort.controller).not.toBe(first.abort.controller);
    // The previous build's published verdict is still readable between builds.
    expect(session.lastBuildOutcome?.status).toBe('failed');
  });
});

describe('buildRunFor', () => {
  it('returns the live run during a build and null between builds', () => {
    const session = liveSession();
    expect(buildRunFor(session)).toBeNull();
    const run = createBuildRun();
    session.currentRun = run;
    expect(buildRunFor(session)).toBe(run);
    expect(buildRunFor(run)).toBe(run);
    expect(buildRunFor(null)).toBeNull();
  });

  it('aliases the legacy per-build fields of a bare session object', () => {
    const bare: Record<string, any> = {
      sessionId: 'bare',
      _buildTokens: { input: 1, output: 2, cachedInput: 0 },
      abortController: new AbortController(),
      qaReady: undefined,
    };
    const view = buildRunFor(bare);
    expect(buildRunFor(bare)).toBe(view);
    expect(view.tokens).toBe(bare._buildTokens);
    expect(view.abort.controller).toBe(bare.abortController);
    view.verdict.settle({ ok: false });
    expect(bare.qaReady).toBe(false);
    view.verdict.lastBuildError = 'tsc failed';
    expect(bare.lastBuildError).toBe('tsc failed');
    view.tokens = null;
    expect(bare._buildTokens).toBeNull();
    view.billing.reserved = true;
    expect(bare._buildReserved).toBe(true);
    bare.buildCount = 2;
    expect(view.isFollowUp).toBe(true);
  });

  it('exposes the in-flight record through the session readers, with admission fallbacks', () => {
    const session = liveSession({ buildProgress: { lastStep: 'Queued', filesCreated: [], turn: 0 } });
    expect(buildProgressOf(session)).toEqual({ lastStep: 'Queued', filesCreated: [], turn: 0 });
    expect(buildTasksOf(session)).toEqual([]);
    expect(buildTimelineOf(session)).toBeNull();
    expect(qaReadyOf(session)).toBeUndefined();

    const run = createBuildRun({ timeline: createBuildTimeline() });
    run.tasks.push({ id: 't1', status: 'pending' });
    session.currentRun = run;
    expect(buildProgressOf(session)).toBe(run.progress);
    expect(buildTasksOf(session)).toBe(run.tasks);
    expect(buildTimelineOf(session)).toBe(run.timeline);
    run.verdict.settle({ ok: true });
    expect(qaReadyOf(session)).toBe(true);
  });
});

describe('isFollowUpSession', () => {
  it('treats a session with no admitted build as a first build', () => {
    expect(isFollowUpSession(liveSession())).toBe(false);
  });

  it('does not count a chat-only exchange as a build', () => {
    const session = liveSession({
      chatHistory: [{ role: 'user', content: 'what does it do?' }, { role: 'assistant', content: 'A todo app.' }],
      followUpHistory: [{ prompt: 'what does it do?', filesChanged: [], summary: '[question] A todo app.' }],
      qaHistory: [{ question: 'Which style?', answer: 'Minimal' }],
    });
    expect(isFollowUpSession(session)).toBe(false);
  });

  it('is a follow-up once a build has run, or the project was restored as built', () => {
    expect(isFollowUpSession(liveSession({ buildCount: 1 }))).toBe(true);
    expect(isFollowUpSession(liveSession({ buildCompleted: true }))).toBe(true);
  });
});
