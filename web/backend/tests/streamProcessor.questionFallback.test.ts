import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  sendError: vi.fn(),
  glueGenerateQuestion: vi.fn(),
  isGlueAvailable: vi.fn(() => true),
  createProviderClientWithFallback: vi.fn(),
  resolveModel: vi.fn(() => ({ provider: 'codebase', model: { id: 'd4f' } })),
  getContextWindow: vi.fn(() => 131072),
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('../ws/protocol.js', () => ({
  send: mocks.send,
  sendError: mocks.sendError,
  broadcast: vi.fn(),
}));

vi.mock('../services/projectService.js', () => ({
  projectService: {},
}));

vi.mock('../providers/registry.js', () => ({
  resolveModel: mocks.resolveModel,
  getContextWindow: mocks.getContextWindow,
  DEFAULT_MODEL: 'deepseek-v4-flash',
}));

vi.mock('../agent/providers.js', () => ({
  createProviderClientWithFallback: mocks.createProviderClientWithFallback,
}));

vi.mock('../glue/glueClient.js', () => ({
  glueGenerateQuestion: mocks.glueGenerateQuestion,
  glueBuildComplete: vi.fn(),
  glueNarrate: vi.fn(),
  isGlueAvailable: mocks.isGlueAvailable,
}));

vi.mock('../agent/sessionManager.js', () => ({
  persistSession: vi.fn(),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: vi.fn(() => mocks.logger),
}));

import { generateNextQuestion } from '../codex/questionGeneration.js';

function makeSession() {
  return {
    state: 'idle',
    questionCount: 0,
    qaHistory: [],
    questionHistory: [],
    originalPrompt: 'Build a simple countdown timer',
    scaffoldId: 'vanilla',
  } as any;
}

function makeWs() {
  return {
    readyState: 1,
    send: vi.fn(),
  } as any;
}

/**
 * Rebuild the wire-shape frames from the mocked `send(ws, type, payload)`
 * so assertions read the same as the JSON a client would receive.
 */
function sentMessages() {
  return mocks.send.mock.calls.map(([, type, payload]: [unknown, string, Record<string, unknown>]) => ({
    type,
    ...payload,
  })) as any[];
}

/** Make the post-Glue provider fallback unavailable, leaving only the static pool. */
function disableProviderFallback() {
  mocks.createProviderClientWithFallback.mockImplementation(() => {
    throw new Error('no provider configured');
  });
}

