/**
 * The loop guards — identical-call repetition and tool-error spirals — live
 * in the governor and run whether or not its policy is enabled, so a
 * subagent, a repair pass or a FEATURE_AGENT_GOVERNOR=0 build is still kept
 * from grinding the same call until the build deadline. They used to be a
 * second set of counters inside agentLoop with a second consult site.
 */
import { describe, expect, it } from 'vitest';
import { createGovernor } from '../agent/governor.js';

function call(name: string, args: Record<string, unknown>, id = `${name}-${JSON.stringify(args)}`) {
  return { id, function: { name, arguments: JSON.stringify(args) } };
}

function turn(governor: any, calls: any[], output: string | ((c: any) => string) = 'OK', text = '') {
  return governor.onTurnEnd({
    turn: 1,
    assistantContent: text,
    toolCalls: calls,
    toolResults: calls.map((c) => ({
      tool_call_id: c.id,
      name: c.function.name,
      output: typeof output === 'function' ? output(c) : output,
    })),
    finishReason: calls.length ? 'tool_calls' : 'stop',
  });
}

function repeat(governor: any, calls: any[], times: number, output?: string) {
  let decision;
  for (let i = 0; i < times; i++) {
    decision = turn(governor, calls, output);
    if (decision.action === 'stop') return { decision, at: i + 1 };
  }
  return { decision, at: times };
}

const guardsOnly = () => createGovernor({ enabled: false, sessionId: 'g', session: { tasks: [] } });

describe('stuck-repetition guard', () => {
  it('stops the byte-identical write re-issued six times', () => {
    const write = call('write_file', { path: 'same.js', content: 'stuck' });
    const { decision, at } = repeat(guardsOnly(), [write], 8);
    expect(at).toBe(6);
    expect(decision).toMatchObject({
      action: 'stop',
      reason: 'stuck-repetition',
      detail: { signature: expect.stringMatching(/^write_file:same\.js:/), count: 6, limit: 6 },
    });
  });

  it('treats different edits to one file as iteration, not a loop', () => {
    const governor = guardsOnly();
    for (let i = 0; i < 10; i++) {
      expect(turn(governor, [call('edit_file', { path: 'home.js', old_text: `a${i}`, new_text: `b${i}` })]).action)
        .toBe('passthrough');
    }
  });

  it('caps a non-verification shell command at three repeats', () => {
    const { decision, at } = repeat(guardsOnly(), [call('shell', { command: 'node probe.js' })], 5);
    expect(at).toBe(3);
    expect(decision).toMatchObject({ reason: 'stuck-repetition', detail: { signature: 'shell:node probe.js', limit: 3 } });
  });

  it('lets a verification command re-run many times', () => {
    const governor = guardsOnly();
    for (let i = 0; i < 14; i++) {
      expect(turn(governor, [call('shell', { command: 'npx tsc --noEmit' })]).action).toBe('passthrough');
    }
    expect(turn(governor, [call('shell', { command: 'npx tsc --noEmit' })])).toMatchObject({
      reason: 'stuck-repetition',
      detail: { limit: 15 },
    });
  });

  it('exempts read-only tools and counts intra-turn duplicates once', () => {
    const governor = guardsOnly();
    for (let i = 0; i < 10; i++) {
      expect(turn(governor, [call('read_file', { path: 'package.json' })]).action).toBe('passthrough');
    }
    const dup = call('write_file', { path: 'app.js', content: 'x' });
    const six = Array.from({ length: 6 }, (_, i) => ({ ...dup, id: `d${i}` }));
    expect(turn(governor, six).action).toBe('passthrough');
  });
});

describe('tool-error spiral guard', () => {
  it('stops the same call failing three times', () => {
    const { decision, at } = repeat(guardsOnly(), [call('backend_create_table', { table: 'users' })], 5, 'Error: schema rejected');
    expect(at).toBe(3);
    expect(decision).toMatchObject({
      reason: 'tool-error-spiral',
      detail: { kind: 'same-call', toolName: 'backend_create_table', count: 3 },
    });
  });

  it('stops five turns in a row where every call failed, even with varied calls', () => {
    const governor = guardsOnly();
    let decision;
    for (let i = 0; i < 5; i++) {
      decision = turn(governor, [call('shell', { command: `fail-${i}` })], 'Error: something went wrong');
    }
    expect(decision).toMatchObject({
      action: 'stop',
      reason: 'tool-error-spiral',
      detail: { kind: 'every-call', count: 5 },
    });
  });

  it('resets the failed-turn run when one call succeeds', () => {
    const governor = guardsOnly();
    for (let i = 0; i < 4; i++) turn(governor, [call('shell', { command: `fail-${i}` })], 'Error: x');
    turn(governor, [call('shell', { command: 'ok' })], 'fine\nExit code: 0');
    for (let i = 0; i < 4; i++) {
      expect(turn(governor, [call('shell', { command: `again-${i}` })], 'Error: x').action).toBe('passthrough');
    }
  });
});

describe('failing verification commands', () => {
  const check = call('shell', { command: 'npm run codebase:check 2>&1 | tail -2' });
  const failed = 'CODEBASE_CHECK_RESULT={"ok":false,"counts":{"errors":1}}\nExit code: 1';

  it('a check that keeps failing between successful edits is iteration, not a spiral', () => {
    const governor = guardsOnly();
    for (let i = 0; i < 5; i++) {
      expect(turn(governor, [check], failed).action).toBe('passthrough');
      expect(turn(governor, [call('edit_file', { path: 'src/main.js', old_text: `v${i}`, new_text: `v${i + 1}` })]).action)
        .toBe('passthrough');
    }
  });

  it('the same check failing three times with no edit between is still a spiral', () => {
    const { decision, at } = repeat(guardsOnly(), [check], 5, failed);
    expect(at).toBe(3);
    expect(decision).toMatchObject({ reason: 'tool-error-spiral', detail: { kind: 'same-call', toolName: 'shell' } });
  });

  it('a failed edit between checks does not reset the count', () => {
    const governor = guardsOnly();
    const badEdit = call('edit_file', { path: 'src/main.js', old_text: 'nope', new_text: 'x' });
    turn(governor, [check], failed);
    turn(governor, [badEdit], 'Error: old_text not found');
    turn(governor, [check], failed);
    expect(turn(governor, [check], failed)).toMatchObject({ action: 'stop', reason: 'tool-error-spiral' });
  });
});

describe('guards versus policy', () => {
  it('runs the guards with the policy off and skips the nudges', () => {
    const governor = guardsOnly();
    const long = 'I will now describe at length what I would do next instead of doing it. '.repeat(3);
    expect(turn(governor, [], 'OK', long)).toEqual({ action: 'passthrough' });
    expect(repeat(governor, [call('write_file', { path: 'a.js', content: 'same' })], 6).decision.action).toBe('stop');
  });

  it('lets the repetition guard own an identical loop before the policy rules see it', () => {
    const governor = createGovernor({ enabled: true, sessionId: 'p', session: { tasks: [] } });
    const { decision, at } = repeat(governor, [call('write_file', { path: 'same.js', content: 'stuck' })], 8);
    expect(at).toBe(6);
    expect(decision.reason).toBe('stuck-repetition');
  });
});
