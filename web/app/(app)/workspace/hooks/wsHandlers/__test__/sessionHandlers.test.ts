// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';

// Restore fetches the stored transcript in the background. Unstubbed, that
// request fails after the test ends and its warning races worker teardown.
vi.mock('@/lib/backendAuth', () => ({
  authedBackendFetch: vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }),
}));

import { authedBackendFetch } from '@/lib/backendAuth';
import { handleReady, handleSessionRestored, mergeRestoredHistory, restoreQuestionAnswers } from '../sessionHandlers';
import { createMockContext } from './mockContext';

describe('handleSessionRestored', () => {
  it('collapses consecutive legacy reply copies without removing repeated replies across user turns', () => {
    const message = (id: string, role: 'user' | 'assistant', content: string) => ({ id, role, content, timestamp: 't' });
    const stored = [message('u1', 'user', 'Build'), message('a1', 'assistant', 'Done'),
      message('a2', 'assistant', 'Done'), message('u2', 'user', 'Do that again'), message('a3', 'assistant', 'Done')];
    expect(mergeRestoredHistory([], stored).map(m => m.id)).toEqual(['u1', 'a1', 'u2', 'a3']);
  });

  it('restores checked answers into locked question cards after reload', () => {
    const messages = [{
      id: 'q2',
      role: 'assistant' as const,
      content: JSON.stringify({
        type: 'interactive-questions',
        data: { questions: [{ id: 'q2', question: 'Pick metrics' }] },
        _answered: true,
      }),
      timestamp: new Date().toISOString(),
    }];
    const restored = restoreQuestionAnswers(messages, [{
      question: { id: 'q2' },
      selectedAnswer: ['deliveries', 'drivers'],
    }]);
    expect(JSON.parse(restored[0]!.content)._answers).toEqual({
      q2: ['deliveries', 'drivers'],
    });
  });

  it('restores advisory quality notes from the last passing build (T1.3)', () => {
    const notes = { version: 1, headline: 'Your app is ready', primary: [], more: [] };
    const ctx = createMockContext();
    handleSessionRestored({ sessionId: 'session-1', buildRunning: false, qualityNotes: notes }, ctx);
    expect(ctx.setQualityNotes).toHaveBeenCalledWith(notes);

    const none = createMockContext();
    handleSessionRestored({ sessionId: 'session-1', buildRunning: false, qualityNotes: null }, none);
    expect(none.setQualityNotes).toHaveBeenCalledWith(null);
  });

  it('restores canonical project identity and a meaningful app name', () => {
    const projectUuid = '00000000-0000-4000-8000-000000000001';
    localStorage.removeItem(`codebase_projectSession_${projectUuid}`);
    const ctx = createMockContext({
      navigateToWorkspace: vi.fn(() => {
        expect(localStorage.getItem(`codebase_projectSession_${projectUuid}`)).toBe('session-1');
      }),
    });
    handleSessionRestored({
      sessionId: 'session-1',
      projectId: 'project-1',
      projectUuid,
      appName: 'finance-dashboard',
      buildRunning: false,
    }, ctx);

    expect(ctx.setProjectId).toHaveBeenCalledWith('project-1');
    expect(ctx.navigateToWorkspace).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000001');
    expect(ctx.setAppName).toHaveBeenCalledWith('finance-dashboard');
  });

  it('restores a persisted failure so Easy Mode cannot resume a dead build', () => {
    const ctx = createMockContext();
    handleSessionRestored({
      sessionId: 'session-1',
      projectId: 'project-1',
      buildRunning: false,
      buildCompleted: true,
      buildOutcome: 'failed',
    }, ctx);

    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('failed');
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
  });

  it('restores Codebase Auto instead of pinning the last concrete worker', () => {
    const ctx = createMockContext();
    handleSessionRestored({
      sessionId: 'session-1',
      projectId: 'project-1',
      model: 'deepseek-v4-pro',
      autoRouting: true,
      state: 'idle',
    }, ctx);

    expect(ctx.setCurrentModel).toHaveBeenCalledWith('d4f');
    expect(ctx.setSelectedModel).toHaveBeenCalledWith('d4f');
    expect(ctx.selectedModelRef.current).toBe('d4f');
    expect(ctx.sessionModelRestoredRef.current).toBe(true);

    const websocket = { readyState: WebSocket.OPEN, send: vi.fn() } as unknown as WebSocket;
    handleReady({}, ctx, websocket);
    expect(websocket.send).toHaveBeenCalledWith(JSON.stringify({ type: 'set-model', modelId: 'd4f' }));
  });

  it('keeps an explicitly selected concrete model on restore', () => {
    const ctx = createMockContext();
    handleSessionRestored({
      sessionId: 'session-1',
      projectId: 'project-1',
      model: 'deepseek-v4-pro',
      autoRouting: false,
      state: 'idle',
    }, ctx);

    expect(ctx.setSelectedModel).toHaveBeenCalledWith('deepseek-v4-pro');
    expect(ctx.selectedModelRef.current).toBe('deepseek-v4-pro');
  });

  it('does not replace a meaningful name with the naming fallback', () => {
    const ctx = createMockContext();
    handleSessionRestored({ sessionId: 'session-1', appName: 'untitled-app' }, ctx);
    expect(ctx.setAppName).not.toHaveBeenCalled();
  });

  it('restores a pending question and keeps the pipeline active', () => {
    const ctx = createMockContext();
    handleSessionRestored({
      sessionId: 'session-1',
      projectId: 'project-1',
      model: 'd4f',
      state: 'waiting_answer',
      buildRunning: true,
      questionNumber: 2,
      pendingQuestion: {
        id: 'q2',
        question: 'Which color scheme?',
        options: [{ id: 'dark', label: 'Dark' }],
      },
    }, ctx);

    expect(ctx.setIsGenerating).toHaveBeenCalledWith(true);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith(
      'Question ready — choose an option to continue.',
    );
    expect(ctx.setCurrentQuestionNumber).toHaveBeenCalledWith(2);
    expect(ctx.setMessages).toHaveBeenCalled();

    const setter = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (
      previous: Array<{ content: string }>,
    ) => Array<{ content: string }>;
    const restored = setter([]);
    const payload = JSON.parse(restored[0]!.content);
    expect(payload.type).toBe('interactive-questions');
    expect(payload.data.questions[0].id).toBe('q2');
    expect(payload._answered).not.toBe(true);
  });

  it('does not duplicate a pending question already present in chat', () => {
    const ctx = createMockContext();
    handleSessionRestored({
      sessionId: 'session-1',
      buildRunning: true,
      questionNumber: 1,
      pendingQuestion: { id: 'q1', question: 'Pick one', options: [] },
    }, ctx);

    const setter = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (
      previous: Array<{ content: string }>,
    ) => Array<{ content: string }>;
    const existing = [{
      content: JSON.stringify({
        type: 'interactive-questions',
        data: { questions: [{ id: 'q1' }] },
      }),
    }];
    expect(setter(existing)).toEqual(existing);
  });

  it('adds the interrupted-build notice once across reconnects', () => {
    const snapshot = { sessionId: 'session-1', buildRunning: false, buildInterrupted: true };
    const ctx = createMockContext();
    handleSessionRestored(snapshot, ctx);
    handleSessionRestored(snapshot, ctx);
    const setters = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0]) as Array<
      (previous: Array<{ id: string; content: string }>) => Array<{ id: string; content: string }>
    >;
    const result = setters.reduce((messages, setter) => setter(messages), [] as Array<{ id: string; content: string }>);
    expect(result.filter((message) => message.content.startsWith('Previous build was interrupted'))).toHaveLength(1);
  });

  it('describes a genuinely running restored build as resuming', () => {
    const ctx = createMockContext();
    handleSessionRestored({
      sessionId: 'session-1',
      projectId: 'project-1',
      buildRunning: true,
    }, ctx);

    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith(
      'Reconnected — resuming build...',
    );
  });
});

