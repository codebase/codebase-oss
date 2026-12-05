/**
 * SSE Stream Parser for Chat Completions API
 *
 * Parses Server-Sent Events from any OpenAI-compatible /chat/completions
 * endpoint (vLLM, Z.AI, Groq, OpenAI). Handles:
 *   - Chunked transfer encoding with partial line buffering
 *   - Multi-line `data:` fields
 *   - `[DONE]` sentinel
 *   - Malformed JSON (skip, don't crash)
 *   - Idle timeout detection (server went silent)
 *
 * IMPROVEMENT over Codex: Codex's SSE parser lives deep in Rust and panics
 * on certain malformed events. We treat every parse failure as recoverable
 * and log it instead of crashing the loop.
 */

import { createLogger } from '../lib/logger.js';

const log = createLogger('StreamParser');

/**
 * Parse an SSE byte stream from a fetch Response into an async iterable
 * of Chat Completions chunk objects.
 *
 * @param {ReadableStream} body - The response body from fetch()
 * @param {object} [options]
 * @param {number} [options.idleTimeoutMs=60000] - Max ms between chunks before we consider the stream dead
 * @param {AbortSignal} [options.signal] - Abort signal to cancel reading
 * @yields {object} Parsed Chat Completions chunk (the JSON after `data: `)
 */
export async function* parseSSEStream(body, options = {}) {
  const { idleTimeoutMs = 60_000, signal } = options;

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let idleTimer = null;
  let idleReject = null;

  // IMPROVEMENT: Codex doesn't have idle timeout detection on the stream.
  // If vLLM hangs mid-response, Codex blocks forever. We detect and throw.
  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (idleTimeoutMs > 0) {
      idleTimer = setTimeout(() => {
        if (idleReject) idleReject(new Error(`SSE stream idle for ${idleTimeoutMs}ms`));
      }, idleTimeoutMs);
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Stream aborted', 'AbortError');
      }

      // Race: read next chunk vs idle timeout
      let readResult;
      try {
        readResult = await new Promise((resolve, reject) => {
          idleReject = reject;
          resetIdleTimer();
          reader.read().then(resolve, reject);
        });
      } catch (err) {
        if (err.message?.includes('idle')) {
          log.warn('SSE stream idle timeout', { idleTimeoutMs });
        }
        throw err;
      }

      const { done, value } = readResult;
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // SSE lines are separated by \n. Process all complete lines.
      const lines = buffer.split('\n');
      // Last element may be incomplete — keep it in buffer
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();

        // Empty lines are SSE event boundaries — skip
        if (!trimmed) continue;

        // We only care about `data:` fields
        if (!trimmed.startsWith('data:')) continue;

        const data = trimmed.slice(5).trim();

        // [DONE] sentinel — stream is complete
        if (data === '[DONE]') return;

        // Parse JSON chunk
        try {
          const chunk = JSON.parse(data);
          yield chunk;
        } catch (parseErr) {
          // IMPROVEMENT: Don't crash on malformed JSON. Some providers
          // occasionally emit debug lines or partial JSON during errors.
          log.debug('SSE parse skip', { data: data.slice(0, 200), error: parseErr.message });
        }
      }
    }

    // Flush any remaining buffer (edge case: stream ends without trailing \n)
    if (buffer.trim()) {
      const data = buffer.trim();
      if (data.startsWith('data:')) {
        const payload = data.slice(5).trim();
        if (payload && payload !== '[DONE]') {
          try {
            yield JSON.parse(payload);
          } catch {
            // Final incomplete chunk — discard
          }
        }
      }
    }
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    // An errored body rejects cancel(); never leave that unhandled.
    reader.cancel().catch(() => {});
  }
}

/**
 * Accumulate tool call deltas from streaming chunks into complete tool calls.
 *
 * Chat Completions streams tool calls incrementally:
 *   chunk 1: { index: 0, id: "call_abc", function: { name: "shell", arguments: "" } }
 *   chunk 2: { index: 0, function: { arguments: '{"com' } }
 *   chunk 3: { index: 0, function: { arguments: 'mand":' } }
 *   chunk 4: { index: 0, function: { arguments: ' "ls"}' } }
 *
 * This function merges deltas into the accumulator array in-place.
 *
 * IMPROVEMENT: Codex doesn't need this because Responses API sends complete
 * tool calls in OutputItemDone. Chat Completions requires careful accumulation.
 * We handle edge cases: out-of-order indices, missing fields, duplicate IDs.
 *
 * @param {Array} accumulator - The tool_calls array being built up
 * @param {Array} deltas - The delta.tool_calls array from a single chunk
 */
/**
 * Extract thinking content from streamed text.
 *
 * Approximates Claude Code's native extended thinking blocks.
 * The system prompt instructs the model to emit <thinking>...</thinking>
 * before acting. This function separates thinking from visible content
 * so the UI can handle them differently (hide, dim, collapse).
 *
 * @param {string} text - Raw text content (accumulated or delta)
 * @returns {{ thinking: string|null, visible: string }}
 */