describe('generateNextQuestion fallback handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps implementations, so a per-test mockReturnValue on the
    // provider fallback would leak into the next test's Glue-failure path.
    mocks.glueGenerateQuestion.mockReset();
    mocks.createProviderClientWithFallback.mockReset();
    mocks.isGlueAvailable.mockReturnValue(true);
    mocks.resolveModel.mockReturnValue({ provider: 'codebase', model: { id: 'd4f' } });
    mocks.getContextWindow.mockReturnValue(131072);
  });

  it('uses a fallback question when the model returns too few valid options', async () => {
    mocks.glueGenerateQuestion.mockResolvedValue({
      content: JSON.stringify({
        done: false,
        question: {
          id: 'q1',
          question: 'Which frontend technology?',
          type: 'select',
          options: [{ id: 'react', label: 'React', description: 'React app' }],
        },
      }),
      usage: null,
    });
    const ws = makeWs();

    const result = await generateNextQuestion(makeSession(), ws);

    expect(result).toEqual({ done: false });
    const messages = sentMessages();
    expect(messages.some((msg) => msg.type === 'error')).toBe(false);
    // The fallback pool rotates so repeated questions stay distinct, so pin the
    // shape rather than one specific prompt text.
    expect(messages[0]).toMatchObject({
      type: 'interactive-question',
      questionNumber: 1,
    });
    expect(typeof messages[0].data.question.question).toBe('string');
    expect(messages[0].data.question.question.length).toBeGreaterThan(0);
    expect(messages[0].data.question.options.length).toBeGreaterThanOrEqual(3);
  });

  it('uses a fallback question when the model returns non-json text', async () => {
    mocks.glueGenerateQuestion.mockResolvedValue({
      content: 'I would ask the user about polish.',
      usage: null,
    });
    const ws = makeWs();

    const result = await generateNextQuestion(makeSession(), ws);

    expect(result).toEqual({ done: false });
    const messages = sentMessages();
    expect(messages.map((msg) => msg.type)).toEqual(['interactive-question']);
    const optionIds = messages[0].data.question.options.map((opt: any) => opt.id);
    expect(optionIds.length).toBeGreaterThanOrEqual(3);
    expect(new Set(optionIds).size).toBe(optionIds.length);
  });

  it('uses a fallback question when Glue and the provider fallback both fail', async () => {
    mocks.glueGenerateQuestion.mockRejectedValue(new Error('all providers unavailable'));
    disableProviderFallback();
    const session = makeSession();
    const ws = makeWs();

    const result = await generateNextQuestion(session, ws);

    expect(result).toEqual({ done: false });
    expect(session.state).toBe('waiting_answer');
    expect(session.questionCount).toBe(1);
    expect(session.questionHistory).toHaveLength(1);
    const messages = sentMessages();
    expect(messages.map((msg) => msg.type)).toEqual(['interactive-question']);
    expect(typeof messages[0].data.question.question).toBe('string');
    expect(messages[0].data.question.question.length).toBeGreaterThan(0);
  });

  it('falls back to the session model when Glue is configured but fails', async () => {
    mocks.glueGenerateQuestion.mockRejectedValue(new Error('Glue API (primary) 402: payment required'));
    mocks.createProviderClientWithFallback.mockReturnValue({
      streamChat: async function* () {
        yield {
          choices: [
            {
              delta: {
                content: JSON.stringify({
                  done: false,
                  question: {
                    id: 'q1',
                    question: 'Pick a visual style',
                    type: 'select',
                    options: [
                      { id: 'clean', label: 'Clean', description: 'Minimal spacing and simple typography' },
                      { id: 'bold', label: 'Bold', description: 'High contrast with a louder personality' },
                    ],
                  },
                }),
              },
            },
          ],
        };
        yield {
          choices: [],
          usage: {
            prompt_tokens: 17,
            completion_tokens: 29,
          },
        };
      },
    });

    const session = {
      state: 'idle',
      questionCount: 0,
      qaHistory: [],
      questionHistory: [],
      originalPrompt: 'Build a creator analytics dashboard',
    };
    const ws = {};

    await expect(generateNextQuestion(session as any, ws as any)).resolves.toEqual({ done: false });

    expect(mocks.glueGenerateQuestion).toHaveBeenCalledTimes(1);
    expect(mocks.createProviderClientWithFallback).toHaveBeenCalledWith('codebase');
    expect(mocks.sendError).not.toHaveBeenCalled();
    expect(mocks.send).toHaveBeenCalledWith(
      ws,
      'token-usage',
      expect.objectContaining({
        inputTokens: 17,
        outputTokens: 29,
        contextWindow: 131072,
      }),
    );
    const interactiveCall = mocks.send.mock.calls.find(([, type]) => type === 'interactive-question');
    expect(interactiveCall).toBeTruthy();
    expect(interactiveCall?.[2]).toMatchObject({
      questionNumber: 1,
      canFinish: true,
      data: {
        question: {
          id: 'q1',
          question: 'Pick a visual style',
        },
      },
    });
    expect(session.state).toBe('waiting_answer');
    expect(session.questionCount).toBe(1);
    expect((session as any).lastQuestion).toMatchObject({
      id: 'q1',
      question: 'Pick a visual style',
    });
  });

  it('completes after one answered question without another provider round trip', async () => {
    const session = makeSession();
    session.questionCount = 1;
    session.qaHistory = [
      {
        questionId: 'q1',
        questionText: 'What should Codebase prioritize for this build?',
        answer: 'Polished UI',
        isCustom: false,
      },
    ];
    session.questionHistory = [
      {
        questionNumber: 1,
        question: {
          id: 'q1',
          question: 'What should Codebase prioritize for this build?',
          type: 'select',
          options: [
            { id: 'simple-fast', label: 'Simple and fast', description: 'Get to a working version quickly with minimal dependencies' },
            { id: 'polished-ui', label: 'Polished UI', description: 'Spend more effort on visual design and responsive details' },
            { id: 'feature-depth', label: 'Feature depth', description: 'Include more app behavior and edge cases' },
          ],
        },
        selectedAnswer: ['polished-ui'],
      },
    ];
    const ws = makeWs();

    const result = await generateNextQuestion(session, ws);

    expect(result).toEqual({ done: true, summary: 'Building project based on 1 answer' });
    const messages = sentMessages();
    expect(messages.map((msg) => msg.type)).toEqual(['questions-complete']);
    expect(messages[0]).toMatchObject({
      type: 'questions-complete',
      summary: 'Building project based on 1 answer',
    });
    expect(mocks.glueGenerateQuestion).not.toHaveBeenCalled();
    expect(mocks.createProviderClientWithFallback).not.toHaveBeenCalled();
  });
});
