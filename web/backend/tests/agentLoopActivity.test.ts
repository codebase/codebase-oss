/**
 * The build's idle watchdog only sees events the loop yields. A long tool
 * batch yields nothing until it finishes, so the loop reports activity
 * through onActivity while tools run.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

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

afterEach(() => vi.useRealTimers());

describe('agentLoop activity reporting', () => {
  it('reports activity while a long tool batch runs', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const provider = {
      streamChat: vi.fn(() => {
        calls += 1;
        return (async function* () {
          if (calls === 1) {
            yield { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'slow_tool', arguments: '{"path":"a"}' } }] }, finish_reason: 'tool_calls' }] };
            return;
          }
          yield { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] };
        })();
      }),
    };
    const slowTool = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve('ok'), 95_000)));
    const onActivity = vi.fn();

    const run = (async () => {
      for await (const _ of agentLoop({
        provider, model: 'm', conversation: conversation(), tools: [],
        toolHandlers: { slow_tool: slowTool }, onActivity,
      })) { /* drain */ }
    })();
    await vi.advanceTimersByTimeAsync(95_000);
    await run;

    expect(slowTool).toHaveBeenCalledTimes(1);
    // Start, at least two heartbeats across 95s, and the end of the batch.
    expect(onActivity.mock.calls.length).toBeGreaterThanOrEqual(4);
  });
});
