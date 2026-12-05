/**
 * Thinking after the first write is a per-deploy switch, off by default
 * (behaviour unchanged). See agent/thinkingPolicy.js for the measurements.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ANTHROPIC_THINKING_OFF_PARAMS,
  OVERFLOW_THINKING_BUDGET_DEFAULT,
  overflowThinkingBudget,
  reasoningEffort,
  resolveTurnParams,
  THINKING_OFF_PARAMS,
  thinkingAfterFirstWriteDisabled,
  // @ts-expect-error — plain JS module
} from '../agent/thinkingPolicy.js';
import { AgentEvent } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';

const d4f = { providerId: 'codebase', model: 'd4f' };

describe('resolveTurnParams', () => {
  afterEach(() => { delete process.env.CODEBASE_D4F_THINKING_AFTER_FIRST_WRITE; });

  it('leaves every turn alone by default', () => {
    expect(thinkingAfterFirstWriteDisabled({})).toBe(false);
    expect(resolveTurnParams(d4f, {})).toBeNull();
    expect(resolveTurnParams(d4f, { CODEBASE_D4F_THINKING_AFTER_FIRST_WRITE: 'on' })).toBeNull();
  });

  it('switches thinking off only after the first write of a d4f first build', () => {
    const env = { CODEBASE_D4F_THINKING_AFTER_FIRST_WRITE: 'off' };
    const turnParams = resolveTurnParams(d4f, env);
    expect(turnParams).toBeTypeOf('function');
    expect(turnParams!({ turn: 0, firstWriteSeen: false })).toBeNull();
    expect(turnParams!({ turn: 3, firstWriteSeen: true })).toEqual({ chat_template_kwargs: { enable_thinking: false } });
    expect(turnParams!({ turn: 3, firstWriteSeen: true })).toBe(THINKING_OFF_PARAMS);
  });

  it('never applies to follow-ups or to other models and providers', () => {
    const env = { CODEBASE_D4F_THINKING_AFTER_FIRST_WRITE: 'off' };
    expect(resolveTurnParams({ ...d4f, isFollowUp: true }, env)).toBeNull();
    expect(resolveTurnParams({ providerId: 'codebase-qwen', model: 'q27fp8' }, env)).toBeNull();
    expect(resolveTurnParams({ providerId: 'codebase', model: 'deepseek-v4-pro' }, env)).toBeNull();
  });

  describe('overflow model (DeepSeek, Messages-API thinking object)', () => {
    const overflow = { providerId: 'deepseek', model: 'deepseek-v4-pro' };

    it('caps the thinking budget by default and switches thinking off after the first write of a first build', () => {
      const turnParams = resolveTurnParams(overflow, {});
      expect(turnParams).toBeTypeOf('function');
      expect(turnParams!({ turn: 0, firstWriteSeen: false })).toEqual({ thinking: { type: 'enabled', budget_tokens: OVERFLOW_THINKING_BUDGET_DEFAULT } });
      expect(turnParams!({ turn: 4, firstWriteSeen: true })).toBe(ANTHROPIC_THINKING_OFF_PARAMS);
      expect(ANTHROPIC_THINKING_OFF_PARAMS).toEqual({ thinking: { type: 'disabled' } });
    });

    it('keeps the capped budget on every follow-up turn, and on first builds when the switch is left on', () => {
      const followUp = resolveTurnParams({ ...overflow, isFollowUp: true }, {})!;
      expect(followUp({ turn: 5, firstWriteSeen: true })).toEqual({ thinking: { type: 'enabled', budget_tokens: 4096 } });
      const keepThinking = resolveTurnParams(overflow, { CODEBASE_OVERFLOW_THINKING_AFTER_FIRST_WRITE: 'on' })!;
      expect(keepThinking({ turn: 5, firstWriteSeen: true })).toEqual({ thinking: { type: 'enabled', budget_tokens: 4096 } });
    });

    it('reads the budget from the env and never goes below the API minimum', () => {
      expect(overflowThinkingBudget({})).toBe(4096);
      expect(overflowThinkingBudget({ CODEBASE_OVERFLOW_THINKING_BUDGET: '8000' })).toBe(8000);
      expect(overflowThinkingBudget({ CODEBASE_OVERFLOW_THINKING_BUDGET: '100' })).toBe(1024);
      expect(overflowThinkingBudget({ CODEBASE_OVERFLOW_THINKING_BUDGET: 'lots' })).toBe(4096);
      const turnParams = resolveTurnParams(overflow, { CODEBASE_OVERFLOW_THINKING_BUDGET: '8000' })!;
      expect(turnParams({ turn: 0, firstWriteSeen: false })).toEqual({ thinking: { type: 'enabled', budget_tokens: 8000 } });
    });
  });

  it('reads the process env when none is given', () => {
    process.env.CODEBASE_D4F_THINKING_AFTER_FIRST_WRITE = 'OFF';
    expect(resolveTurnParams(d4f)).toBeTypeOf('function');
  });
});

describe('resolveTurnParams reasoning effort', () => {
  afterEach(() => { delete process.env.CODEBASE_D4F_REASONING_EFFORT; });

  it('caps reasoning on every thinking turn, first builds and follow-ups alike', () => {
    const env = { CODEBASE_D4F_REASONING_EFFORT: 'low' };
    expect(reasoningEffort(env)).toBe('low');
    const first = resolveTurnParams(d4f, env)!;
    expect(first({ turn: 0, firstWriteSeen: false })).toEqual({ reasoning_effort: 'low' });
    expect(first({ turn: 4, firstWriteSeen: true })).toEqual({ reasoning_effort: 'low' });
    const followUp = resolveTurnParams({ ...d4f, isFollowUp: true }, env)!;
    expect(followUp({ turn: 2, firstWriteSeen: false })).toEqual({ reasoning_effort: 'low' });
  });

  it('is dropped once thinking is switched off after the first write', () => {
    const env = { CODEBASE_D4F_REASONING_EFFORT: 'Low', CODEBASE_D4F_THINKING_AFTER_FIRST_WRITE: 'off' };
    const turnParams = resolveTurnParams(d4f, env)!;
    expect(turnParams({ turn: 0, firstWriteSeen: false })).toEqual({ reasoning_effort: 'low' });
    expect(turnParams({ turn: 3, firstWriteSeen: true })).toBe(THINKING_OFF_PARAMS);
  });

  it('ignores values the server does not define and other models', () => {
    for (const raw of ['', ' ', 'max', 'yes', 'off']) {
      expect(reasoningEffort({ CODEBASE_D4F_REASONING_EFFORT: raw })).toBeNull();
      expect(resolveTurnParams(d4f, { CODEBASE_D4F_REASONING_EFFORT: raw })).toBeNull();
    }
    expect(resolveTurnParams({ providerId: 'codebase', model: 'deepseek-v4-pro' }, { CODEBASE_D4F_REASONING_EFFORT: 'low' })).toBeNull();
  });
});

describe('agentLoop turnParams', () => {
  function textChunk(content: string) {
    return { choices: [{ delta: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
  }
  function writeChunk(id: string) {
    return {
      choices: [{
        delta: { tool_calls: [{ index: 0, id, function: { name: 'write_file', arguments: JSON.stringify({ path: 'a.js', content: 'x' }) } }] },
        finish_reason: 'tool_calls',
      }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    };
  }
  const conversation = () => {
    const messages: any[] = [{ role: 'user', content: 'build' }];
    return {
      getMessages: () => [...messages],
      addMessage: vi.fn((m: any) => messages.push(m)),
      estimateTotalTokens: () => 10,
      needsCompaction: () => false,
      recordUsage: vi.fn(),
      getStats: () => ({}),
    } as any;
  };

  it('asks for overrides each turn with the governor\'s first-write state and forwards them to the provider', async () => {
    const responses = [[writeChunk('c1')], [textChunk('done')]];
    let n = 0;
    const provider = {
      streamChat: vi.fn(() => {
        const chunks = responses[n] ?? responses[responses.length - 1];
        n += 1;
        return (async function* () { for (const c of chunks) yield c; })();
      }),
    };
    const turnParams = vi.fn(({ firstWriteSeen }: { firstWriteSeen: boolean }) => (firstWriteSeen ? THINKING_OFF_PARAMS : null));
    const events: any[] = [];
    for await (const e of agentLoop({
      provider, model: 'd4f', conversation: conversation(), toolHandlers: { write_file: async () => 'Created a.js' }, turnParams,
    })) events.push(e);

    expect(events.some((e) => e.type === AgentEvent.DONE)).toBe(true);
    expect(turnParams).toHaveBeenNthCalledWith(1, { turn: 0, firstWriteSeen: false });
    expect(turnParams).toHaveBeenNthCalledWith(2, { turn: 1, firstWriteSeen: true });
    expect(provider.streamChat.mock.calls[0][0]).not.toHaveProperty('paramOverrides');
    expect(provider.streamChat.mock.calls[1][0]).toMatchObject({ paramOverrides: THINKING_OFF_PARAMS });
  });
});
