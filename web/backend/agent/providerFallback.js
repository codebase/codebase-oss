/**
 * Provider Fallback Orchestrator (Q-16)
 *
 * Wraps a primary `streamChat` call with a fallback chain, with one rule:
 * **providers switch only between turns, never inside one.**
 *
 * - The provider fails before its first token → switch to the next provider
 *   with the original messages.
 * - The provider fails after streaming part of a turn → yield a
 *   `TURN_RESET_CHUNK` so the consumer drops the half-streamed text and
 *   partial tool calls, then restart the whole turn cleanly on the same
 *   provider. If that restart fails mid-stream too, reset again and move on
 *   to the next provider from the start of the turn.
 *
 * The old behaviour resumed on the fallback with "Continue from exactly where
 * you left off" and kept the failed provider's half-built tool calls, which
 * spliced two models' output into one corrupt turn.
 */
import { createLogger } from '../lib/logger.js';

const log = createLogger('ProviderFallback');

/** Sentinel chunk: discard everything streamed so far in this turn. */
export const TURN_RESET_CHUNK = Object.freeze({ codebaseTurnReset: true });

export function isTurnResetChunk(chunk) {
  return chunk?.codebaseTurnReset === true;
}

/** Did this chunk carry model output (not just role or usage metadata)? */
export function carriesOutput(chunk) {
  const delta = chunk?.choices?.[0]?.delta;
  if (!delta) return false;
  return Boolean(
    (typeof delta.content === 'string' && delta.content.length > 0)
    || delta.reasoning_content
    || delta.reasoning
    || (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0),
  );
}

/**
 * Is this a transient error worth trying a fallback for? AbortError is the
 * one hard stop — user cancelled, never retry.
 */
function shouldFallback(err) {
  if (!err) return false;
  if (err.name === 'AbortError') return false;
  // Abort causes (user stop / timeouts / budget) carry a known code, not a
  // standard error name — treat them as hard stops, never fall back.
  if (typeof err.code === 'string'
    && ['user-cancelled', 'build-timeout', 'build-deadline', 'idle-timeout', 'budget-exceeded', 'key-budget-exhausted'].includes(err.code)) {
    return false;
  }
  // A dead account (expired plan, no credit, revoked key) is exactly what
  // the fallback chain is for; the breaker keeps it out of later turns.
  if (err.providerUnavailable) return true;
  if (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT') return true;
  if (typeof err.message === 'string' && err.message.includes('fetch failed')) return true;
  const status = err.statusCode ?? err.status;
  // Auth failures normally surface instead of silently spending on another
  // provider. The primary client may explicitly mark an in-house routing-key
  // failure retryable; Codebase Auto then remains available while ops rotates
  // that credential.
  if (status === 401 || status === 403) return err.retryable === true;
  if (status === 400) return false;
  if (err.retryable) return true;
  if (status === 502 || status === 503 || status === 504 || status === 529) return true;
  // Mid-stream errors (the stream threw after we started consuming) are
  // assumed transient unless the caller tells us otherwise.
  return true;
}

export function summarizeProviderFallbackError(error, maxLength = 500) {
  const text = String(error?.message || error || 'provider error')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
}

/**
 * Stream chat completions with mid-stream-aware fallback.
 *
 * @param {object} params - { model, messages, tools?, toolChoice?, signal?, temperature? }
 * @param {{ streamChat: function }} primary
 * @param {Array<{ streamChat: function, model: string }>} fallbacks
 * @returns {AsyncGenerator<object>}
 */
export async function* streamChatWithFallback(params, primary, fallbacks = [], {
  beforeFallback,
  onFallback,
  onProviderError,
  primaryProvider,
  isProviderUnavailable = () => false,
} = {}) {
  let currentModel = params.model;
  let currentProvider = primaryProvider || null;
  let currentClient = primary;
  let remainingFallbacks = [...fallbacks];
  let originalError = null;
  let restartedThisProvider = false;

  const unavailable = (provider) => Boolean(provider && isProviderUnavailable(provider));
  // Next fallback to try: the first one whose breaker is closed. When every
  // remaining one is open, take the head anyway — a stale breaker beats no
  // answer at all.
  const takeNextFallback = () => {
    const idx = remainingFallbacks.findIndex((fb) => !unavailable(fb.provider));
    const [next] = remainingFallbacks.splice(idx >= 0 ? idx : 0, 1);
    return next;
  };
  const switchTo = (next) => {
    currentModel = next.model;
    currentProvider = next.provider || null;
    currentClient = { streamChat: next.streamChat };
    restartedThisProvider = false;
  };

  // The primary's account is known dead: start the turn on a fallback instead
  // of re-proving it with a failed request every turn.
  if (unavailable(currentProvider) && remainingFallbacks.some((fb) => !unavailable(fb.provider))) {
    const next = takeNextFallback();
    await beforeFallback?.({ fromModel: currentModel, toModel: next.model });
    onFallback?.({
      fromModel: currentModel,
      toModel: next.model,
      error: 'provider temporarily unavailable',
      skipped: true,
    });
    log.info('Primary provider unavailable; starting the turn on a fallback', {
      fromModel: currentModel,
      toModel: next.model,
    });
    switchTo(next);
  }

  while (true) {
    const attemptParams = { ...params, messages: params.messages, model: currentModel };
    const stream = currentClient.streamChat(attemptParams);
    let startedTurn = false;

    try {
      for await (const chunk of stream) {
        if (!startedTurn && carriesOutput(chunk)) startedTurn = true;
        // Billing prices usage at the model that produced it, which after a
        // fallback is not the model the caller asked for.
        yield chunk?.usage ? { ...chunk, servedModel: currentModel } : chunk;
      }
      return; // clean completion
    } catch (err) {
      // Cancellation must stop everything — never fall back to another provider
      // (the abort reason is a custom { code } object, not a DOMException).
      if (params.signal?.aborted) throw err;
      onProviderError?.({
        provider: currentProvider,
        model: currentModel,
        error: err,
      });
      if (!shouldFallback(err)) throw err;
      if (!originalError) originalError = err;

      if (startedTurn) {
        // Part of a turn already reached the consumer. Never splice another
        // model's continuation onto it: drop it and start the turn over.
        yield TURN_RESET_CHUNK;
        if (!restartedThisProvider) {
          restartedThisProvider = true;
          log.warn('Provider failed mid-turn; restarting the turn cleanly', {
            model: currentModel,
            error: err.message,
          });
          continue;
        }
      }

      if (remainingFallbacks.length === 0) throw originalError;
      const next = takeNextFallback();
      await beforeFallback?.({ fromModel: currentModel, toModel: next.model });
      onFallback?.({
        fromModel: currentModel,
        toModel: next.model,
        error: summarizeProviderFallbackError(err),
      });
      log.warn('Provider failed; switching providers at the start of the turn', {
        fromModel: currentModel,
        toModel: next.model,
        error: err.message,
      });
      switchTo(next);
    }
  }
}
