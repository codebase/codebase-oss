/**
 * Agent Loop — Unit Tests
 *
 * Tests the core agentic loop control flow: tool dispatching, max turns,
 * error recovery, abort handling, and context compaction.
 *
 * Heavy mocking of providers, tool handlers, and conversation manager.
 * Focuses on control flow, not integration.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

import { agentLoop } from './helpers/advertisedAgentLoop';
import {
  AgentEvent,
  hasPathologicalStreamTail,
  sanitizeToolArgumentArtifacts,
  shouldBoundNoToolStream,
} from '../agent/agentLoop.js';

// ─── Helpers ─────────────────────────────────────────────────────────

function createMockProvider(chunks: any[][]) {
  let callCount = 0;
  return {
    streamChat: vi.fn(function () {
      const currentChunks = chunks[callCount] ?? chunks[chunks.length - 1] ?? [];
      callCount++;
      return (async function* () {
        for (const chunk of currentChunks) {
          yield chunk;
        }
      })();
    }),
  };
}

function createMockConversation(opts: {
  needsCompaction?: boolean;
  maxTurns?: number;
} = {}): any {
  const messages: any[] = [
    { role: 'system', content: 'You are a helpful assistant.' },
    { role: 'user', content: 'Build a todo app' },
  ];

  return {
    getMessages: vi.fn(() => [...messages]),
    addMessage: vi.fn((msg: any) => messages.push(msg)),
    estimateTotalTokens: vi.fn(() => 1000),
    needsCompaction: vi.fn(() => opts.needsCompaction || false),
    compact: vi.fn(async () => true),
    recordUsage: vi.fn(),
    getStats: vi.fn(() => ({
      totalTokens: 1000,
      turns: 1,
      compactions: 0,
    })),
    contextWindow: 128000,
    _reactiveCompactAttempted: false,
  };
}

/** Build a simple text-only response chunk */
function textChunk(content: string, finishReason = 'stop') {
  return {
    choices: [{
      delta: { content },
      finish_reason: finishReason,
    }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  };
}

/** Build a tool call response chunk */
function toolCallChunk(name: string, args: string, id: string, finishReason = 'tool_calls') {
  return {
    choices: [{
      delta: {
        tool_calls: [{
          index: 0,
          id,
          function: { name, arguments: args },
        }],
      },
      finish_reason: finishReason,
    }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  };
}

function multiToolCallChunk(calls: Array<{ name: string; args: string; id: string }>) {
  return {
    choices: [{
      delta: {
        tool_calls: calls.map((call, index) => ({
          index,
          id: call.id,
          function: { name: call.name, arguments: call.args },
        })),
      },
      finish_reason: 'tool_calls',
    }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  };
}

async function collectEvents(generator: AsyncGenerator<any>) {
  const events: any[] = [];
  for await (const event of generator) {
    events.push(event);
  }
  return events;
}

// ─── Tests ───────────────────────────────────────────────────────────

describe('sanitizeToolArgumentArtifacts', () => {
  it('removes the Qwen streaming parser suffix from nested string arguments', () => {
    expect(sanitizeToolArgumentArtifacts({
      path: 'src/app.js\n</parameter>',
      content: 'export const ok = true;\n</parameter>',
      edits: [{ old_text: 'before', new_text: 'after</parameter>' }],
    })).toEqual({
      path: 'src/app.js',
      content: 'export const ok = true;',
      edits: [{ old_text: 'before', new_text: 'after' }],
    });
  });

  it('leaves embedded HTML and non-string values alone', () => {
    const value = {
      content: '<parameter>valid</parameter>\nconst done = true;',
      count: 3,
      enabled: true,
      empty: null,
    };
    expect(sanitizeToolArgumentArtifacts(value)).toEqual(value);
  });
});

describe('agentLoop', () => {
  describe('no-tool stream deadline policy', () => {
    it('bounds auto-tool game streams but leaves ordinary auto-tool turns alone', () => {
      expect(shouldBoundNoToolStream('auto', 'scaffold-game')).toBe(true);
      expect(shouldBoundNoToolStream('auto', 'scaffold-react')).toBe(false);
      expect(shouldBoundNoToolStream('required', 'scaffold-react')).toBe(true);
    });

    it('cuts a game reasoning stream after the deadline before it reaches a text-only finish', async () => {
      let now = 1_000;
      const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
      const provider = {
        streamChat: vi.fn(() => (async function* () {
          yield { choices: [{ delta: { reasoning_content: 'planning' } }] };
          now = 92_000;
          yield { choices: [{ delta: { reasoning_content: 'still planning' } }] };
          yield textChunk('I would build the game now.');
        })()),
      };
      try {
        const events = await collectEvents(agentLoop({
          provider,
          model: 'test-model',
          conversation: createMockConversation(),
          tools: [],
          toolHandlers: {},
          session: { sessionId: 'game-deadline', scaffoldId: 'scaffold-game', tasks: [] },
        }));

        expect(events).toEqual(expect.arrayContaining([
          expect.objectContaining({
            type: AgentEvent.WARNING,
            kind: 'no_tool_call_deadline',
          }),
        ]));
        expect(events.some((event) => event.type === AgentEvent.TEXT_DELTA)).toBe(false);
      } finally {
        nowSpy.mockRestore();
      }
    });
  });

  describe('stream repetition guard', () => {
    it('detects a malformed provider fragment repeated indefinitely', () => {
      expect(hasPathologicalStreamTail('<parameter=taskId>\n'.repeat(20))).toBe(true);
    });

    it('does not reject ordinary repeated source text', () => {
      expect(hasPathologicalStreamTail('const item = render(row);\n'.repeat(10))).toBe(false);
    });
  });

  describe('text response (no tool calls)', () => {
    it('should emit TEXT_DELTA and DONE events for simple text response', async () => {
      const provider = createMockProvider([[textChunk('Hello world!')]]);
      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
      }));

      const textDeltas = events.filter(e => e.type === AgentEvent.TEXT_DELTA);
      const done = events.find(e => e.type === AgentEvent.DONE);

      expect(textDeltas.length).toBeGreaterThan(0);
      expect(done).toBeDefined();
      expect(done.reason).toBe('complete');
      expect(done.finalMessage).toContain('Hello world');
    });

    it('should emit TURN_START at the beginning', async () => {
      const provider = createMockProvider([[textChunk('Test')]]);
      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
      }));

      const turnStart = events.find(e => e.type === AgentEvent.TURN_START);
      expect(turnStart).toBeDefined();
      expect(turnStart.turn).toBe(0);
    });
  });

  describe('tool call execution', () => {
    it('should execute tool calls and continue loop', async () => {
      const provider = createMockProvider([
        // Turn 1: tool call
        [toolCallChunk('read_file', '{"path": "test.js"}', 'call_1')],
        // Turn 2: text response (loop ends)
        [textChunk('File contents: ...')],
      ]);

      const conversation = createMockConversation();
      const toolHandlers = {
        read_file: vi.fn().mockResolvedValue('console.log("hello")'),
      };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
      }));

      const toolResults = events.filter(e => e.type === AgentEvent.TOOL_RESULT);
      expect(toolResults.length).toBe(1);
      expect(toolResults[0].name).toBe('read_file');
      expect(toolResults[0].success).toBe(true);

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done.reason).toBe('complete');
      expect(done.turns).toBe(2);
    });

    it('should handle unknown tool gracefully', async () => {
      const provider = createMockProvider([
        [toolCallChunk('unknown_tool', '{}', 'call_1')],
        [textChunk('Ok, that tool was not available.')],
      ]);

      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
      }));

      const toolResult = events.find(e => e.type === AgentEvent.TOOL_RESULT);
      expect(toolResult.success).toBe(false);
    });

    it('should handle malformed JSON in tool arguments', async () => {
      const provider = createMockProvider([
        [toolCallChunk('read_file', '{invalid json', 'call_1')],
        [textChunk('Let me try again...')],
      ]);

      const conversation = createMockConversation();
      const toolHandlers = {
        read_file: vi.fn(),
      };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
      }));

      const toolResult = events.find(e => e.type === AgentEvent.TOOL_RESULT);
      expect(toolResult.success).toBe(false);
      // Handler should NOT have been called since JSON was invalid
      expect(toolHandlers.read_file).not.toHaveBeenCalled();
    });

    it('executes identical calls once while returning a result for every tool-call ID', async () => {
      const provider = createMockProvider([
        [multiToolCallChunk([
          { name: 'write_file', args: '{"content":"ok","path":"src/app.js"}', id: 'call_1' },
          { name: 'write_file', args: '{"path":"src/app.js","content":"ok"}', id: 'call_2' },
        ])],
        [textChunk('Done')],
      ]);
      const conversation = createMockConversation();
      const writeFile = vi.fn().mockResolvedValue('Wrote src/app.js');

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: { write_file: writeFile },
      }));

      expect(writeFile).toHaveBeenCalledTimes(1);
      const toolResults = events.filter(e => e.type === AgentEvent.TOOL_RESULT);
      expect(toolResults).toHaveLength(2);
      expect(toolResults[0]).toMatchObject({ callId: 'call_1', success: true });
      expect(toolResults[1]).toMatchObject({ callId: 'call_2', success: true });
      expect(toolResults[1].output).toContain('Duplicate write_file call skipped');
      expect(conversation.addMessage).toHaveBeenCalledWith(expect.objectContaining({
        role: 'tool',
        tool_call_id: 'call_1',
      }));
      expect(conversation.addMessage).toHaveBeenCalledWith(expect.objectContaining({
        role: 'tool',
        tool_call_id: 'call_2',
      }));
    });

    it('invokes afterToolCall with normalized tool results', async () => {
      const provider = createMockProvider([
        [toolCallChunk('read_file', '{"path": "test.js"}', 'call_1')],
        [textChunk('Done')],
      ]);
      const conversation = createMockConversation();
      const afterToolCall = vi.fn();

      await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {
          read_file: vi.fn().mockResolvedValue('file contents'),
        },
        afterToolCall,
      }));

      expect(afterToolCall).toHaveBeenCalledWith(expect.objectContaining({
        name: 'read_file',
        args: { path: 'test.js' },
        result: expect.objectContaining({
          tool_call_id: 'call_1',
          output: 'file contents',
        }),
        elapsedMs: expect.any(Number),
      }));
    });

    it('allows afterToolCall to override a tool result before it reaches conversation history', async () => {
      const provider = createMockProvider([
        [toolCallChunk('read_file', '{"path": "secret.txt"}', 'call_1')],
        [textChunk('Done')],
      ]);
      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {
          read_file: vi.fn().mockResolvedValue('raw secret'),
        },
        afterToolCall: vi.fn().mockResolvedValue({ output: '[redacted]' }),
      }));

      const toolResult = events.find(e => e.type === AgentEvent.TOOL_RESULT);
      expect(toolResult.output).toBe('[redacted]');
      expect(conversation.addMessage).toHaveBeenCalledWith(expect.objectContaining({
        role: 'tool',
        content: '[redacted]',
      }));
    });
  });

  describe('max turns limit', () => {
    it('should stop after maxTurns', async () => {
      // Every turn returns a tool call, never a text response. Commands must
      // VARY per turn — identical shell targets trip the repetition guard
      // (SHELL_REPETITION_LIMIT) before the turn budget, which has its own
      // scenario in guardInteractions.test.ts.
      const provider = createMockProvider([
        [toolCallChunk('shell', '{"command":"echo one"}', 'call_1')],
        [toolCallChunk('shell', '{"command":"echo two"}', 'call_2')],
        [toolCallChunk('shell', '{"command":"echo three"}', 'call_3')],
      ]);

      const conversation = createMockConversation();
      const toolHandlers = {
        shell: vi.fn().mockResolvedValue('hi'),
      };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
        maxTurns: 3,
      }));

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done).toBeDefined();
      expect(done.reason).toBe('max_turns');
    });

    it('emits a single WARNING when crossing 80% of the turn budget', async () => {
      // Vary the command per turn so the tool-repetition guard does not
      // trip before we hit the 80% turn-budget threshold.
      const provider = createMockProvider(
        Array.from({ length: 12 }, (_, i) => [
          toolCallChunk('shell', `{"command":"echo turn ${i}"}`, `call_${i}`),
        ]),
      );
      const conversation = createMockConversation();
      const toolHandlers = { shell: vi.fn().mockResolvedValue('hi') };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
        maxTurns: 10, // 80% threshold = turn 8
      }));

      const budgetWarnings = events.filter(
        e => e.type === AgentEvent.WARNING && e.kind === 'turn_budget',
      );
      expect(budgetWarnings).toHaveLength(1);
      expect(budgetWarnings[0].turn).toBe(8);
      expect(budgetWarnings[0].remaining).toBe(2);
      expect(budgetWarnings[0].maxTurns).toBe(10);
    });

    it('stops as governor_stuck-repetition when the same tool target hits the limit', async () => {
      // Same shell command on every turn — exactly the stuck-loop pattern.
      // No governor is supplied: the loop's default guards-only governor
      // must still own this.
      const provider = createMockProvider([
        [toolCallChunk('shell', '{"command":"npm run build"}', 'call_1')],
      ]);
      const conversation = createMockConversation();
      const toolHandlers = { shell: vi.fn().mockResolvedValue('built') };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
        maxTurns: 30,
      }));

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done).toBeDefined();
      expect(done.reason).toBe('governor_stuck-repetition');
      // `npm run build` is a verification command, so it gets the generous limit.
      expect(toolHandlers.shell).toHaveBeenCalledTimes(15);

      const stop = events.find(e => e.type === AgentEvent.GOVERNOR_STOP);
      expect(stop).toMatchObject({
        reason: 'stuck-repetition',
        detail: { signature: 'shell:npm run build', count: 15, limit: 15 },
      });
    });

    it('reports a watchdog-severed thinking stream as stuck_thinking, not complete (audit A4)', async () => {
      // A pathological repeated tail trips the in-stream watchdog. The old
      // exit labeled this 'complete' — the one reason billing trusts — and
      // committed a null-content assistant message that 400s Anthropic-family
      // providers when replayed.
      const brokenFragment = '<<broken-fragment>>';
      const provider = createMockProvider([
        Array.from({ length: 30 }, () => textChunk(brokenFragment, null)),
      ]);
      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
        maxTurns: 3,
      }));

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done.reason).toBe('stuck_thinking');
      // No contentless assistant message may enter the history.
      const committed = conversation.addMessage.mock.calls
        .map((c: any[]) => c[0])
        .filter((m: any) => m.role === 'assistant');
      for (const m of committed) {
        expect(m.content !== null || Array.isArray(m.tool_calls)).toBe(true);
      }
    });

    it('does not count intra-turn duplicates the executor dedupes (audit A2)', async () => {
      // Some open models emit the same tool call several times in one
      // assistant message; executeToolCalls dedupes them harmlessly. The
      // repetition guard used to count each copy and kill the build on turn
      // one for the exact pathology the dedup exists to tolerate.
      const sixDuplicates = multiToolCallChunk(
        Array.from({ length: 6 }, (_, i) => ({
          name: 'write_file',
          args: '{"path":"src/app.js","content":"const x = 1;"}',
          id: `call_${i}`,
        })),
      );
      const provider = createMockProvider([
        [sixDuplicates],
        [textChunk('All done building the app.' + ' Detail.'.repeat(20))],
      ]);
      const conversation = createMockConversation();
      const toolHandlers = { write_file: vi.fn().mockResolvedValue('Wrote src/app.js') };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
        maxTurns: 5,
      }));

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done.reason).toBe('complete');
      expect(events.some(e => e.type === AgentEvent.WARNING && e.kind === 'tool_repetition')).toBe(false);
    });

    it('does not abort when read-only tool repeats (read_file is exempt)', async () => {
      const provider = createMockProvider(
        Array.from({ length: 8 }, (_, i) => [
          // Same read_file call every turn — should NOT trip the guard.
          // Final turn finishes with text so the loop exits cleanly.
          i === 7
            ? textChunk('done')
            : toolCallChunk('read_file', '{"path":"package.json"}', `call_${i}`),
        ]),
      );
      const conversation = createMockConversation();
      const toolHandlers = { read_file: vi.fn().mockResolvedValue('{}') };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
        maxTurns: 10,
      }));

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done.reason).not.toBe('governor_stuck-repetition');
    });

    it('does not emit a WARNING when the turn budget is never crossed', async () => {
      // Single text response → loop exits on turn 0.
      const provider = createMockProvider([[textChunk('done')]]);
      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
        maxTurns: 10,
      }));

      const warnings = events.filter(e => e.type === AgentEvent.WARNING);
      expect(warnings).toHaveLength(0);
    });
  });

  describe('abort handling', () => {
    it('should stop on aborted signal', async () => {
      const controller = new AbortController();
      controller.abort(); // Pre-abort

      const provider = createMockProvider([[textChunk('This should not appear')]]);
      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
        signal: controller.signal,
      }));

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done).toBeDefined();
      expect(done.reason).toBe('aborted');
    });
  });

  describe('thinking extraction', () => {
    it('should emit THINKING_DELTA for thinking content', async () => {
      const provider = createMockProvider([
        [textChunk('<thinking>Let me reason about this</thinking>The answer is 42')],
      ]);

      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
      }));

      const thinkingDeltas = events.filter(e => e.type === AgentEvent.THINKING_DELTA);
      expect(thinkingDeltas.length).toBeGreaterThan(0);

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done.thinking).toContain('Let me reason about this');
    });
  });

  describe('usage tracking', () => {
    it('should emit USAGE event with token counts', async () => {
      const provider = createMockProvider([[textChunk('Test')]]);
      const conversation = createMockConversation();

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
      }));

      const usage = events.find(e => e.type === AgentEvent.USAGE);
      expect(usage).toBeDefined();
      expect(usage.usage.prompt_tokens).toBe(100);
      expect(usage.usage.completion_tokens).toBe(50);
      expect(conversation.recordUsage).toHaveBeenCalled();
    });
  });

  describe('context compaction', () => {
    it('should compact when conversation needs it', async () => {
      const provider = createMockProvider([[textChunk('Compacted response')]]);
      const conversation = createMockConversation({ needsCompaction: true });

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers: {},
      }));

      expect(conversation.compact).toHaveBeenCalled();
      const compacted = events.find(e => e.type === AgentEvent.COMPACTED);
      expect(compacted).toBeDefined();
    });
  });

  describe('consecutive error tracking', () => {
    it('stops as a tool-error spiral after five turns where every call failed', async () => {
      // 6 turns of all-failing tool calls (the guard trips at 5). Commands
      // must vary per turn — identical shell targets trip the repetition
      // guard first, which is not the behavior under test here.
      const failingChunks = Array.from({ length: 6 }, (_, i) =>
        [toolCallChunk('shell', `{"command":"fail-${i}"}`, `call_${i}`)],
      );

      const provider = createMockProvider(failingChunks);
      const conversation = createMockConversation();
      const toolHandlers = {
        shell: vi.fn().mockResolvedValue('Error: something went wrong'),
      };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
        maxTurns: 10,
      }));

      const done = events.find(e => e.type === AgentEvent.DONE);
      expect(done).toBeDefined();
      expect(done.reason).toBe('governor_tool-error-spiral');
      expect(toolHandlers.shell).toHaveBeenCalledTimes(5);
      const stop = events.find(e => e.type === AgentEvent.GOVERNOR_STOP);
      expect(stop).toMatchObject({ reason: 'tool-error-spiral', detail: { kind: 'every-call', count: 5 } });
    });
  });

  describe('steering messages', () => {
    it('injects queued steering messages before the next model call', async () => {
      const provider = createMockProvider([
        [toolCallChunk('read_file', '{"path": "src/App.jsx"}', 'call_1')],
        [textChunk('Fixed after seeing preview feedback.')],
      ]);
      const conversation = createMockConversation();
      const toolHandlers = {
        read_file: vi.fn().mockResolvedValue('export default function App() {}'),
      };
      const getSteeringMessages = vi.fn(({ turn }) => (
        turn === 1
          ? [{ role: 'user', content: '[Preview runtime feedback]\nReferenceError: Widget is not defined' }]
          : []
      ));

      const events = await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
        getSteeringMessages,
      }));

      expect(getSteeringMessages).toHaveBeenCalledWith(expect.objectContaining({ turn: 1 }));
      expect(provider.streamChat).toHaveBeenCalledTimes(2);
      expect(provider.streamChat.mock.calls[1][0].messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: expect.stringContaining('Preview runtime feedback'),
          }),
        ]),
      );
      expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: AgentEvent.STEERING_MESSAGES, count: 1 }),
      ]));
    });
  });

  describe('AgentEvent enum', () => {
    it('should export all expected event types', () => {
      expect(AgentEvent.TURN_START).toBe('turn_start');
      expect(AgentEvent.TEXT_DELTA).toBe('text_delta');
      expect(AgentEvent.THINKING_DELTA).toBe('thinking_delta');
      expect(AgentEvent.ASSISTANT_MESSAGE).toBe('assistant_message');
      expect(AgentEvent.TOOL_CALLS_START).toBe('tool_calls_start');
      expect(AgentEvent.TOOL_EXECUTING).toBe('tool_executing');
      expect(AgentEvent.TOOL_RESULT).toBe('tool_result');
      expect(AgentEvent.TOOL_CALLS_DONE).toBe('tool_calls_done');
      expect(AgentEvent.USAGE).toBe('usage');
      expect(AgentEvent.COMPACTED).toBe('compacted');
      expect(AgentEvent.STEERING_MESSAGES).toBe('steering_messages');
      expect(AgentEvent.DONE).toBe('done');
      expect(AgentEvent.ERROR).toBe('error');
    });
  });

  describe('toolChoice plumbing (open-model design)', () => {
    it('defaults to "auto" when caller omits toolChoice', async () => {
      const provider = createMockProvider([[textChunk('Hi')]]);
      const conversation = createMockConversation();
      await collectEvents(agentLoop({
        provider,
        model: 'm',
        conversation,
        tools: [],
        toolHandlers: {},
      }));
      expect(provider.streamChat).toHaveBeenCalledTimes(1);
      expect(provider.streamChat.mock.calls[0][0].toolChoice).toBe('auto');
    });

    it('honors toolChoice "required" only while session tasks are pending', async () => {
      // Current contract: 'required' is a per-turn decision gated on pending
      // panel tasks (forcing tool calls with nothing left to do made models
      // emit junk calls). With a pending task, both turns force; the loop
      // still ends when the model answers with text.
      const provider = createMockProvider([
        [toolCallChunk('shell', '{"command":"echo ok"}', 'call_1')],
        [textChunk('Done')],
      ]);
      const conversation = createMockConversation();
      const toolHandlers = { shell: vi.fn(async () => ({ stdout: 'ok' })) };

      await collectEvents(agentLoop({
        provider,
        model: 'm',
        conversation,
        tools: [{ type: 'function', function: { name: 'shell', parameters: {} } }],
        toolHandlers,
        toolChoice: 'required',
        session: { sessionId: 's', tasks: [{ status: 'pending' }] },
      }));

      expect(provider.streamChat).toHaveBeenCalledTimes(2);
      expect(provider.streamChat.mock.calls[0][0].toolChoice).toBe('required');
      expect(provider.streamChat.mock.calls[1][0].toolChoice).toBe('required');
    });

    it('downgrades toolChoice "required" to auto when no tasks are pending', async () => {
      const provider = createMockProvider([[textChunk('Hello!')]]);
      const conversation = createMockConversation();

      await collectEvents(agentLoop({
        provider,
        model: 'm',
        conversation,
        tools: [{ type: 'function', function: { name: 'shell', parameters: {} } }],
        toolHandlers: {},
        toolChoice: 'required',
        session: { sessionId: 's', tasks: [] },
      }));

      expect(provider.streamChat.mock.calls[0][0].toolChoice).toBe('auto');
    });

    it('requires the bounded repair write until it succeeds, then returns to auto', async () => {
      const provider = createMockProvider([
        [toolCallChunk('read_file', '{"path":"app/page.tsx"}', 'call_0')],
        [toolCallChunk('write_file', '{"path":"app/page.tsx","content":"export default function Page() {}"}', 'call_1')],
        [textChunk('Done')],
      ]);
      const conversation = createMockConversation();
      const toolHandlers = {
        read_file: vi.fn(async () => 'starter'),
        write_file: vi.fn(async () => 'Wrote app/page.tsx'),
      };

      await collectEvents(agentLoop({
        provider,
        model: 'm',
        conversation,
        tools: [{ type: 'function', function: { name: 'write_file', parameters: {} } }],
        toolHandlers,
        requiredToolUntilSuccess: 'write_file',
        session: { sessionId: 's', tasks: [] },
        beforeToolCall: ({ name }) => name === 'read_file'
          ? { allow: false, message: 'Error: REFUSED: write the root now' }
          : null,
      }));

      expect(provider.streamChat.mock.calls[0][0].toolChoice).toBe('required');
      expect(provider.streamChat.mock.calls[1][0].toolChoice).toBe('required');
      expect(provider.streamChat.mock.calls[2][0].toolChoice).toBe('auto');
      expect(toolHandlers.read_file).not.toHaveBeenCalled();
      expect(toolHandlers.write_file).toHaveBeenCalledOnce();
    });

    it('does not complete a required-tool loop after a blank text-only turn', async () => {
      const provider = createMockProvider([
        [textChunk('')],
        [toolCallChunk('write_file', '{"path":"app/page.tsx","content":"export default function Page() {}"}', 'call_1')],
        [textChunk('Done')],
      ]);
      const conversation = createMockConversation();
      const toolHandlers = {
        write_file: vi.fn(async () => 'Wrote app/page.tsx'),
      };

      const events = await collectEvents(agentLoop({
        provider,
        model: 'm',
        conversation,
        tools: [{ type: 'function', function: { name: 'write_file', parameters: {} } }],
        toolHandlers,
        requiredToolUntilSuccess: 'write_file',
        session: { sessionId: 's', tasks: [] },
      }));

      expect(provider.streamChat).toHaveBeenCalledTimes(3);
      expect(events).toContainEqual(expect.objectContaining({
        type: AgentEvent.GOVERNOR_NUDGE,
        reason: 'required-tool-missing',
      }));
      expect(toolHandlers.write_file).toHaveBeenCalledOnce();
      expect(events.at(-1)).toMatchObject({ type: AgentEvent.DONE, reason: 'complete' });
    });
  });
});

  describe('tool-result secret sanitization (audit B5)', () => {
    it('redacts high-confidence secrets from tool output before it enters context', async () => {
      const leaked = 'DB_URL=ok\nSTRIPE_SECRET_KEY=sk_live_' + '4eC39HqLyjWDarjtT1zdp7dc'.repeat(2);
      const provider = createMockProvider([
        [toolCallChunk('shell', '{"command":"cat .env"}', 'call_1')],
        [textChunk('Done reading the environment configuration for the app.')],
      ]);
      const conversation = createMockConversation();
      const toolHandlers = { shell: vi.fn().mockResolvedValue(leaked) };

      await collectEvents(agentLoop({
        provider,
        model: 'test-model',
        conversation,
        tools: [],
        toolHandlers,
        maxTurns: 4,
      }));

      const toolMessages = conversation.addMessage.mock.calls
        .map((c: any[]) => c[0])
        .filter((m: any) => m.role === 'tool');
      expect(toolMessages).toHaveLength(1);
      expect(toolMessages[0].content).not.toContain('sk_live_');
      expect(toolMessages[0].content).toContain('DB_URL=ok');
    });
  });