describe('chat history restore', () => {
  const msg = (id: string, role: 'user' | 'assistant', content: string) => ({ id, role, content, timestamp: '2026-01-01T00:00:00.000Z' });
  const historyResponse = (messages: Array<{ role: string; content: string }>) => ({
    ok: true,
    json: async () => ({ success: true, session: { messages } }),
  });

  it('replaces restore placeholders with the stored transcript', () => {
    const restored = [msg('m1', 'user', 'hi'), msg('m2', 'assistant', 'hello')];
    expect(mergeRestoredHistory([msg('restored-q1', 'assistant', 'q')], restored)).toEqual(restored);
  });

  it('keeps a live message that arrived before the history, after the history', () => {
    const live = msg('live-1', 'assistant', 'build finished');
    const restored = [msg('m1', 'user', 'make a game'), msg('m2', 'assistant', 'on it')];
    expect(mergeRestoredHistory([live], restored)).toEqual([...restored, live]);
  });

  it('leaves a chat that already holds the full transcript untouched', () => {
    const prev = [msg('a', 'user', 'make a game'), msg('b', 'assistant', 'on it')];
    const restored = [msg('m1', 'user', 'make a game'), msg('m2', 'assistant', 'on it')];
    expect(mergeRestoredHistory(prev, restored)).toBe(prev);
  });

  it('drops history that resolves after the user switched sessions', async () => {
    vi.mocked(authedBackendFetch).mockResolvedValueOnce(historyResponse([{ role: 'user', content: 'old session turn' }]) as unknown as Response);
    const ctx = createMockContext({ sessionIdRef: { current: 'session-a' } });
    handleSessionRestored({ sessionId: 'session-a', buildRunning: false }, ctx);
    ctx.sessionIdRef.current = 'session-b';
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ctx.setMessages).not.toHaveBeenCalled();
  });

  it('applies history for the session that is still current', async () => {
    vi.mocked(authedBackendFetch).mockResolvedValueOnce(historyResponse([{ role: 'user', content: 'current turn' }]) as unknown as Response);
    const ctx = createMockContext({ sessionIdRef: { current: 'session-a' } });
    handleSessionRestored({ sessionId: 'session-a', buildRunning: false }, ctx);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const setter = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0] as (prev: unknown[]) => Array<{ content: string }>;
    expect(setter([]).map((m) => m.content)).toEqual(['current turn']);
  });
});
