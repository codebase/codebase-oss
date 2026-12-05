/**
 * One stall rule, one counter. Text-only, finish-check, no-progress and
 * stopped-early used to be four nudge sites feeding two counters with two
 * budgets (a consecutive cap of 3 that game nudges also incremented, and a
 * filtered total of 4 the wrap-up read). Now every stall increments the same
 * counter: the stop cap reads the run since the last productive turn, the
 * wrap-up policy reads the total, and game rules keep their own books.
 */
import { describe, expect, it } from 'vitest';
import { createGovernor } from '../agent/governor.js';
import { WRAP_UP_DEFAULTS } from '../agent/wrapUpPolicy.js';

const LONG = (s: string) =>
  `${s} — this explanation pads past the governor's text-only minimum so the nudge logic engages. `.repeat(2);

function write(path: string, id = `w-${path}`) {
  return { id, function: { name: 'write_file', arguments: JSON.stringify({ path, content: 'x' }) } };
}
function read(path: string, id = `r-${path}`) {
  return { id, function: { name: 'read_file', arguments: JSON.stringify({ path }) } };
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

function makeGovernor(opts: any = {}, session: any = { sessionId: 's', tasks: [] }) {
  return createGovernor({ enabled: true, sessionId: 's', session, now: () => 0, ...opts });
}

describe('the stall rule', () => {
  it('reports every stall kind as the same rule with one running count', () => {
    const tasks = [{ id: 't', status: 'pending' }];
    const governor = makeGovernor({}, { sessionId: 's', tasks });
    turn(governor, [write('a.js')]);
    const textOnly = turn(governor, [], LONG('Let me plan the next part'));
    expect(textOnly).toMatchObject({ action: 'continue', rule: 'stall', reason: 'text-only', nudgeCount: 1 });
    turn(governor, [write('b.js')]);
    const stoppedEarly = turn(governor, [], 'ok');
    expect(stoppedEarly).toMatchObject({ action: 'continue', rule: 'stall', reason: 'stopped-early', nudgeCount: 2 });
    turn(governor, [write('c.js')]);
    turn(governor, [read('x')]);
    turn(governor, [read('y')]);
    const noProgress = turn(governor, [read('z')]);
    expect(noProgress).toMatchObject({ action: 'continue', rule: 'stall', reason: 'no-progress', nudgeCount: 3 });
    expect(governor.summary()).toMatchObject({
      stallNudges: 3,
      nudgesByReason: { 'text-only': 1, 'stopped-early': 1, 'no-progress': 1 },
    });
  });

  it('stops after three stalls in a row with no productive turn between them', () => {
    const governor = makeGovernor();
    turn(governor, [write('a.js')]);
    expect(turn(governor, [], LONG('step 1')).action).toBe('continue');
    expect(turn(governor, [], LONG('step 2')).action).toBe('continue');
    expect(turn(governor, [], LONG('step 3')).action).toBe('continue');
    expect(turn(governor, [], LONG('step 4'))).toMatchObject({
      action: 'stop',
      reason: 'too-many-nudges',
      detail: { rule: 'stall', kind: 'text-only', stallNudges: 3 },
    });
  });

  it('a productive turn ends the run, so an alternating model is never stopped for stalling', () => {
    const governor = makeGovernor();
    turn(governor, [write('a.js')]);
    for (let i = 0; i < 6; i++) {
      expect(turn(governor, [], LONG(`thinking ${i}`)).action).toBe('continue');
      expect(turn(governor, [write(`f${i}.js`)]).action).toBe('passthrough');
    }
    expect(governor.summary().stallNudges).toBe(6);
  });

  it('forgives one stall when a no-tool stall is answered with tool calls', () => {
    const governor = makeGovernor();
    turn(governor, [write('a.js')]);
    turn(governor, [], LONG('thinking'));
    turn(governor, [read('x')]);
    turn(governor, [], LONG('thinking more'));
    turn(governor, [read('y')]);
    turn(governor, [], LONG('still thinking'));
    // Streak is 3 - 2 forgiven = 1; the next stall nudges instead of stopping.
    expect(turn(governor, [], LONG('and more')).action).toBe('continue');
  });

  it('is the counter the wrap-up policy reads, whatever kind the stalls were', () => {
    const tasks = [{ id: 't', status: 'pending' }];
    const governor = makeGovernor(
      { wrapUp: { ...WRAP_UP_DEFAULTS.initial, nudgeBudget: 3 } },
      { sessionId: 's', tasks },
    );
    turn(governor, [write('a.js')]);
    turn(governor, [], LONG('plan'));              // text-only
    turn(governor, [write('b.js')]);
    turn(governor, [], 'ok');                      // stopped-early
    turn(governor, [write('c.js')]);
    turn(governor, [read('x')]);
    turn(governor, [read('y')]);
    turn(governor, [read('z')]);                   // no-progress
    expect(turn(governor, [write('d.js')])).toMatchObject({ action: 'continue', reason: 'wrap-up' });
    expect(governor.summary().wrapUp.trigger).toBe('nudges');
  });

  it('keeps game nudges out of the stall count', () => {
    const session: any = { sessionId: 'g', scaffoldId: 'scaffold-game', tasks: [] };
    const governor = makeGovernor({}, session);
    turn(governor, [read('src/game.js')]);
    expect(turn(governor, [read('src/AGENTS.md')])).toMatchObject({ reason: 'game-first-write' });
    turn(governor, [write('src/game.js')]);
    expect(turn(governor, [], LONG('tuning 1')).action).toBe('continue');
    expect(turn(governor, [], LONG('tuning 2')).action).toBe('continue');
    expect(turn(governor, [], LONG('tuning 3')).action).toBe('continue');
    expect(turn(governor, [], LONG('tuning 4')).action).toBe('stop');
    expect(governor.summary()).toMatchObject({ stallNudges: 3, nudgesByReason: { 'game-first-write': 1, 'text-only': 3 } });
  });

  it('is on by default and reports the policy flag honestly', () => {
    expect(createGovernor({ session: { tasks: [] } }).enabled).toBe(true);
  });
});
