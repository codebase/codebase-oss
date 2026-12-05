/**
 * Unit tests for buildSessionRestoredPayload + sendBuildCatchUp.
 * Q-17 — explicit client-initiated sessionRestore must be idempotent and
 * must replay in-flight build state so the UI doesn't snap back to idle.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  buildSessionRestoredPayload,
  parseWsReplayOptions,
  sendBuildCatchUp,
  sendWsEventReplay,
} from '../ws/handler.js';
// @ts-expect-error — plain JS module
import { markBuildQueued } from '../agent/buildRuntimeState.js';

function makeWs() {
  return { readyState: 1, send: vi.fn() };
}

describe('buildSessionRestoredPayload', () => {
  it('returns null when session is missing', () => {
    expect(buildSessionRestoredPayload(null)).toBeNull();
  });

  it('carries advisory quality notes across a reload (T1.3)', () => {
    const qualityNotes = { version: 1, headline: 'Your app is ready', primary: [{ id: 'note-link-error', code: 'browser-link-error', title: 'A link', evidence: '', confidence: 'high', fixHint: '' }], more: [] };
    const p = buildSessionRestoredPayload({
      sessionId: 's1', projectId: 'p1', model: 'gpt', state: 'idle', qualityNotes,
    });
    expect(p?.qualityNotes).toEqual(qualityNotes);
    expect(buildSessionRestoredPayload({ sessionId: 's1', model: 'gpt', state: 'idle' })?.qualityNotes).toBeNull();
  });

  it('maps session.state === "running" to buildRunning=true', () => {
    const p = buildSessionRestoredPayload({
      sessionId: 's1', projectId: 'p1', model: 'gpt', state: 'running',
      qaHistory: [], chatHistory: [],
    });
    expect(p?.buildRunning).toBe(true);
    expect(p?.buildCompleted).toBe(false);
  });

  it('treats queued builds as running during restore', () => {
    const session = {
      sessionId: 's1',
      projectId: 'p1',
      model: 'gpt',
      state: 'idle',
    };
    markBuildQueued(session, 'Build queued — waiting for an available worker...');

    const p = buildSessionRestoredPayload(session);
    expect(p?.buildRunning).toBe(true);
    expect(p?.buildCompleted).toBe(false);
  });

  it('restores an unanswered question as an active pipeline stage', () => {
    const pendingQuestion = {
      id: 'q2',
      question: 'Which color scheme?',
      options: [{ id: 'dark', label: 'Dark' }],
    };
    const p = buildSessionRestoredPayload({
      sessionId: 's1',
      projectId: 'p1',
      model: 'gpt',
      state: 'waiting_answer',
      lastQuestion: pendingQuestion,
      questionCount: 2,
    });

    expect(p?.buildRunning).toBe(true);
    expect(p?.buildCompleted).toBe(false);
    expect(p?.pendingQuestion).toEqual(pendingQuestion);
    expect(p?.questionNumber).toBe(2);
  });

  it('does not infer completion from an idle pre-build project', () => {
    const p = buildSessionRestoredPayload({
      sessionId: 's1', projectId: 'p1', model: 'gpt', state: 'idle',
    });
    expect(p?.buildCompleted).toBe(false);
    expect(p?.buildRunning).toBe(false);
  });

  it('restores explicit completed state', () => {
    const p = buildSessionRestoredPayload({
      sessionId: 's1',
      projectId: 'p1',
      model: 'gpt',
      state: 'idle',
      buildCompleted: true,
    });
    expect(p?.buildCompleted).toBe(true);
    expect(p?.buildRunning).toBe(false);
  });

  it('preserves a preview-available incomplete result after reload', () => {
    const payload = buildSessionRestoredPayload({
      sessionId: 's1', projectId: 'p1', state: 'idle', buildCompleted: true,
      lastBuildOutcome: { status: 'failed', reason: 'max_turns', completionStatus: 'incomplete' },
    });
    expect(payload?.buildRunning).toBe(false);
    expect(payload?.buildOutcome).toBe('incomplete');
    expect(payload?.buildCompleted).toBe(true);
  });

  it.each([
    ['completed', 'success'],
    ['failed', 'failed'],
    ['cancelled', 'aborted'],
  ])('restores terminal status %s as build outcome %s', (status, expected) => {
    const p = buildSessionRestoredPayload({
      sessionId: 's1',
      projectId: 'p1',
      model: 'gpt',
      state: 'idle',
      lastBuildOutcome: { status },
    });

    expect(p?.buildOutcome).toBe(expected);
  });

  it('restores the canonical project UUID and app name', () => {
    const p = buildSessionRestoredPayload({
      sessionId: 's1',
      projectId: 'p1',
      projectUuid: '00000000-0000-4000-8000-000000000001',
      appName: 'finance-dashboard',
      model: 'gpt',
      state: 'idle',
    });
    expect(p?.projectUuid).toBe('00000000-0000-4000-8000-000000000001');
    expect(p?.appName).toBe('finance-dashboard');
  });

  it('preserves Auto routing separately from the last concrete worker model', () => {
    const p = buildSessionRestoredPayload({
      sessionId: 's1',
      projectId: 'p1',
      model: 'deepseek-v4-pro',
      autoRouting: true,
      state: 'idle',
    });
    expect(p?.model).toBe('deepseek-v4-pro');
    expect(p?.autoRouting).toBe(true);
  });

  it('restores selected question answers for reload-safe cards', () => {
    const questionHistory = [{
      questionNumber: 1,
      question: { id: 'q1', question: 'Pick metrics' },
      selectedAnswer: ['deliveries', 'drivers'],
    }];
    const p = buildSessionRestoredPayload({
      sessionId: 's1', projectId: 'p1', model: 'gpt', state: 'running', questionHistory,
    });
    expect(p?.questionHistory).toEqual(questionHistory);
  });

  it('wipes chat/qa history for template forks', () => {
    const p = buildSessionRestoredPayload({
      sessionId: 's1', model: 'gpt', state: 'idle',
      forkedFrom: 'tmpl', templateTitle: 'Gallery pick',
      qaHistory: [{ q: 'x' }], chatHistory: [{ role: 'user', content: 'hi' }],
      questionHistory: [{ question: { id: 'q1' }, selectedAnswer: ['x'] }],
    });
    expect(p?.qaHistory).toEqual([]);
    expect(p?.chatHistory).toEqual([]);
    expect(p?.questionHistory).toEqual([]);
    expect(p?.forkedFrom).toBe('tmpl');
  });

  it('is idempotent — repeated calls return equal payloads and do not mutate the session', () => {
    const session = {
      sessionId: 's1', projectId: 'p1', model: 'gpt', state: 'running',
      qaHistory: [{ q: 'one' }], chatHistory: [],
      buildLedger: [{ step: 'a' }],
    };
    const snapshot = JSON.parse(JSON.stringify(session));
    const a = buildSessionRestoredPayload(session);
    const b = buildSessionRestoredPayload(session);
    expect(a).toEqual(b);
    expect(session).toEqual(snapshot);
  });
});

describe('sendBuildCatchUp', () => {
  it('no-ops when session is not running', () => {
    const ws = makeWs();
    sendBuildCatchUp(ws, { state: 'idle', buildProgress: { lastStep: 'x' } });
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('no-ops when there is no buildProgress', () => {
    const ws = makeWs();
    sendBuildCatchUp(ws, { state: 'running' });
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('emits progress + file-created events for in-flight build', () => {
    const ws = makeWs();
    sendBuildCatchUp(ws, {
      state: 'running',
      scaffoldId: 'scaffold-vanilla',
      projectId: 'p1',
      buildProgress: { lastStep: 'Writing index.html', filesCreated: ['index.html', 'app.js'] },
    });
    const msgs = ws.send.mock.calls.map((c: unknown[]) => JSON.parse(c[0] as string));
    expect(msgs[0]).toMatchObject({ type: 'progress', message: 'Writing index.html' });
    expect(msgs.filter((m) => m.type === 'file-created').map((m) => m.fileName))
      .toEqual(['index.html', 'app.js']);
    expect(msgs.filter((m) => m.type === 'file-created').map((m) => m.scaffoldId))
      .toEqual(['scaffold-vanilla', 'scaffold-vanilla']);
  });
});

describe('WS event replay', () => {
  it('parses bounded replay options from the WebSocket URL', () => {
    const url = new URL('ws://localhost/ws?since=100&replayTail=9999');
    expect(parseWsReplayOptions(url)).toEqual({ since: 100, tail: 500 });

    const defaults = parseWsReplayOptions(new URL('ws://localhost/ws?since=nope'));
    expect(defaults).toEqual({ since: null, tail: 200 });
  });

  it('replays persisted events after the supplied cursor', async () => {
    const sent: Array<{ type: string; [key: string]: unknown }> = [];
    const ws = makeWs();
    const readEvents = vi.fn(async () => [
      { t: 100, type: 'progress', payload: { message: 'old' } },
      { t: 200, type: 'progress', payload: { message: 'new' } },
      { t: 300, type: 'file-created', payload: { fileName: 'src/App.tsx' } },
    ]);

    const result = await sendWsEventReplay(ws, 'sess-1', {
      since: 100,
      tail: 50,
      readEvents,
      sendFn: (_ws: unknown, type: string, payload: Record<string, unknown>) => {
        sent.push({ type, ...payload });
      },
    });

    expect(readEvents).toHaveBeenCalledWith('sess-1', { tail: 50 });
    expect(sent).toEqual([
      { type: 'progress', message: 'new', replayed: true, replayCursor: 200 },
      { type: 'file-created', fileName: 'src/App.tsx', replayed: true, replayCursor: 300 },
      { type: 'replay-complete', replayed: 2, replayCursor: 300 },
    ]);
    expect(result).toEqual({ replayed: 2, replayCursor: 300 });
  });
});
