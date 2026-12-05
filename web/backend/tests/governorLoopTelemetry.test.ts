/**
 * Loop telemetry on the Governor summary (model-loop speed, 2026-10-01).
 * The model loop is the user's wait on a first build. Production analysis
 * had to reconstruct time-to-first-write, turn count and writes-per-turn from
 * ToolHandlers and thinking-stream log lines; the summary now carries them.
 */
import { describe, expect, it, vi } from 'vitest';
import { AgentEvent } from '../agent/agentLoop.js';
import { createGovernor } from '../agent/governor.js';
import { agentLoop } from './helpers/advertisedAgentLoop';

function call(name: string, args: Record<string, unknown>, id: string) {
  return { id, function: { name, arguments: JSON.stringify(args) } };
}
const write = (path: string, id = `w-${path}`) => call('write_file', { path, content: 'x' }, id);
const edit = (path: string, id = `e-${path}`) => call('edit_file', { path, old_text: 'a', new_text: 'b' }, id);
const read = (path: string, id = `r-${path}`) => call('read_file', { path }, id);

function turn(governor: any, n: number, calls: any[], thinkingChars = 0, text = '') {
  return governor.onTurnEnd({
    turn: n,
    assistantContent: text,
    toolCalls: calls,
    toolResults: calls.map((c) => ({ tool_call_id: c.id, output: 'OK' })),
    finishReason: calls.length ? 'tool_calls' : 'stop',
    thinkingChars,
  });
}

describe('governor loop telemetry', () => {
  it('reports time to first write, turns, batching and thinking before the first write', () => {
    const clock = { now: 0 };
    const governor = createGovernor({ enabled: true, sessionId: 's', session: { sessionId: 's', tasks: [] }, now: () => clock.now });

    clock.now = 6_000;
    turn(governor, 0, [read('index.html'), read('src/main.js')], 150);
    clock.now = 12_000;
    turn(governor, 1, [read('src/pages/home.js')], 120);
    clock.now = 105_000;
    turn(governor, 2, [write('src/dates.js'), write('src/svg.js')], 43_000);
    clock.now = 115_000;
    turn(governor, 3, [edit('src/svg.js')], 3_000);
    clock.now = 140_000;
    turn(governor, 4, [write('src/pages/home.js')], 1_500);

    expect(governor.summary().loop).toEqual({
      turns: 5,
      toolCalls: 7,
      writeCalls: 4,
      writeTurns: 3,
      writesPerWriteTurn: 1.33,
      filesWritten: 3,
      timeToFirstWriteMs: 105_000,
      firstWriteTurn: 2,
      thinkingChars: 47_770,
      thinkingCharsBeforeFirstWrite: 43_270,
      toolCallsByName: { read_file: 3, write_file: 3, edit_file: 1 },
      steeringInjections: 0,
      previewSteeringInjections: 0,
    });
  });

  it('counts steering injections, and the live-preview errors among them', () => {
    const governor = createGovernor({ enabled: true, sessionId: 's', session: { sessionId: 's', tasks: [] }, now: () => 0 });
    governor.onSteering({ turn: 1, sources: ['user', 'preview-runtime'] });
    governor.onSteering({ turn: 3, sources: ['preview-runtime'] });
    expect(governor.summary().loop).toMatchObject({ steeringInjections: 3, previewSteeringInjections: 2 });
  });

  it('reports a build that never wrote', () => {
    const governor = createGovernor({ enabled: true, sessionId: 's', session: { sessionId: 's', tasks: [] }, now: () => 0 });
    turn(governor, 0, [read('a')], 10);
    expect(governor.summary().loop).toMatchObject({
      turns: 1, toolCalls: 1, writeCalls: 0, writeTurns: 0, writesPerWriteTurn: null,
      filesWritten: 0, timeToFirstWriteMs: null, firstWriteTurn: null, thinkingChars: 10, thinkingCharsBeforeFirstWrite: 10,
    });
  });

  it('counts even when the governor is disabled, and tolerates a missing thinking count', () => {
    const governor = createGovernor({ enabled: false, sessionId: 's', now: () => 0 });
    governor.onTurnEnd({ turn: 0, assistantContent: '', toolCalls: [write('a.js')], toolResults: [], finishReason: 'tool_calls' });
    expect(governor.summary().loop).toMatchObject({ turns: 1, writeCalls: 1, thinkingChars: 0, timeToFirstWriteMs: 0 });
  });

  it('exposes whether the first write has happened on the snapshot', () => {
    const governor = createGovernor({ enabled: true, sessionId: 's', session: { sessionId: 's', tasks: [] }, now: () => 0 });
    expect(governor.snapshot().firstWriteSeen).toBe(false);
    turn(governor, 0, [write('a.js')]);
    expect(governor.snapshot().firstWriteSeen).toBe(true);
  });
});

describe('agentLoop counts the steering it injects on the governor summary', () => {
  it('reports one preview injection for one drained preview-runtime message', async () => {
    const provider = {
      streamChat: vi.fn(() => (async function* () {
        yield { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
      })()),
    };
    const conversation: any = {
      getMessages: () => [{ role: 'user', content: 'x' }],
      addMessage: vi.fn(),
      estimateTotalTokens: () => 10,
      needsCompaction: () => false,
      recordUsage: vi.fn(),
      getStats: () => ({}),
    };
    const governor = createGovernor({ enabled: false, sessionId: 's', now: () => 0 });
    const getSteeringMessages = vi.fn(({ turn }: { turn: number }) => (turn === 0
      ? [
          { role: 'user', content: '[Preview runtime feedback]\n- [runtime] ReferenceError: x' },
          { role: 'user', content: '[User steering — apply on the next turn]\n\nmake it blue' },
        ]
      : []));
    const events: any[] = [];
    for await (const e of agentLoop({ provider, model: 'm', conversation, tools: [], toolHandlers: {}, governor, getSteeringMessages })) events.push(e);
    expect(events.some((e) => e.type === AgentEvent.STEERING_MESSAGES)).toBe(true);
    expect(governor.summary().loop).toMatchObject({ steeringInjections: 2, previewSteeringInjections: 1 });
  });
});

describe('agentLoop hands the turn\'s streamed thinking to the governor', () => {
  it('passes the reasoning length as thinkingChars', async () => {
    const provider = {
      streamChat: vi.fn(() => (async function* () {
        yield { choices: [{ delta: { reasoning_content: 'let me think about the layout' } }] };
        yield { choices: [{ delta: { reasoning: ' and the data model' } }] };
        yield { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
      })()),
    };
    const conversation: any = {
      getMessages: () => [{ role: 'user', content: 'x' }],
      addMessage: vi.fn(),
      estimateTotalTokens: () => 10,
      needsCompaction: () => false,
      recordUsage: vi.fn(),
      getStats: () => ({}),
    };
    const governor = {
      enabled: true,
      onTurnEnd: vi.fn(() => ({ action: 'passthrough' })),
      summary: () => ({}),
      snapshot: () => ({}),
    };
    const events: any[] = [];
    for await (const e of agentLoop({ provider, model: 'm', conversation, tools: [], toolHandlers: {}, governor })) events.push(e);
    expect(events.some((e) => e.type === AgentEvent.DONE)).toBe(true);
    expect(governor.onTurnEnd).toHaveBeenCalledWith(expect.objectContaining({
      turn: 0,
      thinkingChars: 'let me think about the layout and the data model'.length,
    }));
  });
});
