// @vitest-environment jsdom
/**
 * A build refused before it was queued (incident 2026-09-27: "A build is
 * already running for this account") has no files, log or stored
 * transcript. Reloading it showed an empty workspace. The prompt and the
 * reason must come back, once, from the session snapshot.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../types';
import type { WsHandlerContext } from '../types';

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/backendAuth', () => ({ authedBackendFetch: fetchMock }));
vi.mock('../../../utils', () => ({ getBackendHttpBase: () => 'https://example.test' }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }));

import { handleSessionRestored } from '../sessionHandlers';
import { handleError } from '../metadataHandlers';
import { withPreQueueTurn, parsePreQueueOutcome } from '../preQueueOutcome';
import { createMockContext } from './mockContext';

const PROMPT = 'Build a coffee roaster storefront in React';
const REASON = 'You already have a build running. It needs to finish (or be stopped) before the next one starts.';

const restoredSnapshot = {
  sessionId: 'rejected-session',
  projectId: '29d65877',
  state: 'idle',
  buildRunning: false,
  buildCompleted: false,
  buildOutcome: 'rejected',
  preQueueOutcome: {
    id: 'outcome-1',
    status: 'rejected',
    reason: 'user_active_limit',
    message: REASON,
    prompt: PROMPT,
    activeBuild: { projectUuid: 'uuid-running', appName: 'Coffee Roaster' },
  },
};

/** A ctx whose setMessages really applies updaters, so the transcript can be inspected. */
function transcriptContext(initial: Message[] = []) {
  let messages = initial;
  const ctx = createMockContext({
    setMessages: vi.fn((update: Message[] | ((prev: Message[]) => Message[])) => {
      messages = typeof update === 'function' ? update(messages) : update;
    }) as unknown as WsHandlerContext['setMessages'],
    setStopActionHref: vi.fn(),
    // The socket is bound to the restored session.
    sessionIdRef: { current: restoredSnapshot.sessionId },
  });
  return { ctx, messages: () => messages };
}

beforeEach(() => {
  fetchMock.mockReset();
  // The stored transcript for a refused first build is empty.
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, session: { messages: [] } }) });
});

describe('reloading a refused build', () => {
  it('shows the original prompt and why it did not run', async () => {
    const { ctx, messages } = transcriptContext();

    handleSessionRestored(restoredSnapshot, ctx);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(messages().map((m) => [m.role, m.content])).toEqual([
      ['user', PROMPT],
      ['assistant', REASON],
    ]);
    expect(ctx.setStopCause).toHaveBeenCalledWith('build_rejected');
    expect(ctx.setStopMessage).toHaveBeenCalledWith(REASON);
    expect(ctx.setStopActionHref).toHaveBeenCalledWith('/workspace/uuid-running');
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('aborted');
    expect(ctx.setIsGenerating).toHaveBeenLastCalledWith(false);
  });

  it('keeps earlier conversation and appends the refused turn after it', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, session: { messages: [
        { role: 'user', content: 'Make a landing page' },
        { role: 'assistant', content: 'Done — your landing page is live.' },
      ] } }),
    });
    const { ctx, messages } = transcriptContext();

    handleSessionRestored(restoredSnapshot, ctx);
    await vi.waitFor(() => expect(messages()).toHaveLength(4));

    expect(messages().map((m) => m.content)).toEqual([
      'Make a landing page',
      'Done — your landing page is live.',
      PROMPT,
      REASON,
    ]);
  });

  it('is shown once across repeated reconnects', async () => {
    const { ctx, messages } = transcriptContext();
    handleSessionRestored(restoredSnapshot, ctx);
    handleSessionRestored(restoredSnapshot, ctx);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(messages()).toHaveLength(2);
  });

  it('is ignored while a newer build is running', () => {
    const { ctx, messages } = transcriptContext();
    handleSessionRestored({ ...restoredSnapshot, buildRunning: true, sessionId: undefined }, ctx);
    expect(messages()).toEqual([]);
    expect(ctx.setStopCause).not.toHaveBeenCalledWith('build_rejected');
  });
});

describe('live refusal', () => {
  it('replaces the pending reply and keeps the typed turn', () => {
    const typed: Message[] = [
      { id: 'user-1', role: 'user', content: PROMPT, timestamp: '2026-09-27T19:38:08Z' },
      { id: 'assistant-1', role: 'assistant', content: '', timestamp: '2026-09-27T19:38:08Z' },
    ];
    const { ctx, messages } = transcriptContext(typed);

    handleError({
      type: 'error',
      errorType: 'build_rejected',
      reason: 'user_active_limit',
      outcomeId: 'outcome-1',
      message: REASON,
      prompt: PROMPT,
      activeBuild: { projectUuid: 'uuid-running' },
    }, ctx);

    expect(messages().map((m) => [m.role, m.content])).toEqual([['user', PROMPT], ['assistant', REASON]]);

    // The reconnect snapshot that follows does not add it again.
    handleSessionRestored({ ...restoredSnapshot, sessionId: undefined }, ctx);
    expect(messages()).toHaveLength(2);
  });

  it('treats a queue outage as a failed build, not a refusal', () => {
    const { ctx } = transcriptContext();
    handleError({ errorType: 'build_failed', outcomeId: 'o2', message: 'Build failed: Connection is closed.', prompt: PROMPT }, ctx);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('failed');
    expect(ctx.setStopCause).toHaveBeenCalledWith(null);
  });
});

describe('withPreQueueTurn', () => {
  it('does not claim a prompt when the backend had none', () => {
    const outcome = parsePreQueueOutcome({ id: 'o3', status: 'rejected', message: 'Busy', prompt: '' })!;
    expect(withPreQueueTurn([], outcome).map((m) => m.role)).toEqual(['assistant']);
  });
});
