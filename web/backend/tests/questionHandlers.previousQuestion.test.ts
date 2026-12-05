import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: null as any,
  persistSession: vi.fn(),
  resolveScaffoldFromQA: vi.fn(),
  glueGeneratePlan: vi.fn(),
  isGlueAvailable: vi.fn(() => false),
  startBuildFromQA: vi.fn(),
}));

vi.mock('../agent/sessionManager.js', () => ({
  getSession: vi.fn(() => mocks.session),
  persistSession: mocks.persistSession,
}));

vi.mock('../codex/questionGeneration.js', () => ({
  generateNextQuestion: vi.fn(),
}));

vi.mock('../glue/glueClient.js', () => ({
  glueGeneratePlan: mocks.glueGeneratePlan,
  glueGenerateAppName: vi.fn(),
  glueAcknowledge: vi.fn(),
  isGlueAvailable: mocks.isGlueAvailable,
}));

vi.mock('../ws/planHandlers.js', () => ({
  startBuildFromQA: mocks.startBuildFromQA,
}));

vi.mock('../services/scaffoldResolver.js', () => ({
  resolveScaffoldFromQA: mocks.resolveScaffoldFromQA,
}));

import {
  handlePreviousQuestion,
  handleSkipQuestions,
  keepMeaningfulAppName,
  pinScaffoldForPlan,
  shouldGeneratePrebuildPlan,
} from '../ws/questionHandlers.js';

describe('shouldGeneratePrebuildPlan', () => {
  it('skips the duplicate planner for ordinary initial React and Next builds', () => {
    expect(shouldGeneratePrebuildPlan('scaffold-react')).toBe(false);
    expect(shouldGeneratePrebuildPlan('scaffold-next')).toBe(false);
  });

  it('preserves generated plans for other scaffold workflows', () => {
    expect(shouldGeneratePrebuildPlan('scaffold-3d-arena')).toBe(true);
    expect(shouldGeneratePrebuildPlan('scaffold-game')).toBe(true);
    expect(shouldGeneratePrebuildPlan(undefined)).toBe(true);
  });
});

describe('pinScaffoldForPlan', () => {
  beforeEach(() => {
    mocks.resolveScaffoldFromQA.mockReset();
  });

  it('reuses a healthy prompt-only decision when QA routing degrades', async () => {
    mocks.resolveScaffoldFromQA
      .mockResolvedValueOnce({
        scaffoldId: 'scaffold-vanilla',
        reason: 'routing failed: missing scaffoldId',
        source: 'fallback',
        confidence: 0,
      })
      .mockResolvedValueOnce({
        scaffoldId: 'scaffold-next',
        reason: 'explicit Next.js request',
        source: 'llm',
        confidence: 0.99,
      });
    const session = {
      sessionId: 'session-next',
      originalPrompt: 'Build this with Next.js App Router',
      qaHistory: [{ questionText: 'Visual style?', answer: 'Clean' }],
    };

    await expect(pinScaffoldForPlan(session)).resolves.toBe('scaffold-next');
    expect(session.scaffoldId).toBe('scaffold-next');
    expect(mocks.resolveScaffoldFromQA).toHaveBeenNthCalledWith(
      1,
      session.originalPrompt,
      session.qaHistory,
    );
    expect(mocks.resolveScaffoldFromQA).toHaveBeenNthCalledWith(2, session.originalPrompt, []);
  });

  it('keeps a healthy QA-enriched decision without rerouting', async () => {
    mocks.resolveScaffoldFromQA.mockResolvedValue({
      scaffoldId: 'scaffold-react',
      reason: 'answer selected React',
      source: 'llm',
      confidence: 0.95,
    });
    const session = {
      sessionId: 'session-react',
      originalPrompt: 'Build an analytics dashboard',
      qaHistory: [{ questionText: 'Framework?', answer: 'React' }],
    };

    await expect(pinScaffoldForPlan(session)).resolves.toBe('scaffold-react');
    expect(mocks.resolveScaffoldFromQA).toHaveBeenCalledTimes(1);
  });

  it('keeps the existing fallback when prompt-only routing also degrades', async () => {
    mocks.resolveScaffoldFromQA
      .mockResolvedValueOnce({
        scaffoldId: 'scaffold-vanilla',
        reason: 'QA route unavailable',
        source: 'fallback',
        confidence: 0,
      })
      .mockResolvedValueOnce({
        scaffoldId: 'scaffold-vanilla',
        reason: 'prompt route unavailable',
        source: 'fallback',
        confidence: 0,
      });
    const session = {
      sessionId: 'session-fallback',
      originalPrompt: 'Build a dashboard',
      qaHistory: [{ questionText: 'Style?', answer: 'Clean' }],
    };

    await expect(pinScaffoldForPlan(session)).resolves.toBe('scaffold-vanilla');
    expect(session.scaffoldId).toBe('scaffold-vanilla');
  });
});

describe('keepMeaningfulAppName', () => {
  it('keeps the project-derived name when Glue returns its fallback', () => {
    const session = { appName: 'freelance-finance-dashboard' };
    expect(keepMeaningfulAppName(session, 'untitled-app')).toBe('freelance-finance-dashboard');
    expect(session.appName).toBe('freelance-finance-dashboard');
  });

  it('accepts a meaningful generated name', () => {
    const session = { appName: 'finance-dashboard' };
    expect(keepMeaningfulAppName(session, 'freelancer-command-center')).toBe('freelancer-command-center');
    expect(session.appName).toBe('freelancer-command-center');
  });
});

