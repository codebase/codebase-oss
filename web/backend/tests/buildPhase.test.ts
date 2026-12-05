import { describe, expect, it } from 'vitest';

// @ts-ignore — JS module without type declarations
import { BuildPhase, createBuildPhase, asBuildPhase } from '../agent/buildPhase.js';

describe('createBuildPhase', () => {
  it('starts in idle by default', () => {
    const phase = createBuildPhase();
    expect(phase.get()).toBe(BuildPhase.IDLE);
    expect(phase.isIdle()).toBe(true);
    expect(phase.canSteer()).toBe(false);
  });

  it('accepts a valid initial phase', () => {
    const phase = createBuildPhase(BuildPhase.TURN);
    expect(phase.get()).toBe(BuildPhase.TURN);
    expect(phase.canSteer()).toBe(true);
  });

  it('rejects an unknown initial phase', () => {
    // @ts-ignore — exercising runtime guard
    expect(() => createBuildPhase('weird')).toThrow(/unknown initial phase/);
  });
});

describe('transition rules', () => {
  it('allows idle → turn → idle', () => {
    const phase = createBuildPhase();
    phase.transition(BuildPhase.TURN);
    expect(phase.get()).toBe(BuildPhase.TURN);
    phase.transition(BuildPhase.IDLE);
    expect(phase.get()).toBe(BuildPhase.IDLE);
  });

  it('allows turn ↔ repair', () => {
    const phase = createBuildPhase(BuildPhase.TURN);
    phase.transition(BuildPhase.REPAIR);
    expect(phase.get()).toBe(BuildPhase.REPAIR);
    phase.transition(BuildPhase.TURN);
    expect(phase.get()).toBe(BuildPhase.TURN);
  });

  it('rejects illegal transitions', () => {
    const phase = createBuildPhase(BuildPhase.QA);
    // qa can only go to idle/turn/aborting
    expect(() => phase.transition(BuildPhase.COMPACTION)).toThrow(/invalid transition/);
  });

  it('aborting can only return to idle', () => {
    const phase = createBuildPhase(BuildPhase.TURN);
    phase.transition(BuildPhase.ABORTING);
    expect(() => phase.transition(BuildPhase.TURN)).toThrow(/invalid transition/);
    phase.transition(BuildPhase.IDLE);
    expect(phase.get()).toBe(BuildPhase.IDLE);
  });

  it('no-op when transitioning to the current phase', () => {
    const phase = createBuildPhase();
    let calls = 0;
    phase.onTransition(() => calls++);
    phase.transition(BuildPhase.IDLE);
    expect(calls).toBe(0);
  });

  it('notifies listeners on real transitions', () => {
    const phase = createBuildPhase();
    const events: Array<[string, string, string | undefined]> = [];
    phase.onTransition((next, prev, reason) => events.push([prev, next, reason]));
    phase.transition(BuildPhase.TURN, { reason: 'build-start' });
    phase.transition(BuildPhase.IDLE, { reason: 'agent-end' });
    expect(events).toEqual([
      ['idle', 'turn', 'build-start'],
      ['turn', 'idle', 'agent-end'],
    ]);
  });

  it('unsubscribe cleans up the listener', () => {
    const phase = createBuildPhase();
    let calls = 0;
    const off = phase.onTransition(() => calls++);
    phase.transition(BuildPhase.TURN);
    off();
    phase.transition(BuildPhase.IDLE);
    expect(calls).toBe(1);
  });
});

describe('assertions', () => {
  it('assertIdle throws when phase is not idle', () => {
    const phase = createBuildPhase(BuildPhase.TURN);
    expect(() => phase.assertIdle('startBuild')).toThrow(/cannot start 'startBuild'/);
  });

  it('assertIdle passes when phase is idle', () => {
    const phase = createBuildPhase();
    expect(() => phase.assertIdle('startBuild')).not.toThrow();
  });

  it('assertSteeringSafe accepts turn + repair', () => {
    const turn = createBuildPhase(BuildPhase.TURN);
    expect(() => turn.assertSteeringSafe('steer')).not.toThrow();
    const repair = createBuildPhase(BuildPhase.REPAIR);
    expect(() => repair.assertSteeringSafe('steer')).not.toThrow();
  });

  it('assertSteeringSafe rejects idle/qa/compaction/aborting', () => {
    for (const p of [BuildPhase.IDLE, BuildPhase.QA, BuildPhase.COMPACTION, BuildPhase.ABORTING]) {
      const phase = createBuildPhase(p);
      expect(() => phase.assertSteeringSafe('steer')).toThrow(/cannot 'steer'/);
    }
  });
});

describe('asBuildPhase', () => {
  it('returns the input when valid', () => {
    expect(asBuildPhase('turn')).toBe('turn');
  });

  it('throws for unknown values', () => {
    expect(() => asBuildPhase('weird')).toThrow();
    // @ts-ignore — invalid type
    expect(() => asBuildPhase(42)).toThrow();
  });
});

describe('qa ↔ repair alternation (validateAndRepair lifecycle)', () => {
  it('allows the validation ladder to alternate qa → repair → qa until settled', () => {
    const phase = createBuildPhase(BuildPhase.TURN);
    phase.transition(BuildPhase.QA);        // post-build validation
    phase.transition(BuildPhase.REPAIR);    // issues found — repair turn
    phase.transition(BuildPhase.QA);        // re-validate after repair
    phase.transition(BuildPhase.IDLE);      // settled
    expect(phase.get()).toBe(BuildPhase.IDLE);
  });
});
