import { describe, expect, it } from 'vitest';
import { AgentEvent } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';
import { createFauxProvider, streamFauxResponse } from '../agent/fauxProvider.js';

async function collect(stream: AsyncIterable<any>) {
  const chunks: any[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

function createConversation() {
  const messages: any[] = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'build' },
  ];
  return {
    getMessages: () => [...messages],
    addMessage: (message: any) => messages.push(message),
    estimateTotalTokens: () => 100,
    needsCompaction: () => false,
    recordUsage: () => {},
    getStats: () => ({ messageCount: messages.length }),
    contextWindow: 128_000,
  };
}

async function collectEvents(generator: AsyncGenerator<any>) {
  const events: any[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

describe('fauxProvider', () => {
  it('streams scripted text as OpenAI-compatible chunks', async () => {
    const chunks = await collect(streamFauxResponse({ text: ['hello ', 'world'] }));

    expect(chunks.map((chunk) => chunk.choices[0].delta.content).join('')).toBe('hello world');
    expect(chunks.at(-1).choices[0].finish_reason).toBe('stop');
  });

  it('streams scripted tool calls into agentLoop', async () => {
    const provider = createFauxProvider([
      {
        toolCalls: [
          { id: 'call_1', name: 'read_file', args: { path: 'src/App.tsx' } },
        ],
      },
      { text: 'done' },
    ]);

    const events = await collectEvents(agentLoop({
      provider,
      model: 'faux-model',
      conversation: createConversation(),
      tools: [],
      toolHandlers: {
        read_file: async () => 'file contents',
      },
      maxTurns: 3,
    }));

    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: AgentEvent.TOOL_RESULT, name: 'read_file', success: true }),
      expect.objectContaining({ type: AgentEvent.DONE, reason: 'complete' }),
    ]));
    expect(provider.calls).toHaveLength(2);
  });

  it('can script provider failures', async () => {
    await expect(collect(streamFauxResponse({ error: 'provider down' })))
      .rejects.toThrow('provider down');
  });
});
