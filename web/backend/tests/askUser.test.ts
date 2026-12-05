/**
 * Mid-build ask_user — the agent blocks on a clarifying question, the user's
 * answer resumes the build. Covers the emit→resolve round-trip, the free-text
 * "Other" decode, option validation, and the walk-away timeout.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as sessionManager from '../agent/sessionManager.js';
// @ts-ignore — JS module
import { createToolHandlers } from '../agent/toolHandlers.js';
// @ts-ignore — JS module
import { handleAgentQuestionAnswer } from '../ws/questionHandlers.js';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

function setup() {
  const events: Array<{ type: string; payload: any }> = [];
  const session: any = { userId: 'u1' };
  const sendAll = (type: string, payload: any) => events.push({ type, payload });
  const handlers = createToolHandlers('/tmp', { sessionId: 's1', session, sendAll });
  vi.spyOn(sessionManager, 'getSession').mockReturnValue(session);
  return { events, session, handlers };
}

describe('ask_user', () => {
  it('emits an agent-question and resolves with the user answer', async () => {
    const { events, handlers } = setup();
    const p = handlers.ask_user({ question: 'Which auth?', options: ['Email', 'Google OAuth'] });
    await Promise.resolve();
    expect(events[0].type).toBe('agent-question');
    expect(events[0].payload).toMatchObject({ questionId: 'ask-1', question: 'Which auth?', options: ['Email', 'Google OAuth'] });

    handleAgentQuestionAnswer({ questionId: 'ask-1', answer: ['Google OAuth'] }, 's1');
    expect(await p).toBe('The user answered: Google OAuth');
  });

  it('decodes a free-text "Other" answer', async () => {
    const { handlers } = setup();
    const p = handlers.ask_user({ question: 'Brand color?', options: ['Blue', 'Green'] });
    await Promise.resolve();
    handleAgentQuestionAnswer({ questionId: 'ask-1', answer: ['__other:Hot pink'] }, 's1');
    expect(await p).toBe('The user answered: Hot pink');
  });

  it('ignores a stale answer for a question that already resolved', async () => {
    const { session, handlers } = setup();
    const p = handlers.ask_user({ question: 'X?', options: ['a', 'b'] });
    await Promise.resolve();
    handleAgentQuestionAnswer({ questionId: 'ask-1', answer: ['a'] }, 's1');
    await p;
    // A second (stale) answer must not throw or re-resolve.
    expect(() => handleAgentQuestionAnswer({ questionId: 'ask-1', answer: ['b'] }, 's1')).not.toThrow();
    expect(session.pendingAgentQuestion).toBeNull();
  });

  it('releases an earlier question when a second one replaces it', async () => {
    const { session, handlers } = setup();
    const first = handlers.ask_user({ question: 'Auth?', options: ['a', 'b'] });
    await Promise.resolve();
    const second = handlers.ask_user({ question: 'Payments?', options: ['c', 'd'] });
    await Promise.resolve();

    expect(await first).toMatch(/replaced by a newer question/);

    handleAgentQuestionAnswer({ questionId: 'ask-2', answer: ['d'] }, 's1');
    expect(await second).toBe('The user answered: d');
  });

  it('requires at least two options', async () => {
    const { handlers } = setup();
    expect(await handlers.ask_user({ question: 'x', options: ['only one'] })).toMatch(/at least 2/);
    expect(await handlers.ask_user({ question: '', options: ['a', 'b'] })).toMatch(/non-empty question/);
  });

  it('proceeds with a best-effort note if nobody answers in time', async () => {
    vi.useFakeTimers();
    const { handlers } = setup();
    const p = handlers.ask_user({ question: 'X?', options: ['a', 'b'] });
    await vi.advanceTimersByTimeAsync(4 * 60_000 + 100);
    expect(await p).toMatch(/No answer from the user/);
  });
});
