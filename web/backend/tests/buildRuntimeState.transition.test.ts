/**
 * transitionPhase — the single seam for phase writes outside lifecycle
 * markers. Tolerant but LOUD (per-session violation counter).
 */
import { describe, it, expect } from 'vitest';
// @ts-ignore — JS module without type declarations
import { transitionPhase, markBuildStarted, markBuildRuntimeIdle } from '../agent/buildRuntimeState.js';
// @ts-ignore — JS module without type declarations
import { BuildPhase, createBuildPhase } from '../agent/buildPhase.js';

describe('transitionPhase', () => {
  it('performs legal transitions and reports success', () => {
    const session: any = {
      sessionId: 't',
      lastBuildOutcome: { status: 'failed' },
      lastBuildFailure: { reason: 'old-failure' },
    };
    markBuildStarted(session);
    expect(session.phase.get()).toBe(BuildPhase.TURN);
    expect(session.lastBuildOutcome).toBeNull();
    // The verdict of the last build stays readable until the new run's
    // finalize() publishes its own; the run starts from a fresh verdict.
    expect(session.lastBuildFailure).toEqual({ reason: 'old-failure' });
    expect(transitionPhase(session, BuildPhase.QA, 'validation')).toBe(true);
    expect(transitionPhase(session, BuildPhase.REPAIR, 'fix')).toBe(true);
    expect(session.phase.get()).toBe(BuildPhase.REPAIR);
    markBuildRuntimeIdle(session);
    expect(session.phase.get()).toBe(BuildPhase.IDLE);
  });

  it('tolerates illegal transitions but counts them per session', () => {
    const session: any = { sessionId: 't', phase: createBuildPhase(BuildPhase.ABORTING) };
    // aborting → qa is illegal; default mode logs + counts, does not throw.
    expect(transitionPhase(session, BuildPhase.QA, 'bad-path')).toBe(false);
    expect(session._phaseViolations).toBe(1);
    expect(session.phase.get()).toBe(BuildPhase.ABORTING);
  });

  it('no-ops safely without a session', () => {
    expect(transitionPhase(null, BuildPhase.QA, 'x')).toBe(false);
  });
});
