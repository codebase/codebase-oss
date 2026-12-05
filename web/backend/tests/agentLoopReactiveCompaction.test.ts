/**
 * Reactive compaction is allowed once per context overflow, not once per
 * conversation: a long build can overflow again many turns later.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { AgentEvent } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';

function conversation(): any {
  const messages: any[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'build it' },
  ];
  return {
    messages,
    getMessages: vi.fn(() => [...messages]),
    addMessage: vi.fn((msg: any) => messages.push(msg)),
    estimateTotalTokens: vi.fn(() => 1000),
    needsCompaction: vi.fn(() => false),
    compact: vi.fn(async () => true),
    recordUsage: vi.fn(),
    getStats: vi.fn(() => ({ totalTokens: 1000, turns: 1, compactions: 0 })),
    contextWindow: 128000,
    _reactiveCompactAttempted: false,
  };
}

async function collect(gen: AsyncGenerator<any>) {
  const events: any[] = [];
  for await (const event of gen) events.push(event);
  return events;
}

describe('agentLoop reactive compaction', () => {
  it('allows reactive compaction again after a turn succeeds', async () => {
    const contextError = () => Object.assign(new Error('prompt is too long'), { statusCode: 400 });
    const script = [
      () => { throw contextError(); },
      () => [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_file', arguments: '{"path":"a"}' } }] }, finish_reason: 'tool_calls' }] }],
      () => { throw contextError(); },
      () => [{ choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] }],
    ];
    let call = 0;
    const provider = {
      streamChat: vi.fn(() => {
        const step = script[call++];
        return (async function* () {
          for (const chunk of step()) yield chunk;
        })();
      }),
    };
    const convo = conversation();
    convo.compact = vi.fn(async () => true);
    const events = await collect(agentLoop({
      provider, model: 'm', conversation: convo, tools: [], toolHandlers: { read_file: vi.fn(async () => 'ok') },
    }));
    expect(convo.compact).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({ type: AgentEvent.DONE, reason: 'complete' });
  });
});
