/**
 * Per-turn thinking policy for the in-house default model (d4f) and for the
 * DeepSeek overflow model that saturated-D4F builds are rerouted to.
 *
 * Production first builds on d4f (2026-09-29 → 10-02) streamed 95k–300k
 * characters of reasoning per build: a third of all output tokens, and so
 * roughly a third of the model loop the user waits on. Most of it is spent
 * once, before the first write (planning the app); the rest is bursts of
 * 5k–30k characters on routine write turns. The plan-level thinking is worth
 * keeping. This policy lets production turn the routine share off per turn,
 * without a redeploy and without changing the server-wide chat-template default.
 *
 * Env (defaults keep current behaviour — thinking on for every turn):
 *   CODEBASE_D4F_THINKING_AFTER_FIRST_WRITE=off
 *     First builds only: once the model has written a file, send
 *     chat_template_kwargs.enable_thinking=false on each following turn.
 *     Follow-ups and other models are untouched.
 *   CODEBASE_D4F_REASONING_EFFORT=low|medium|high
 *     Every d4f turn that still thinks (first builds and follow-ups) carries
 *     `reasoning_effort`. With the after-first-write switch on, the planning
 *     burst before the first write was the whole remaining cost: 37k chars /
 *     ~9k tokens / 111 s on 2026-10-02. Probed against the in-house vLLM the
 *     same day: `low` cut the first turn's reasoning from 1269 to 398 tokens
 *     and the model went straight to write_file. `thinking_token_budget` and
 *     the Anthropic-style `thinking` object are not safe there (the latter
 *     ran to the output cap), so this is the only knob offered.
 *
 * The result is a `turnParams` hook for agentLoop: called before every
 * provider request with { turn, firstWriteSeen }, returning request-body
 * overrides or null. Change the defaults only with an A/B note.
 */

export const D4F_PROVIDER_ID = 'codebase';
export const D4F_MODEL_ID = 'd4f';

/**
 * Overflow model (DeepSeek, Anthropic-protocol shim). Saturated-D4F builds are
 * rerouted there (autoModelRouter `d4f-capacity-overflow`); on 2026-10-03 one
 * such first build thought for 87k and 49k characters on single turns and
 * lifted the preview overlay after 523 s against 73 s on d4f. DeepSeek's
 * shim honours the Messages API `thinking` object (probed the same day:
 * `disabled` returns no thinking block), so the overflow policy is the d4f
 * policy in that shape, on by default:
 *   CODEBASE_OVERFLOW_THINKING_BUDGET=<tokens>   budget while thinking (default 4096, min 1024)
 *   CODEBASE_OVERFLOW_THINKING_AFTER_FIRST_WRITE=on   keep thinking after the first write (default off)
 */
export const OVERFLOW_PROVIDER_ID = 'deepseek';
export const OVERFLOW_THINKING_BUDGET_DEFAULT = 4096;
const OVERFLOW_THINKING_BUDGET_MIN = 1024;
/** Request-body override that switches Messages-API extended thinking off for one turn. */
export const ANTHROPIC_THINKING_OFF_PARAMS = Object.freeze({
  thinking: Object.freeze({ type: 'disabled' }),
});

/** @returns {number} the configured overflow thinking budget in tokens */
export function overflowThinkingBudget(env = process.env) {
  const raw = Number.parseInt(String(env.CODEBASE_OVERFLOW_THINKING_BUDGET ?? ''), 10);
  if (!Number.isFinite(raw)) return OVERFLOW_THINKING_BUDGET_DEFAULT;
  return Math.max(OVERFLOW_THINKING_BUDGET_MIN, raw);
}

function overflowThinkingAfterFirstWriteDisabled(env = process.env) {
  const raw = String(env.CODEBASE_OVERFLOW_THINKING_AFTER_FIRST_WRITE ?? 'off').trim().toLowerCase();
  return OFF_VALUES.has(raw);
}

function resolveOverflowTurnParams({ isFollowUp }, env) {
  const offAfterFirstWrite = !isFollowUp && overflowThinkingAfterFirstWriteDisabled(env);
  const budgetParams = Object.freeze({
    thinking: Object.freeze({ type: 'enabled', budget_tokens: overflowThinkingBudget(env) }),
  });
  return ({ firstWriteSeen }) => {
    if (offAfterFirstWrite && firstWriteSeen) return ANTHROPIC_THINKING_OFF_PARAMS;
    return budgetParams;
  };
}

const OFF_VALUES = new Set(['off', '0', 'false', 'no']);
const REASONING_EFFORTS = new Set(['low', 'medium', 'high']);

export function thinkingAfterFirstWriteDisabled(env = process.env) {
  const raw = String(env.CODEBASE_D4F_THINKING_AFTER_FIRST_WRITE ?? 'on').trim().toLowerCase();
  return OFF_VALUES.has(raw);
}

/** @returns {'low'|'medium'|'high'|null} the configured effort, or null when unset or unknown */
export function reasoningEffort(env = process.env) {
  const raw = String(env.CODEBASE_D4F_REASONING_EFFORT ?? '').trim().toLowerCase();
  return REASONING_EFFORTS.has(raw) ? /** @type {'low'|'medium'|'high'} */ (raw) : null;
}

/** Request-body overrides that switch extended reasoning off for one turn. */
export const THINKING_OFF_PARAMS = Object.freeze({
  chat_template_kwargs: Object.freeze({ enable_thinking: false }),
});

/**
 * @param {{ providerId?: string, model?: string, isFollowUp?: boolean }} ctx
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {null | ((turn: { turn: number, firstWriteSeen: boolean }) => object | null)}
 */
export function resolveTurnParams({ providerId, model, isFollowUp = false } = {}, env = process.env) {
  if (providerId === OVERFLOW_PROVIDER_ID) return resolveOverflowTurnParams({ isFollowUp }, env);
  if (providerId !== D4F_PROVIDER_ID || model !== D4F_MODEL_ID) return null;
  const offAfterFirstWrite = !isFollowUp && thinkingAfterFirstWriteDisabled(env);
  const effort = reasoningEffort(env);
  if (!offAfterFirstWrite && !effort) return null;
  const effortParams = effort ? Object.freeze({ reasoning_effort: effort }) : null;
  return ({ firstWriteSeen }) => {
    // Once thinking is off the effort has nothing to act on; keep the body minimal.
    if (offAfterFirstWrite && firstWriteSeen) return THINKING_OFF_PARAMS;
    return effortParams;
  };
}
