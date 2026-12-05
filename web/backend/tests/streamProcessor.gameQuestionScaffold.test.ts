/**
 * A game prompt must never be asked which framework to use.
 *
 * The SPEC flow asks its questions BEFORE a scaffold is resolved, so on a game
 * prompt the genre already fixes the skeleton while `session.scaffoldId` is
 * still undefined. Without pre-resolving, the model asks "which framework?",
 * the user picks one, and game routing then overrides the answer — they chose a
 * stack and silently got a different one.
 *
 * This has now regressed TWICE: the original fix (f268326d) was dropped when the
 * question call site was refactored, and the fallback prompt never carried the
 * context at all. Both paths are asserted here so a future refactor that drops
 * the argument fails loudly instead of silently reintroducing the question.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  sendError: vi.fn(),
  glueGenerateQuestion: vi.fn(),
  isGlueAvailable: vi.fn(() => true),
  createProviderClientWithFallback: vi.fn(),
  resolveModel: vi.fn(() => ({ provider: 'codebase', model: { id: 'd4f' } })),
  getContextWindow: vi.fn(() => 131072),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  resolveGameScaffoldFromPrompt: vi.fn(async () => 'scaffold-3d-physics'),
}));

vi.mock('../ws/protocol.js', () => ({
  send: mocks.send,
  sendError: mocks.sendError,
  broadcast: vi.fn(),
}));
vi.mock('../services/projectService.js', () => ({ projectService: {} }));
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
vi.mock('../agent/sessionManager.js', () => ({ persistSession: vi.fn() }));
vi.mock('../lib/logger.js', () => ({ createLogger: vi.fn(() => mocks.logger) }));

// Scaffold selection is an LLM call now — stub the decision so this suite tests
// the wiring (does the id reach the question generator?) and not the model.
vi.mock('../services/scaffoldResolver.js', () => ({
  resolveGameScaffoldFromPrompt: mocks.resolveGameScaffoldFromPrompt,
}));

import { generateNextQuestion } from '../codex/questionGeneration.js';

const GAME_PROMPT =
  "Build a 3D physics puzzle game called Ironworks Collapse. I'm a wrecking ball on a "
  + 'chain swinging around a rusty industrial yard, and I have to topple stacks of steel '
  + 'crates into a pit before a 90 second timer runs out.';

function makeSession(originalPrompt: string) {
  return {
    state: 'idle',
    questionCount: 0,
    qaHistory: [],
    questionHistory: [],
    originalPrompt,
    // Deliberately undefined: this is the real pre-Q&A state, and the bug only
    // appears when the scaffold has not been pinned yet.
    scaffoldId: undefined,
  } as any;
}

const makeWs = () => ({ readyState: 1, send: vi.fn() }) as any;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isGlueAvailable.mockReturnValue(true);
  mocks.resolveGameScaffoldFromPrompt.mockResolvedValue('scaffold-3d-physics');
  mocks.glueGenerateQuestion.mockResolvedValue({
    content: JSON.stringify({ done: true, summary: 'ok' }),
    usage: null,
  });
});

describe('game prompts never get a framework question', () => {
  it('passes the genre-resolved scaffold to the Glue question generator', async () => {
    await generateNextQuestion(makeSession(GAME_PROMPT), makeWs());

    expect(mocks.glueGenerateQuestion).toHaveBeenCalled();
    const [, , , scaffoldId] = mocks.glueGenerateQuestion.mock.calls[0]!;
    // A 4th argument at all is the contract; dropping it is the exact regression.
    expect(scaffoldId).toBe('scaffold-3d-physics');
  });

  it('injects the suppression instruction into the provider-fallback prompt', async () => {
    mocks.isGlueAvailable.mockReturnValue(false);
    let captured = '';
    mocks.createProviderClientWithFallback.mockImplementation(() => ({
      async *streamChat({ messages }: any) {
        captured = messages[0].content;
        yield { choices: [{ delta: { content: JSON.stringify({ done: true, summary: 'ok' }) } }] };
      },
    }));

    await generateNextQuestion(makeSession(GAME_PROMPT), makeWs());

    expect(captured).toContain('scaffold-3d-physics');
    expect(captured).toContain('NEVER ask which framework');
  });

  it('leaves app prompts alone so their framework question survives', async () => {
    mocks.resolveGameScaffoldFromPrompt.mockResolvedValue(null);
    await generateNextQuestion(makeSession('Build me a SaaS analytics dashboard'), makeWs());

    const [, , , scaffoldId] = mocks.glueGenerateQuestion.mock.calls[0]!;
    expect(scaffoldId).toBeNull();
  });

  it('respects an explicitly pinned scaffold over genre resolution', async () => {
    const session = makeSession(GAME_PROMPT);
    session.scaffoldId = 'scaffold-react';

    await generateNextQuestion(session, makeWs());

    const [, , , scaffoldId] = mocks.glueGenerateQuestion.mock.calls[0]!;
    expect(scaffoldId).toBe('scaffold-react');
  });
});
