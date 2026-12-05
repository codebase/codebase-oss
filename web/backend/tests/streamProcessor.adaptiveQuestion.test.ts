import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  glueGenerateQuestion: vi.fn(),
  isGlueAvailable: vi.fn(() => true),
  send: vi.fn(),
  broadcast: vi.fn(),
  sendError: vi.fn(),
  persistSession: vi.fn(),
}));

vi.mock('../glue/glueClient.js', () => ({
  glueGenerateQuestion: mocks.glueGenerateQuestion,
  glueBuildComplete: vi.fn(),
  glueNarrate: vi.fn(),
  isGlueAvailable: mocks.isGlueAvailable,
}));

vi.mock('../ws/protocol.js', () => ({
  send: mocks.send,
  sendError: mocks.sendError,
  broadcast: mocks.broadcast,
}));

vi.mock('../agent/sessionManager.js', () => ({
  persistSession: mocks.persistSession,
}));

import { generateNextQuestion } from '../codex/questionGeneration.js';

describe('generateNextQuestion', () => {
  beforeEach(() => {
    mocks.glueGenerateQuestion.mockReset();
    mocks.isGlueAvailable.mockReset();
    mocks.isGlueAvailable.mockReturnValue(true);
    mocks.send.mockReset();
    mocks.broadcast.mockReset();
    mocks.sendError.mockReset();
    mocks.persistSession.mockReset();
    mocks.persistSession.mockResolvedValue(undefined);
  });

  it('finishes after one answer without requesting a second adaptive question', async () => {
    mocks.glueGenerateQuestion.mockResolvedValue({
      content: JSON.stringify({
        done: false,
        question: {
          id: 'q2',
          question: 'What should Codebase prioritize for this build?',
          type: 'select',
          options: [
            { id: 'opt1', label: 'Polished UI', description: 'Make it look refined' },
            { id: 'opt2', label: 'Speed', description: 'Ship the core path quickly' },
          ],
        },
      }),
      usage: null,
    });

    const session = {
      originalPrompt: 'Build me a kanban board with Next.js and Tailwind.',
      qaHistory: [
        {
          questionId: 'q1',
          questionText: 'What should Codebase prioritize for this build?',
          answer: 'Polished UI',
        },
      ],
      questionCount: 1,
      questionHistory: [
        {
          questionNumber: 1,
          question: {
            id: 'q1',
            question: 'What should Codebase prioritize for this build?',
            type: 'select',
            options: [
              { id: 'opt1', label: 'Polished UI', description: 'Make it look refined' },
              { id: 'opt2', label: 'Speed', description: 'Ship the core path quickly' },
            ],
          },
          selectedAnswer: ['opt1'],
        },
      ],
      state: 'waiting_answer',
      wsClients: new Set(),
    };

    const result = await generateNextQuestion(session as any, {} as any);

    expect(result).toEqual({ done: true, summary: 'Building project based on 1 answer' });
    expect(session.questionCount).toBe(1);
    expect(session.questionHistory).toHaveLength(1);

    expect(mocks.send).toHaveBeenCalledWith(
      expect.anything(),
      'questions-complete',
      expect.objectContaining({
        summary: 'Building project based on 1 answer',
      }),
    );
    expect(mocks.glueGenerateQuestion).not.toHaveBeenCalled();
    expect(mocks.sendError).not.toHaveBeenCalled();
  });

  it('uses one local fallback question, then completes without a second provider call', async () => {
    mocks.glueGenerateQuestion.mockRejectedValue(
      new Error('Glue API (fallback) 400: organization_delinquent'),
    );

    const session = {
      originalPrompt: 'Build me a kanban board with Next.js and Tailwind.',
      qaHistory: [],
      questionCount: 0,
      questionHistory: [],
      state: 'idle',
      wsClients: new Set(),
    };

    await expect(generateNextQuestion(session as any, {} as any)).resolves.toEqual({ done: false });

    const firstQuestion = session.questionHistory[0]?.question;
    session.qaHistory.push({
      questionId: firstQuestion?.id,
      questionText: firstQuestion?.question,
      answer: 'Clean & Minimal',
    });

    await expect(generateNextQuestion(session as any, {} as any)).resolves.toEqual({
      done: true,
      summary: 'Building project based on 1 answer',
    });

    expect(session.questionCount).toBe(1);
    expect(session.questionHistory).toHaveLength(1);
    expect(session.questionHistory[0]?.question.question).toBe(
      'What visual style do you prefer for this project?',
    );
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.glueGenerateQuestion).toHaveBeenCalledTimes(1);
    expect(mocks.sendError).not.toHaveBeenCalled();
  });

  it('delivers Q1 to the replacement session socket after canonical navigation', async () => {
    let finishQuestion: ((value: { content: string; usage: null }) => void) | undefined;
    let finishPersist: (() => void) | undefined;
    mocks.glueGenerateQuestion.mockReturnValue(new Promise((resolve) => {
      finishQuestion = resolve;
    }));
    mocks.persistSession.mockReturnValue(new Promise<void>((resolve) => {
      finishPersist = resolve;
    }));

    const initiatingSocket = { readyState: 3, send: vi.fn() };
    const replacementSocket = { readyState: 1, send: vi.fn() };
    const session = {
      sessionId: 'session-reconnect',
      originalPrompt: 'Build a responsive architecture client portal in Next.js.',
      qaHistory: [],
      questionCount: 0,
      questionHistory: [],
      state: 'idle',
      wsClients: new Set([replacementSocket]),
    };

    const pending = generateNextQuestion(session as any, initiatingSocket as any);
    finishQuestion?.({
      content: JSON.stringify({
        done: false,
        question: {
          id: 'q1',
          question: 'Which visual direction should the portal use?',
          type: 'select',
          options: [
            { id: 'warm', label: 'Warm editorial', description: 'Calm and tactile' },
            { id: 'mono', label: 'Monochrome', description: 'Restrained and precise' },
          ],
        },
      }),
      usage: null,
    });

    await vi.waitFor(() => {
      expect(mocks.persistSession).toHaveBeenCalledWith('session-reconnect');
    });
    expect(mocks.broadcast).not.toHaveBeenCalled();
    finishPersist?.();

    await expect(pending).resolves.toEqual({ done: false });
    expect(session.state).toBe('waiting_answer');
    expect(mocks.send).not.toHaveBeenCalledWith(
      initiatingSocket,
      'interactive-question',
      expect.anything(),
    );
    expect(mocks.broadcast).toHaveBeenCalledWith(
      session.wsClients,
      'interactive-question',
      expect.objectContaining({
        questionNumber: 1,
        data: expect.objectContaining({
          question: expect.objectContaining({ id: 'q1' }),
        }),
      }),
    );
  });

  it('discards a question response that arrives after pre-build cancellation', async () => {
    let finishQuestion: ((value: { content: string; usage: null }) => void) | undefined;
    mocks.glueGenerateQuestion.mockReturnValue(new Promise((resolve) => {
      finishQuestion = resolve;
    }));
    const session = {
      sessionId: 'session-cancelled',
      originalPrompt: 'Build a responsive incident timer.',
      qaHistory: [],
      questionCount: 0,
      questionHistory: [],
      state: 'idle',
      wsClients: new Set(),
    };

    const pending = generateNextQuestion(session as any, {} as any);
    session.state = 'idle';
    (session as any).pipelineCancelledAt = 42;
    (session as any).lastBuildOutcome = {
      status: 'cancelled',
      filesCreated: [],
      fileCount: 0,
      finishedAt: 42,
    };
    finishQuestion?.({
      content: JSON.stringify({
        done: false,
        question: {
          id: 'q1',
          question: 'Which visual direction?',
          type: 'select',
          options: [
            { id: 'dark', label: 'Dark', description: 'Dark controls' },
            { id: 'light', label: 'Light', description: 'Light controls' },
          ],
        },
      }),
      usage: null,
    });

    await expect(pending).resolves.toEqual({ done: false, cancelled: true });
    expect(session.state).toBe('idle');
    expect(session.questionCount).toBe(0);
    expect(session.questionHistory).toEqual([]);
    expect(mocks.persistSession).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it('re-persists cancellation when Stop races the question snapshot write', async () => {
    let finishPersist: (() => void) | undefined;
    mocks.glueGenerateQuestion.mockResolvedValue({
      content: JSON.stringify({
        done: false,
        question: {
          id: 'q1',
          question: 'Which visual direction?',
          type: 'select',
          options: [
            { id: 'dark', label: 'Dark', description: 'Dark controls' },
            { id: 'light', label: 'Light', description: 'Light controls' },
          ],
        },
      }),
      usage: null,
    });
    mocks.persistSession
      .mockImplementationOnce(() => new Promise<void>((resolve) => {
        finishPersist = resolve;
      }))
      .mockResolvedValue(undefined);
    const session = {
      sessionId: 'session-persist-race',
      originalPrompt: 'Build a responsive incident timer.',
      qaHistory: [],
      questionCount: 0,
      questionHistory: [],
      state: 'idle',
      wsClients: new Set(),
    };

    const pending = generateNextQuestion(session as any, {} as any);
    await vi.waitFor(() => expect(mocks.persistSession).toHaveBeenCalledTimes(1));
    session.state = 'idle';
    (session as any).pipelineCancelledAt = 42;
    (session as any).lastBuildOutcome = {
      status: 'cancelled',
      filesCreated: [],
      fileCount: 0,
      finishedAt: 42,
    };
    finishPersist?.();

    await expect(pending).resolves.toEqual({ done: false, cancelled: true });
    expect(mocks.persistSession).toHaveBeenCalledTimes(2);
    expect(session.state).toBe('idle');
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });
});
