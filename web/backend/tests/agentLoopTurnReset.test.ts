import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { AgentEvent } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';
import { TURN_RESET_CHUNK } from '../agent/providerFallback.js';

function conversation(): any {
  const messages: any[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'read the file' },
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

describe('agentLoop turn reset', () => {
  it('drops the failed attempt so no tool call is stitched from two streams', async () => {
    let call = 0;
    const provider = {
      streamChat: vi.fn(() => {
        call += 1;
        return (async function* () {
          if (call === 1) {
            yield { choices: [{ delta: { content: 'Reading the old ' } }] };
            yield { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_old', function: { name: 'read_file', arguments: '{"path": "ol' } }] } }] };
            yield TURN_RESET_CHUNK;
            yield { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_new', function: { name: 'read_file', arguments: '{"path": "new.js"}' } }] }, finish_reason: 'tool_calls' }] };
            return;
          }
          yield { choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] };
        })();
      }),
    };
    const readFile = vi.fn().mockResolvedValue('contents');
    const convo = conversation();
    const events: any[] = [];
    for await (const event of agentLoop({
      provider,
      model: 'm',
      conversation: convo,
      tools: [],
      toolHandlers: { read_file: readFile },
    })) {
      events.push(event);
    }

    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFile.mock.calls[0][0]).toMatchObject({ path: 'new.js' });
    const assistant = convo.messages.find((m: any) => m.role === 'assistant' && m.tool_calls);
    expect(assistant.tool_calls).toHaveLength(1);
    expect(assistant.tool_calls[0].id).toBe('call_new');
    expect(assistant.content || '').not.toContain('Reading the old');
    expect(events.find((e) => e.type === AgentEvent.DONE)?.reason).toBe('complete');
  });
});
