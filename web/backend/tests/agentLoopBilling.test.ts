/**
 * Every provider call the agent loop makes must reach the build ledger as a
 * USAGE event — compaction summaries and cut-off turns included.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { AgentEvent } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';

function conversation(opts: { needsCompaction?: () => boolean } = {}): any {
  const messages: any[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'build it' },
  ];
  return {
    messages,
    getMessages: vi.fn(() => [...messages]),
    addMessage: vi.fn((msg: any) => messages.push(msg)),
    estimateTotalTokens: vi.fn(() => 1000),
    needsCompaction: vi.fn(opts.needsCompaction || (() => false)),
    compact: vi.fn(async (llmCall: any) => {
      await llmCall({ messages: [{ role: 'user', content: 'summarize' }] });
      return true;
    }),
    recordUsage: vi.fn(),
    getStats: vi.fn(() => ({ totalTokens: 1000, turns: 1, compactions: 0 })),
    contextWindow: 128000,
    _reactiveCompactAttempted: false,
  };
}

function streamOf(chunks: any[]) {
  return (async function* () {
    for (const chunk of chunks) yield chunk;
  })();
}

async function collect(gen: AsyncGenerator<any>) {
  const events: any[] = [];
  for await (const event of gen) events.push(event);
  return events;
}

describe('agentLoop billing', () => {
  it('emits the compaction call usage so the build ledger bills it', async () => {
    let calls = 0;
    const provider = {
      streamChat: vi.fn(() => {
        calls += 1;
        if (calls === 1) {
          // Compaction summary call.
          return streamOf([
            { choices: [{ delta: { content: 'summary' }, finish_reason: 'stop' }] },
            { choices: [], usage: { prompt_tokens: 9000, completion_tokens: 400 } },
          ]);
        }
        return streamOf([
          { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] },
          { choices: [], usage: { prompt_tokens: 100, completion_tokens: 5 } },
        ]);
      }),
    };
    let compactChecks = 0;
    const convo = conversation({ needsCompaction: () => (compactChecks++ < 2) });

    const events = await collect(agentLoop({
      provider, model: 'm', conversation: convo, tools: [], toolHandlers: {}, session: { sessionId: 's' },
    }));
    expect(provider.streamChat).toHaveBeenCalledTimes(2);
    for (const [args] of provider.streamChat.mock.calls) expect(args).toMatchObject({ sessionId: 's' });

    const usage = events.filter((e) => e.type === AgentEvent.USAGE);
    const compactionUsage = usage.find((e) => e.phase === 'compaction');
    expect(compactionUsage?.usage).toMatchObject({ prompt_tokens: 9000, completion_tokens: 400 });
    expect(usage.reduce((sum, e) => sum + e.usage.prompt_tokens, 0)).toBe(9100);
  });

  it('attributes each USAGE event to the model that served the stream', async () => {
    const provider = {
      streamChat: vi.fn(() => streamOf([
        // A mid-turn fallback: the primary's usage, then the backup's.
        { choices: [], usage: { prompt_tokens: 50, completion_tokens: 1 }, servedModel: 'primary' },
        { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 70, completion_tokens: 3 }, servedModel: 'backup' },
      ])),
    };
    const convo = conversation();
    const events = await collect(agentLoop({
      provider, model: 'primary', conversation: convo, tools: [], toolHandlers: {},
    }));
    const usage = events.filter((e) => e.type === AgentEvent.USAGE);
    expect(usage.map((e) => [e.model, e.usage.prompt_tokens])).toEqual([['primary', 50], ['backup', 70]]);
    expect(convo.recordUsage).toHaveBeenCalledWith(expect.objectContaining({ prompt_tokens: 120 }));
  });

  it('bills an estimate for a turn cut off by the pathological-tail guard', async () => {
    let calls = 0;
    const provider = {
      streamChat: vi.fn(() => {
        calls += 1;
        if (calls === 1) return streamOf([{ choices: [{ delta: { content: 'abcdefghij'.repeat(40) } }] }]);
        return streamOf([
          { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] },
          { choices: [], usage: { prompt_tokens: 100, completion_tokens: 5 } },
        ]);
      }),
    };
    const events = await collect(agentLoop({
      provider, model: 'm', conversation: conversation(), tools: [], toolHandlers: {},
    }));
    const estimated = events.filter((e) => e.type === AgentEvent.USAGE && e.usage.estimated);
    expect(estimated).toHaveLength(1);
    expect(estimated[0].usage.prompt_tokens).toBe(1000);
    expect(estimated[0].usage.completion_tokens).toBe(100);
    expect(estimated[0].model).toBe('m');
  });

  it('bills an estimate for a turn aborted mid-stream', async () => {
    const controller = new AbortController();
    const provider = {
      streamChat: vi.fn(() => (async function* () {
        yield { choices: [{ delta: { content: 'x'.repeat(40) } }] };
        controller.abort({ code: 'budget-exceeded' });
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      })()),
    };
    const events = await collect(agentLoop({
      provider, model: 'm', conversation: conversation(), tools: [], toolHandlers: {}, signal: controller.signal,
    }));
    const usage = events.filter((e) => e.type === AgentEvent.USAGE);
    expect(usage).toHaveLength(1);
    expect(usage[0].usage).toMatchObject({ prompt_tokens: 1000, completion_tokens: 10, estimated: true });
    expect(events.at(-1)).toMatchObject({ type: AgentEvent.DONE, reason: 'aborted' });
  });

  it('bills an estimate for a turn killed by a fatal stream error', async () => {
    const provider = {
      streamChat: vi.fn(() => (async function* () {
        yield { choices: [{ delta: { content: 'y'.repeat(80) } }] };
        throw Object.assign(new Error('upstream 500'), { statusCode: 500 });
      })()),
    };
    const events = await collect(agentLoop({
      provider, model: 'm', conversation: conversation(), tools: [], toolHandlers: {},
    }));
    const usage = events.filter((e) => e.type === AgentEvent.USAGE);
    expect(usage).toHaveLength(1);
    expect(usage[0].usage).toMatchObject({ prompt_tokens: 1000, completion_tokens: 20, estimated: true });
    expect(events.at(-1)).toMatchObject({ type: AgentEvent.DONE, reason: 'error' });
  });

  it('bills nothing for a request that failed before any response', async () => {
    const provider = {
      streamChat: vi.fn(() => (async function* () {
        throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
      })()),
    };
    const events = await collect(agentLoop({
      provider, model: 'm', conversation: conversation(), tools: [], toolHandlers: {},
    }));
    expect(events.filter((e) => e.type === AgentEvent.USAGE)).toEqual([]);
  });

  it('falls back to the loop model when the provider does not tag usage', async () => {
    const provider = {
      streamChat: vi.fn(() => streamOf([
        { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1 } },
      ])),
    };
    const events = await collect(agentLoop({
      provider, model: 'loop-model', conversation: conversation(), tools: [], toolHandlers: {},
    }));
    expect(events.find((e) => e.type === AgentEvent.USAGE)?.model).toBe('loop-model');
  });
});