export function extractThinking(text) {
  // Fast path — no thinking tags at all
  // Handle both <thinking> (our system prompt format) and <think> (MiniMax native format)
  if (!text.includes('<thinking>') && !text.includes('<think>')) {
    return { thinking: null, visible: text };
  }

  let thinking = '';
  let visible = '';
  let inThinking = false;
  let currentCloseTag = '';
  let remaining = text;

  while (remaining.length > 0) {
    if (!inThinking) {
      // Find the earliest opening tag of either format
      const thinkingIdx = remaining.indexOf('<thinking>');
      const thinkIdx = remaining.indexOf('<think>');
      let openIdx = -1;
      let openTag = '';

      if (thinkingIdx !== -1 && (thinkIdx === -1 || thinkingIdx <= thinkIdx)) {
        openIdx = thinkingIdx;
        openTag = '<thinking>';
        currentCloseTag = '</thinking>';
      } else if (thinkIdx !== -1) {
        openIdx = thinkIdx;
        openTag = '<think>';
        currentCloseTag = '</think>';
      }

      if (openIdx === -1) {
        visible += remaining;
        break;
      }
      visible += remaining.slice(0, openIdx);
      remaining = remaining.slice(openIdx + openTag.length);
      inThinking = true;
    } else {
      const closeIdx = remaining.indexOf(currentCloseTag);
      if (closeIdx === -1) {
        // Unclosed thinking block — rest is thinking (will be closed in next delta)
        thinking += remaining;
        break;
      }
      thinking += remaining.slice(0, closeIdx);
      remaining = remaining.slice(closeIdx + currentCloseTag.length);
      inThinking = false;
    }
  }

  return {
    thinking: thinking || null,
    visible: visible.trim() ? visible : (thinking ? '' : visible),
  };
}

export function accumulateToolCallDeltas(accumulator, deltas) {
  // Track which accumulator slot is currently active for each external
  // index. vLLM with parallel_tool_calls can reuse index=0 for multiple
  // sequential tool calls in one turn — once we detect a boundary (new
  // id or new name on a populated slot), subsequent deltas at the same
  // external index belong to the NEW call, not the original.
  if (!accumulator._activeByExtIdx) {
    Object.defineProperty(accumulator, '_activeByExtIdx', {
      value: new Map(),
      enumerable: false,
      configurable: false,
    });
  }
  const activeMap = accumulator._activeByExtIdx;

  for (let i = 0; i < deltas.length; i++) {
    const delta = deltas[i];
    // Gemini's OpenAI-compat endpoint omits `index` on tool_call deltas.
    // OpenAI always includes it. Default to array position when missing.
    const extIdx = delta.index ?? i;
    let idx = activeMap.has(extIdx) ? activeMap.get(extIdx) : extIdx;

    // Ensure array is large enough
    while (accumulator.length <= idx) {
      accumulator.push(null);
    }

    // Boundary detection: if the slot already holds a call AND this
    // delta declares a new identity (different `id`, OR a `name` that
    // restarts when we already have a populated name+args), the OLD
    // call is complete and this delta starts a NEW one. Split it to a
    // fresh slot AND remember the redirect for subsequent chunks at
    // the same external index.
    //
    // Without this, vLLM's sequential-at-index-0 emission produces
    // mangled args like `}{ "edits": [...` (close-of-call#1 jammed
    // against open-of-call#2). The wire sanitizer can't recover those
    // and zeroes them to `{}`, losing both tool calls.
    if (accumulator[idx]) {
      const cur = accumulator[idx];
      const idClash = delta.id && cur.id && delta.id !== cur.id;
      const nameRestart = delta.function?.name
        && cur.function.name
        && cur.function.arguments.length > 0;
      if (idClash || nameRestart) {
        idx = accumulator.length;
        accumulator.push(null);
        activeMap.set(extIdx, idx);
      }
    }

    if (!accumulator[idx]) {
      // First chunk for this tool call — initialize
      const tc = {
        id: delta.id || '',
        type: 'function',
        function: {
          name: delta.function?.name || '',
          arguments: delta.function?.arguments || '',
        },
      };
      // Gemini 3.x: preserve thought_signature for round-tripping
      if (delta.extra_content) {
        tc.extra_content = delta.extra_content;
      }
      accumulator[idx] = tc;
    } else {
      // Subsequent chunk — merge
      if (delta.id && !accumulator[idx].id) {
        accumulator[idx].id = delta.id;
      }
      if (delta.function?.name) {
        accumulator[idx].function.name += delta.function.name;
      }
      if (delta.function?.arguments) {
        accumulator[idx].function.arguments += delta.function.arguments;
      }
      // Gemini 3.x: thought_signature may arrive in a later chunk
      if (delta.extra_content && !accumulator[idx].extra_content) {
        accumulator[idx].extra_content = delta.extra_content;
      }
    }
  }
}
