/**
 * BuildPhase — explicit state machine for the agent build lifecycle.
 *
 * Lifted from pi-mono's AgentHarnessPhase. Before this we inferred
 * "what is the build doing right now?" from a collection of implicit
 * flags (isGenerating, buildState, hasRunningRepair, …) scattered
 * across sessionManager, nativeStreamProcessor, and agentLoop. That
 * led to subtle bugs — e.g. starting a new build while one was still
 * running, or applying a model-switch in the middle of a turn.
 *
 * The phase is a single source of truth. Structural operations
 * (start build, compact, navigate session) must assert the phase is
 * `idle` synchronously before their first `await`. Mid-turn ops
 * (steer, follow-up, abort) are valid only when the phase is `turn`
 * or `repair`.
 *
 * The phase is exposed via a small holder (`createBuildPhase()`) so
 * the agent loop and watchdogs can read/transition without a global.
 */

/**
 * @typedef {'idle' | 'turn' | 'repair' | 'qa' | 'compaction' | 'aborting'} BuildPhase
 *
 * - idle:        no agent run is active. Structural operations are allowed.
 * - turn:        a model turn is in flight (provider request open or
 *                tool execution mid-flight). Steering allowed; structural
 *                operations rejected.
 * - repair:      the post-build repair loop is running (buildRepairLoop.js).
 *                Steering allowed; structural operations rejected.
 * - qa:          QA validation / smoke test pass. Steering not meaningful;
 *                structural operations rejected.
 * - compaction:  conversation compaction is rewriting history. Structural
 *                operations rejected; steering queued for after compact.
 * - aborting:    cooperative cancellation in flight. New ops rejected;
 *                the phase auto-returns to idle after settlement.
 */
export const BuildPhase = Object.freeze({
  IDLE: 'idle',
  TURN: 'turn',
  REPAIR: 'repair',
  QA: 'qa',
  COMPACTION: 'compaction',
  ABORTING: 'aborting',
});

const VALID_PHASES = new Set(Object.values(BuildPhase));

/**
 * Allowed transitions. Anything not listed throws — keeps the state
 * machine honest. Idle → anything; anything → idle (settlement);
 * turn ↔ repair (post-turn repair pass); turn → compaction (mid-run
 * context compact); any → aborting (cooperative cancel).
 */
const TRANSITIONS = Object.freeze({
  idle:       new Set(['turn', 'repair', 'qa', 'compaction', 'aborting']),
  turn:       new Set(['idle', 'repair', 'qa', 'compaction', 'aborting']),
  repair:     new Set(['idle', 'turn', 'qa', 'aborting']),
  // qa → repair: the validation ladder found issues and the self-healing
  // repair pass starts (validateAndRepair alternates qa ↔ repair until the
  // build passes or attempts are exhausted).
  qa:         new Set(['idle', 'turn', 'repair', 'aborting']),
  compaction: new Set(['idle', 'turn', 'aborting']),
  aborting:   new Set(['idle']),
});

/**
 * Mid-turn-safe ops can fire only when phase ∈ {turn, repair}.
 * Structural ops require phase === idle.
 */
const STEERING_SAFE_PHASES = new Set([BuildPhase.TURN, BuildPhase.REPAIR]);

/**
 * Create a new phase holder. Each agent run gets its own instance so
 * concurrent builds don't share state.
 *
 * @param {BuildPhase} [initial='idle']
 * @returns {{
 *   get: () => BuildPhase,
 *   is: (p: BuildPhase) => boolean,
 *   isIdle: () => boolean,
 *   canSteer: () => boolean,
 *   transition: (next: BuildPhase, opts?: { reason?: string }) => void,
 *   assertIdle: (op: string) => void,
 *   assertSteeringSafe: (op: string) => void,
 *   onTransition: (cb: (next: BuildPhase, prev: BuildPhase, reason?: string) => void) => () => void,
 * }}
 */
export function createBuildPhase(initial = BuildPhase.IDLE) {
  if (!VALID_PHASES.has(initial)) {
    throw new Error(`BuildPhase: unknown initial phase '${initial}'`);
  }
  let current = initial;
  const listeners = new Set();

  function get() { return current; }
  function is(p) { return current === p; }
  function isIdle() { return current === BuildPhase.IDLE; }
  function canSteer() { return STEERING_SAFE_PHASES.has(current); }

  function transition(next, opts = {}) {
    if (!VALID_PHASES.has(next)) {
      throw new Error(`BuildPhase: unknown phase '${next}'`);
    }
    if (next === current) return;
    const allowed = TRANSITIONS[current];
    if (!allowed.has(next)) {
      throw new Error(`BuildPhase: invalid transition ${current} → ${next}`);
    }
    const prev = current;
    current = next;
    for (const cb of listeners) {
      try { cb(next, prev, opts.reason); } catch { /* ignore listener errors */ }
    }
  }

  function assertIdle(op) {
    if (current !== BuildPhase.IDLE) {
      throw new Error(`BuildPhase: cannot start '${op}' while phase=${current}`);
    }
  }

  function assertSteeringSafe(op) {
    if (!STEERING_SAFE_PHASES.has(current)) {
      throw new Error(`BuildPhase: cannot '${op}' while phase=${current}`);
    }
  }

  function onTransition(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  return { get, is, isIdle, canSteer, transition, assertIdle, assertSteeringSafe, onTransition };
}

/**
 * Convenience for instances that want to expose phase as a string
 * field on themselves (e.g. session.buildPhase = 'turn'). Validates
 * and returns the same value so it can be used inline.
 *
 * @param {unknown} value
 * @returns {BuildPhase}
 */
export function asBuildPhase(value) {
  if (typeof value !== 'string' || !VALID_PHASES.has(value)) {
    throw new Error(`BuildPhase: '${value}' is not a valid phase`);
  }
  return value;
}
