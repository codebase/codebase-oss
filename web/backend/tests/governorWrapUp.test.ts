/**
 * Soft wrap-up for long builds (GUI audit 2026-09-30: a first build ran the
 * full 15-minute deadline, rewrote files 3-4 times and was only rescued by
 * timeout salvage). The governor nudges once to finish, then ends the stream
 * through the normal completion path if the model keeps going.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { AgentEvent } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';
import { createGovernor } from '../agent/governor.js';
import { ConversationManager } from '../agent/conversationManager.js';
import { resolveWrapUpPolicy, WRAP_UP_DEFAULTS } from '../agent/wrapUpPolicy.js';

const MIN = 60_000;

function write(path: string, id = `w-${path}`) {
  return {
    id,
    function: { name: 'write_file', arguments: JSON.stringify({ path, content: 'x' }) },
  };
}

function turn(governor: any, calls: any[], text = '') {
  return governor.onTurnEnd({
    turn: 1,
    assistantContent: text,
    toolCalls: calls,
    toolResults: calls.map((c) => ({ tool_call_id: c.id, output: 'OK' })),
    finishReason: calls.length ? 'tool_calls' : 'stop',
  });
}

function makeGovernor(overrides: any = {}, session: any = { sessionId: 's', tasks: [] }) {
  const clock = { now: 0 };
  const governor = createGovernor({
    enabled: true,
    sessionId: 's',
    session,
    now: () => clock.now,
    wrapUp: { ...WRAP_UP_DEFAULTS.initial, ...overrides },
  });
  return { governor, clock };
}

const LONG = (s: string) =>
  `${s} — this explanation pads past the governor's text-only minimum so the nudge logic engages. `.repeat(2);

describe('resolveWrapUpPolicy', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('BUILD_WRAP_UP_')) delete process.env[key];
    }
    Object.assign(process.env, saved);
  });

  it('uses a 7 minute soft limit for first builds and 4 for follow-ups', () => {
    expect(resolveWrapUpPolicy({ isFollowUp: false })).toEqual({
      softMs: 7 * MIN, graceMs: 2 * MIN, fileBudget: 18, nudgeBudget: 4,
    });
    expect(resolveWrapUpPolicy({ isFollowUp: true })).toMatchObject({ softMs: 4 * MIN });
  });

  it('reads env overrides and ignores invalid values', () => {
    process.env.BUILD_WRAP_UP_SOFT_MS = '120000';
    process.env.BUILD_WRAP_UP_FOLLOW_UP_SOFT_MS = 'nope';
    process.env.BUILD_WRAP_UP_GRACE_MS = '30000';
    process.env.BUILD_WRAP_UP_FILE_BUDGET = '10';
    process.env.BUILD_WRAP_UP_NUDGE_BUDGET = '-2';
    expect(resolveWrapUpPolicy({ isFollowUp: false })).toEqual({
      softMs: 120_000, graceMs: 30_000, fileBudget: 10, nudgeBudget: 4,
    });
    expect(resolveWrapUpPolicy({ isFollowUp: true }).softMs).toBe(4 * MIN);
  });

  it('is disabled for game scaffolds (they own a tighter execution budget) and by env', () => {
    expect(resolveWrapUpPolicy({ scaffoldId: 'scaffold-game' })).toBeNull();
    process.env.BUILD_WRAP_UP_ENABLED = '0';
    expect(resolveWrapUpPolicy({ isFollowUp: false })).toBeNull();
  });
});

describe('governor wrap-up triggers', () => {
  it('nudges once the soft time limit passes', () => {
    const { governor, clock } = makeGovernor();
    expect(turn(governor, [write('a.js')])).toEqual({ action: 'passthrough' });
    clock.now = 7 * MIN + 1;
    const decision = turn(governor, [write('b.js')]);
    expect(decision).toMatchObject({ action: 'continue', reason: 'wrap-up' });
    expect(decision.nudge).toMatch(/stop adding/i);
    // Only one wrap-up nudge per build.
    clock.now = 8 * MIN;
    expect(turn(governor, [write('c.js')])).toEqual({ action: 'passthrough' });
    expect(governor.summary().wrapUp).toMatchObject({ trigger: 'time', finished: false });
  });

  it('nudges when the distinct file count reaches the budget', () => {
    const { governor } = makeGovernor({ fileBudget: 3 });
    expect(turn(governor, [write('a.js'), write('b.js')]).action).toBe('passthrough');
    expect(turn(governor, [write('a.js')]).action).toBe('passthrough');
    expect(turn(governor, [write('c.js')])).toMatchObject({ action: 'continue', reason: 'wrap-up' });
    expect(governor.summary().wrapUp.trigger).toBe('files');
  });

  it('nudges after the stall-nudge budget is spent', () => {
    const { governor } = makeGovernor({ nudgeBudget: 2 });
    turn(governor, [write('a.js')]);
    expect(turn(governor, [], LONG('Let me now build the chart'))).toMatchObject({ reason: 'text-only' });
    expect(turn(governor, [write('b.js')]).action).toBe('passthrough');
    expect(turn(governor, [], LONG('Next I will add streaks'))).toMatchObject({ reason: 'text-only' });
    expect(turn(governor, [write('c.js')])).toMatchObject({ action: 'continue', reason: 'wrap-up' });
    expect(governor.summary().wrapUp.trigger).toBe('nudges');
  });

  it('completes through the normal path when the model keeps going past the grace window', () => {
    const { governor, clock } = makeGovernor();
    turn(governor, [write('a.js')]);
    clock.now = 7 * MIN + 1;
    expect(turn(governor, [write('b.js')]).reason).toBe('wrap-up');
    clock.now = 8 * MIN;
    expect(turn(governor, [write('c.js')]).action).toBe('passthrough');
    clock.now = 9 * MIN + 2;
    expect(turn(governor, [write('d.js')])).toEqual({ action: 'complete', reason: 'wrap-up-limit' });
    expect(governor.summary().wrapUp).toMatchObject({ trigger: 'time', finished: true });
  });

  it('treats a text-only reply after the wrap-up nudge as the finish, not a stall', () => {
    const { governor, clock } = makeGovernor();
    turn(governor, [write('a.js')]);
    clock.now = 7 * MIN + 1;
    turn(governor, [write('b.js')]);
    expect(turn(governor, [], LONG('The habit tracker is complete'))).toEqual({
      action: 'complete', reason: 'wrap-up-finished',
    });
  });

  it('does not wrap up before the first file write', () => {
    const { governor, clock } = makeGovernor();
    clock.now = 10 * MIN;
    const read = { id: 'r', function: { name: 'read_file', arguments: '{"path":"index.html"}' } };
    expect(turn(governor, [read])).toEqual({ action: 'passthrough' });
  });

  it('is inert when no wrap-up policy is configured', () => {
    const clock = { now: 0 };
    const governor = createGovernor({
      enabled: true, sessionId: 's', session: { tasks: [] }, now: () => clock.now,
    });
    turn(governor, [write('a.js')]);
    clock.now = 60 * MIN;
    expect(turn(governor, [write('b.js')])).toEqual({ action: 'passthrough' });
    expect(governor.summary().wrapUp).toBeNull();
  });
});

describe('wrap-up through the real agent loop', () => {
  function simulatedModel(turns: any[], onCall?: () => void) {
    let call = 0;
    return {
      streamChat() {
        onCall?.();
        const t = turns[Math.min(call, turns.length - 1)];
        call++;
        return (async function* () {
          if (t.text) {
            yield { choices: [{ delta: { content: t.text }, finish_reason: 'stop' }] };
          } else {
            const tool_calls = t.tools.map((tool: any, i: number) => ({
              index: i,
              id: `c${call}_${i}`,
              function: { name: tool.name, arguments: JSON.stringify(tool.args) },
            }));
            yield { choices: [{ delta: { tool_calls }, finish_reason: 'tool_calls' }] };
          }
          yield { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } };
        })();
      },
    };
  }

  async function run(turns: any[], clockStepMs: number) {
    const clock = { now: 0 };
    const session: any = { sessionId: 'wrap-loop', tasks: [] };
    const governor = createGovernor({
      enabled: true,
      sessionId: session.sessionId,
      session,
      now: () => clock.now,
      wrapUp: WRAP_UP_DEFAULTS.initial,
    });
    const conversation = new ConversationManager({ contextWindow: 200_000 });
    conversation.setSystemPrompt('sys');
    conversation.addMessage({ role: 'user', content: 'build the app' });
    const events: any[] = [];
    for await (const ev of agentLoop({
      provider: simulatedModel(turns, () => { clock.now += clockStepMs; }),
      model: 'sim',
      conversation,
      tools: [],
      toolHandlers: { write_file: async () => 'OK: wrote file' },
      maxTurns: 40,
      session,
      governor,
    })) events.push(ev);
    return {
      done: events.find((e) => e.type === AgentEvent.DONE),
      nudges: events.filter((e) => e.type === AgentEvent.GOVERNOR_NUDGE),
      conversation,
    };
  }

  it('leaves a quick healthy build untouched', async () => {
    const { done, nudges } = await run([
      { tools: [{ name: 'write_file', args: { path: 'a.js', content: '1' } }] },
      { tools: [{ name: 'write_file', args: { path: 'b.js', content: '2' } }] },
      { text: 'Done.' },
    ], 20_000);
    expect(done).toMatchObject({ reason: 'complete' });
    expect(done.completionReason).toBeUndefined();
    expect(nudges).toHaveLength(0);
  });

  it('ends an endless builder with a clean complete after the grace window', async () => {
    const endless = Array.from({ length: 40 }, (_, i) => ({
      tools: [{ name: 'write_file', args: { path: `f${i % 5}.js`, content: String(i) } }],
    }));
    const { done, nudges, conversation } = await run(endless, MIN);
    expect(nudges.map((n) => n.reason)).toEqual(['wrap-up']);
    expect(done).toMatchObject({ reason: 'complete', completionReason: 'wrap-up-limit' });
    expect(done.turns).toBeLessThan(15);
    const nudgeMsg = conversation.getMessages().find((m: any) => m._governor?.reason === 'wrap-up');
    expect(nudgeMsg?.content).toMatch(/finish now/i);
  });

  it('marks a text-only finish after the nudge with a wrap-up completion reason', async () => {
    const turns = [
      ...Array.from({ length: 8 }, (_, i) => ({
        tools: [{ name: 'write_file', args: { path: `f${i}.js`, content: String(i) } }],
      })),
      { text: LONG('All set, the app is finished and runs') },
    ];
    const { done } = await run(turns, MIN);
    expect(done).toMatchObject({ reason: 'complete', completionReason: 'wrap-up-finished' });
  });
});