describe('handlePreviousQuestion', () => {
  beforeEach(() => {
    mocks.persistSession.mockClear();
    mocks.session = {
      state: 'waiting_answer',
      originalPrompt: 'build a creator revenue estimator',
      questionCount: 3,
      lastQuestion: { id: 'q3', question: 'Which categories?', options: [] },
      qaHistory: [
        { questionId: 'q1', questionText: 'Style?', answer: 'Clean' },
        { questionId: 'q2', questionText: 'Which video categories?', answer: 'Tech' },
      ],
      questionHistory: [
        {
          questionNumber: 1,
          question: { id: 'q1', question: 'Style?', options: [{ id: 'clean', label: 'Clean' }] },
          selectedAnswer: ['clean'],
        },
        {
          questionNumber: 2,
          question: { id: 'q2', question: 'Which video categories?', options: [{ id: 'tech', label: 'Tech' }] },
          selectedAnswer: ['tech'],
        },
        {
          questionNumber: 3,
          question: { id: 'q3', question: 'Which commission model?', options: [{ id: 'flat', label: 'Flat' }] },
          selectedAnswer: [],
        },
      ],
    };
  });

  it('pops the last answer and replays that question with its selected answer', async () => {
    const ws = { readyState: 1, send: vi.fn() };

    await handlePreviousQuestion(ws as any, {}, 'session-1');

    expect(mocks.session.qaHistory).toEqual([
      { questionId: 'q1', questionText: 'Style?', answer: 'Clean' },
    ]);
    expect(mocks.session.questionCount).toBe(2);
    expect(mocks.session.lastQuestion.id).toBe('q2');
    expect(mocks.persistSession).toHaveBeenCalledWith('session-1');

    const sent = JSON.parse((ws.send as any).mock.calls[0][0]);
    expect(sent).toMatchObject({
      type: 'interactive-question',
      questionNumber: 2,
      canFinish: true,
      data: {
        selectedAnswer: ['tech'],
        question: { id: 'q2' },
      },
    });
  });

  it('can recover from client-supplied question data for sessions created before question history existed', async () => {
    mocks.session.questionHistory = [];
    const ws = { readyState: 1, send: vi.fn() };

    await handlePreviousQuestion(ws as any, {
      previousQuestionNumber: 2,
      previousQuestion: {
        id: 'q2',
        question: 'Which video categories?',
        options: [
          { id: 'beauty', label: 'Beauty' },
          { id: 'tech', label: 'Tech' },
        ],
      },
    }, 'session-1');

    const sent = JSON.parse((ws.send as any).mock.calls[0][0]);
    expect(sent.data.selectedAnswer).toEqual(['tech']);
    expect(mocks.session.lastQuestion.id).toBe('q2');
  });
});

describe('handleSkipQuestions', () => {
  beforeEach(() => {
    mocks.isGlueAvailable.mockReturnValue(false);
    mocks.glueGeneratePlan.mockReset();
    mocks.startBuildFromQA.mockReset();
  });

  it('persists the first answer before continuing to plan generation', async () => {
    mocks.session = {
      state: 'waiting_answer',
      originalPrompt: 'build an operations dashboard',
      questionCount: 1,
      lastQuestion: {
        id: 'q1',
        question: 'Which KPIs should appear?',
        options: [
          { id: 'deliveries', label: 'Total deliveries' },
          { id: 'drivers', label: 'Active drivers' },
        ],
      },
      qaHistory: [],
      questionHistory: [{
        questionNumber: 1,
        question: { id: 'q1', question: 'Which KPIs should appear?' },
        selectedAnswer: [],
      }],
    };
    mocks.persistSession.mockClear();
    const ws = { readyState: 1, send: vi.fn() };

    await handleSkipQuestions(ws as any, {
      questionId: 'q1',
      answer: ['deliveries', 'drivers'],
    }, 'session-1');

    expect(mocks.session.questionHistory[0]).toMatchObject({
      selectedAnswer: ['deliveries', 'drivers'],
      answerText: 'Total deliveries, Active drivers',
    });
    expect(mocks.session.qaHistory.at(-1)).toMatchObject({
      questionId: 'q1',
      answer: 'Total deliveries, Active drivers',
    });
    expect(mocks.persistSession).toHaveBeenCalledWith('session-1');
  });

  it('starts an ordinary React build without waiting for a generated plan', async () => {
    mocks.isGlueAvailable.mockReturnValue(true);
    mocks.session = {
      sessionId: 'session-react',
      userId: 'user-1',
      projectId: 'project-1',
      scaffoldId: 'scaffold-react',
      state: 'waiting_answer',
      originalPrompt: 'Build a React operations dashboard',
      questionCount: 1,
      lastQuestion: null,
      qaHistory: [{ questionId: 'q1', questionText: 'Priority?', answer: 'Delivery status' }],
      questionHistory: [],
    };
    const ws = { readyState: 1, send: vi.fn() };

    await handleSkipQuestions(ws as any, {}, 'session-react');

    expect(mocks.glueGeneratePlan).not.toHaveBeenCalled();
    expect(mocks.startBuildFromQA).toHaveBeenCalledWith(
      ws,
      mocks.session,
      'session-react',
      null,
    );
  });
});
