/**
 * Anthropic Messages API Provider — Adapter Pattern
 *
 * Speaks native Anthropic Messages API (x-api-key, /v1/messages) and yields
 * OpenAI-compatible chunks so the agent loop stays unchanged.
 *
 * Ported from the proven Go implementation in cli/llm_anthropic.go.
 *
 * Used by: Claude models (anthropic provider) and MiniMax (anthropic protocol mode).
 * Everything else continues through the OpenAI Chat Completions path.
 */

import { createLogger } from '../lib/logger.js';
import { flag } from '../lib/env.js';
import { detectProviderExhaustion } from './providerErrors.js';
import { carriesOutput } from './providerFallback.js';
import { startConnectTimeout } from './streamOptions.js';
import {
  SYSTEM_PROMPT_DYNAMIC_BOUNDARY,
  SYSTEM_PROMPT_DYNAMIC_BOUNDARY_RX,
  SYSTEM_PROMPT_SCAFFOLD_BOUNDARY,
} from './prompts/system.js';

const log = createLogger('AnthropicProvider');

// ──────────────────────────────────────────────────────────────
//  Message conversion: OpenAI → Anthropic format
// ──────────────────────────────────────────────────────────────

/**
 * Post-processing: keep only adjacent, matching tool_use/tool_result pairs.
 * Compaction or an interrupted turn can orphan either side of the pair, and
 * DeepSeek's Anthropic endpoint rejects both malformed shapes with HTTP 400.
 */
function reconcileToolPairs(messages) {
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!Array.isArray(msg.content)) continue;

    if (msg.role === 'user') {
      const previous = messages[i - 1];
      const toolUseIds = new Set(
        previous?.role === 'assistant' && Array.isArray(previous.content)
          ? previous.content
            .filter((block) => block.type === 'tool_use' && block.id)
            .map((block) => block.id)
          : [],
      );
      msg.content = msg.content.filter(
        (block) => block.type !== 'tool_result' || toolUseIds.has(block.tool_use_id),
      );
      if (msg.content.length === 0) msg.content = [{ type: 'text', text: 'Continue.' }];
      continue;
    }

    if (msg.role !== 'assistant') continue;
    const toolUseIds = new Set();
    for (const block of msg.content) {
      if (block.type === 'tool_use' && block.id) toolUseIds.add(block.id);
    }
    if (toolUseIds.size === 0) continue;

    const next = messages[i + 1];
    const nextBlocks = next?.role === 'user' && Array.isArray(next.content) ? next.content : [];
    for (const block of nextBlocks) {
      if (block.type === 'tool_result' && block.tool_use_id) {
        toolUseIds.delete(block.tool_use_id);
      }
    }
    if (toolUseIds.size === 0) continue;

    msg.content = msg.content.filter(
      (b) => b.type !== 'tool_use' || !toolUseIds.has(b.id),
    );
    if (msg.content.length === 0) {
      msg.content = [{ type: 'text', text: '' }];
    }
  }
  return messages;
}

/**
 * Convert OpenAI Chat Completions messages to Anthropic Messages API format.
 *
 * Key differences:
 *   - system role → top-level `system` string (not in messages array)
 *   - assistant with tool_calls → content blocks: [text, tool_use, ...]
 *   - tool role → tool_result blocks inside a user message
 *   - Messages must alternate user/assistant
 *   - First message must be user role
 *
 * @param {Array} messages - OpenAI-format messages
 * @returns {{ system: string, messages: Array }} Anthropic-format
 */
export function convertMessagesToAnthropic(messages) {
  const systemParts = [];
  const result = [];

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];

    switch (msg.role) {
      case 'system': {
        if (msg.content) {
          systemParts.push(msg.content);
        }
        break;
      }

      case 'user': {
        const content = msg.content || '';
        // Merge with previous user message if consecutive
        if (result.length > 0 && result[result.length - 1].role === 'user') {
          const prev = result[result.length - 1];
          prev.content = mergeUserContent(prev.content, content);
        } else {
          result.push({ role: 'user', content });
        }
        break;
      }

      case 'assistant': {
        const blocks = [];

        // Round-trip thinking/reasoning blocks. DeepSeek (and Anthropic
        // extended thinking) return thinking as content blocks and require
        // them passed back in conversation history. Without this the API
        // returns 400: "content[].thinking must be passed back."
        // Thinking blocks MUST precede text/tool_use in the array.
        if (msg.reasoning_content) {
          blocks.push({ type: 'thinking', thinking: msg.reasoning_content });
        }

        // Add text content
        if (msg.content) {
          blocks.push({ type: 'text', text: msg.content });
        }

        // Add tool_use blocks from tool calls
        if (msg.tool_calls) {
          for (const tc of msg.tool_calls) {
            let input;
            const rawArgs = tc?.function?.arguments;
            if (rawArgs && typeof rawArgs === 'object') {
              // Already-parsed args — pass straight through. Anthropic expects
              // an object for tool_use.input, so this is the happy path.
              input = rawArgs;
            } else if (typeof rawArgs === 'string') {
              try {
                input = JSON.parse(rawArgs);
              } catch {
                input = { _raw: rawArgs };
              }
            } else {
              input = {};
            }
            blocks.push({
              type: 'tool_use',
              id: tc.id,
              name: tc.function.name,
              input,
            });
          }
        }

        // Empty assistant message — add minimal text
        if (blocks.length === 0) {
          blocks.push({ type: 'text', text: '' });
        }

        result.push({ role: 'assistant', content: blocks });
        break;
      }

      case 'tool': {
        // Collect consecutive tool messages into tool_result blocks
        const toolBlocks = [];
        while (i < messages.length && messages[i].role === 'tool') {
          const tmsg = messages[i];
          toolBlocks.push({
            type: 'tool_result',
            tool_use_id: tmsg.tool_call_id,
            content: tmsg.content || '',
          });
          i++;
        }
        i--; // outer loop will increment

        // Merge into previous user message if exists, else create new
        if (result.length > 0 && result[result.length - 1].role === 'user') {
          const prev = result[result.length - 1];
          prev.content = mergeToolResults(prev.content, toolBlocks);
        } else {
          result.push({ role: 'user', content: toolBlocks });
        }
        break;
      }
    }
  }

  return {
    system: systemParts.join('\n\n'),
    messages: reconcileToolPairs(ensureAlternating(result)),
  };
}

/**
 * Merge text into existing user content (may be string or block array).
 */
function mergeUserContent(existing, newText) {
  if (typeof existing === 'string') {
    return newText ? existing + '\n\n' + newText : existing;
  }
  if (Array.isArray(existing)) {
    if (newText) {
      existing.push({ type: 'text', text: newText });
    }
    return existing;
  }
  return newText;
}

/**
 * Merge tool_result blocks into existing user content.
 */
function mergeToolResults(existing, results) {
  if (typeof existing === 'string') {
    const blocks = [{ type: 'text', text: existing }];
    blocks.push(...results);
    return blocks;
  }
  if (Array.isArray(existing)) {
    return [...existing, ...results];
  }
  return results;
}

/**
 * Ensure messages alternate user/assistant by inserting bridge messages.
 * Anthropic requires the first message to be user role.
 */
function ensureAlternating(msgs) {
  if (msgs.length === 0) return msgs;

  const fixed = [msgs[0]];

  for (let i = 1; i < msgs.length; i++) {
    const prev = fixed[fixed.length - 1];
    const curr = msgs[i];

    if (prev.role === curr.role) {
      if (curr.role === 'user') {
        fixed.push({ role: 'assistant', content: 'Understood.' });
      } else {
        fixed.push({ role: 'user', content: 'Continue.' });
      }
    }
    fixed.push(curr);
  }

  // First message must be user
  if (fixed.length > 0 && fixed[0].role !== 'user') {
    fixed.unshift({ role: 'user', content: 'Begin.' });
  }

  return fixed;
}

// ──────────────────────────────────────────────────────────────
//  Tool definition conversion
// ──────────────────────────────────────────────────────────────

/**
 * Split a system-prompt string on a boundary sentinel into two halves, with
 * the surrounding `---` join separators that systemPrompt.js inserts between
 * sections trimmed off so the visible content stays clean.
 *
 * @param {string} text
 * @param {string} sentinel
 * @returns {{ before: string, after: string, found: boolean }}
 */
function splitOnBoundary(text, sentinel) {
  const idx = text.indexOf(sentinel);
  if (idx < 0) return { before: text, after: '', found: false };
  const before = text.slice(0, idx).replace(/\s*-{3,}\s*$/, '').trimEnd();
  const after = text
    .slice(idx + sentinel.length)
    .replace(/^\s*-{3,}\s*/, '')
    .trimStart();
  return { before, after, found: true };
}

/**
 * Build the Anthropic `system` field from a raw system string.
 *
 * Splits on up to two sentinels to produce 1, 2, or 3 `cache_control:
 * ephemeral` blocks:
 *   - BASE block (always present, cached across all scaffolds)
 *   - SCAFFOLD block (per-scaffold inlined source + orientation, optional)
 *   - DYNAMIC block (per-build content, optional)
 *
 * Empty blocks are dropped to keep the request well-formed. If neither
 * sentinel is present, falls back to a single block (cache enabled) or
 * plain string (cache disabled).
 *
 * Exported for unit testing.
 *
 * @param {string} system - The concatenated system prompt
 * @param {boolean} cacheEnabled
 * @returns {Array<object>|string}
 */
export function buildSystemBlocks(system, cacheEnabled) {
  if (!system) return system;

  const hasCacheBoundary = system.includes(SYSTEM_PROMPT_DYNAMIC_BOUNDARY);
  const hasScaffoldBoundary = system.includes(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY);

  if (!hasCacheBoundary && !hasScaffoldBoundary) {
    // No boundary — legacy single-block shape.
    if (!cacheEnabled) return system;
    return [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }];
  }

  // Split on CACHE_BOUNDARY first to isolate BASE_INSTRUCTIONS, then split
  // the remainder on SCAFFOLD_BOUNDARY to isolate the scaffold pack. The
  // scaffold sentinel only ever appears AFTER the cache sentinel; if a
  // caller produces them out of order we still split on whatever's present.
  const firstSplit = splitOnBoundary(system, SYSTEM_PROMPT_DYNAMIC_BOUNDARY);
  const basePart = firstSplit.found ? firstSplit.before : '';
  const remainder = firstSplit.found ? firstSplit.after : system;
  const secondSplit = splitOnBoundary(remainder, SYSTEM_PROMPT_SCAFFOLD_BOUNDARY);
  const scaffoldPart = secondSplit.found ? secondSplit.before : (firstSplit.found ? remainder : '');
  const dynamicPart = secondSplit.found ? secondSplit.after : (firstSplit.found ? '' : remainder);

  if (!cacheEnabled) {
    // Caching off — flatten back to a single string with the markers stripped.
    return [basePart, scaffoldPart, dynamicPart].filter(Boolean).join('\n\n---\n\n');
  }

  const blocks = [];
  for (const text of [basePart, scaffoldPart, dynamicPart]) {
    if (text) {
      blocks.push({
        type: 'text',
        text,
        cache_control: { type: 'ephemeral' },
      });
    }
  }
  return blocks;
}

/**
 * Convert OpenAI tool definitions to Anthropic format.
 *
 * OpenAI:    { type: "function", function: { name, description, parameters } }
 * Anthropic: { name, description, input_schema }
 *
 * @param {Array} tools - OpenAI-format tool definitions
 * @returns {Array} Anthropic-format tool definitions
 */
export function convertToolsToAnthropic(tools) {
  if (!tools?.length) return [];
  return tools.map(tool => ({
    name: tool.function.name,
    description: tool.function.description,
    input_schema: tool.function.parameters,
  }));
}

// ──────────────────────────────────────────────────────────────
//  Streaming: Anthropic Messages API → OpenAI-compatible chunks
// ──────────────────────────────────────────────────────────────

/** Transient HTTP status codes worth retrying */
const RETRYABLE_STATUS = new Set([429, 502, 503, 504, 529]);
const MAX_RETRIES = 3;
const BASE_RETRY_DELAY = 1000;

/** Map Anthropic stop reasons to OpenAI finish reasons */
const STOP_REASON_MAP = {
  end_turn: 'stop',
  tool_use: 'tool_calls',
  max_tokens: 'length',
  stop_sequence: 'stop',
};

/**
 * Sleep with jitter for retry backoff.
 */
function backoffDelay(attempt, signal) {
  const delay = BASE_RETRY_DELAY * Math.pow(2, attempt) * (0.5 + Math.random() * 0.5);
  return new Promise((resolve, reject) => {
    const aborted = () => new DOMException('Aborted during retry backoff', 'AbortError');
    if (signal?.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    // Remove the listener when the wait ends: the build's signal lives for
    // the whole build and every retry would otherwise leave one behind.
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delay);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Stream chat using Anthropic Messages API, yielding OpenAI-compatible chunks.
 *
 * The adapter pattern: this async generator produces the exact same chunk
 * shape that agentLoop.js expects from the OpenAI path, so nothing downstream
 * needs to change.
 *
 * @param {object} endpoint - Provider endpoint config (baseUrl, apiKey, defaultParams)
 * @param {object} params
 * @param {string} params.model - Model ID
 * @param {Array} params.messages - OpenAI-format messages
 * @param {Array} [params.tools] - OpenAI-format tool definitions
 * @param {'auto'|'required'|'none'} [params.toolChoice] - Tool choice strategy
 * @param {AbortSignal} [params.signal] - Cancellation signal
 * @param {number} [params.temperature] - Sampling temperature
 * @param {number} [params.maxTokens] - Resolved per-turn output limit
 * @param {object|null} [params.paramOverrides] - Request-body fields for this
 *   turn (agentLoop turnParams); `thinking` is applied as-is, shim-only
 *   fields only where the endpoint's allowlist admits them.
 * @yields {object} OpenAI-compatible SSE chunks
 */
export async function* streamChatAnthropic(endpoint, {
  model,
  messages,
  tools,
  toolChoice,
  signal,
  temperature,
  maxTokens,
  paramOverrides = null,
}) {
  // Provider label for logs (e.g. "MiniMax" instead of always "Anthropic")
  const providerLabel = endpoint.providerName || 'Anthropic';

  // Convert messages and tools to Anthropic format
  const { system, messages: anthMessages } = convertMessagesToAnthropic(messages);
  const anthTools = convertToolsToAnthropic(tools);

  const body = {
    model,
    messages: anthMessages,
    max_tokens: maxTokens || endpoint.defaultParams?.max_tokens || 16384,
    stream: true,
  };

  // Forward sampler params from provider/model defaultParams. The Anthropic
  // Messages API accepts temperature, top_p, top_k, stop_sequences. Other
  // OpenAI-style fields (presence_penalty, frequency_penalty, n, stream_options)
  // are silently dropped — they have no Anthropic equivalent.
  const dp = endpoint.defaultParams || {};
  for (const k of ['temperature', 'top_p', 'top_k', 'stop_sequences']) {
    if (dp[k] !== undefined) body[k] = dp[k];
  }

  // Thinking control. The native Anthropic Messages API has no
  // `thinking_token_budget` / `chat_template_kwargs` / `reasoning_effort`
  // fields and rejects unknown top-level params with a 400, so these are
  // forwarded ONLY to self-hosted / OpenAI-compatible Anthropic-shim
  // endpoints (in-house MiniMax via SGLang, DeepSeek's /anthropic shim,
  // vLLM). Without this the registry's `enable_thinking: false` for the
  // in-house "Codebase Auto" model never reached the wire — only the
  // hardcoded budget below did — so the model burned minutes per turn on
  // <think> blocks until the build timed out. See providers/registry.js.
  const isNativeAnthropic = endpoint.providerId === 'anthropic';
  const shimParamAllowlist = endpoint.anthropicParamAllowlist
    ?? (isNativeAnthropic ? [] : ['thinking_token_budget', 'chat_template_kwargs', 'reasoning_effort']);
  if (shimParamAllowlist.includes('thinking_token_budget')) {
    // Default budget preserved for the existing default (DeepSeek); the
    // registry can override per-provider.
    body.thinking_token_budget = dp.thinking_token_budget ?? 2000;
  }
  if (shimParamAllowlist.includes('chat_template_kwargs') && dp.chat_template_kwargs !== undefined) {
    body.chat_template_kwargs = dp.chat_template_kwargs;
  }
  if (shimParamAllowlist.includes('reasoning_effort') && dp.reasoning_effort !== undefined) {
    body.reasoning_effort = dp.reasoning_effort;
  }

  // Prompt caching — mark system + tools as ephemeral cache breakpoints.
  // The system prompt is the largest stable prefix across turns (~50KB);
  // caching it drops prefill cost by 60-90% on subsequent turns within
  // the 5-minute cache TTL.
  //
  // The system message itself is split into two cache breakpoints around
  // SYSTEM_PROMPT_DYNAMIC_BOUNDARY: the static prefix (BASE_INSTRUCTIONS)
  // and the dynamic suffix (memory, env, plan, Q&A, follow-up, etc.).
  // When the dynamic suffix differs across builds the static prefix still
  // cache-hits. When it matches, both breakpoints hit (deeper cache).
  //
  // Tool definitions are also stable — cache them as the third breakpoint.
  // Anthropic supports up to 4 breakpoints per request; we use 3.
  // Disable via FEATURE_PROMPT_CACHE=false if you need to debug a cache-
  // coherence issue. See feature-workspace-optimization.md §6.
  const cacheEnabled = flag('FEATURE_PROMPT_CACHE', true);

  if (system) {
    body.system = buildSystemBlocks(system, cacheEnabled);
  }

  if (anthTools.length > 0) {
    if (cacheEnabled) {
      // Mark the last tool as the cache boundary — everything before it
      // (all tool definitions) is cached together.
      const toolsCopy = anthTools.map((t) => ({ ...t }));
      toolsCopy[toolsCopy.length - 1] = {
        ...toolsCopy[toolsCopy.length - 1],
        cache_control: { type: 'ephemeral' },
      };
      body.tools = toolsCopy;
    } else {
      body.tools = anthTools;
    }

    const toolChoiceMap = {
      auto: { type: 'auto' },
      required: { type: 'any' },
      none: { type: 'none' },
    };
    if (toolChoiceMap[toolChoice]) {
      body.tool_choice = toolChoiceMap[toolChoice];
    }
  }

  if (temperature !== undefined) {
    body.temperature = temperature;
  }

  // Extended-thinking control in the Messages API's own shape
  // (`thinking: { type: 'enabled', budget_tokens } | { type: 'disabled' }`).
  // Registry defaults first, then the per-turn overrides from agentLoop's
  // turnParams hook (thinkingPolicy.js), which until 2026-10-03 never reached
  // this adapter: a saturated-D4F build rerouted to DeepSeek thought for
  // 87k characters per turn and took nine minutes to lift the overlay.
  if (dp.thinking !== undefined) body.thinking = dp.thinking;
  if (paramOverrides && typeof paramOverrides === 'object') {
    for (const [key, value] of Object.entries(paramOverrides)) {
      if (key === 'chat_template_kwargs' && value && typeof value === 'object') {
        if (shimParamAllowlist.includes('chat_template_kwargs')) {
          body.chat_template_kwargs = { ...(body.chat_template_kwargs || {}), ...value };
        }
      } else if (key === 'reasoning_effort' || key === 'thinking_token_budget') {
        if (shimParamAllowlist.includes(key)) body[key] = value;
      } else {
        body[key] = value;
      }
    }
  }

  const baseUrl = endpoint.anthropicBaseUrl || endpoint.baseUrl;
  const url = `${baseUrl}/v1/messages`;
  const apiKey = typeof endpoint.apiKey === 'function' ? endpoint.apiKey() : endpoint.apiKey;

  // Auth header: native Anthropic uses x-api-key, others (MiniMax) use Bearer
  const authHeaders = endpoint.authStyle === 'bearer'
    ? { 'Authorization': `Bearer ${apiKey}` }
    : { 'x-api-key': apiKey };

  // Retry loop
  let lastError;
  // Once output reaches the consumer a retry would stream a second full
  // response after the first one's partial text and tool calls.
  let yieldedOutput = false;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let connectTimeout = null;
    if (attempt > 0) {
      log.info(`Retrying ${providerLabel} API call`, { model, attempt, maxRetries: MAX_RETRIES });
      await backoffDelay(attempt - 1, signal);
    }

    try {
      // Per-model connect timeout from the endpoint's StreamOptions
      // (clamped + defaulted by createStreamOptions). Falls back to 5
      // minutes if the caller didn't pass an endpoint.streamOptions
      // bag — preserves existing behaviour for callers that haven't
      // migrated to the unified config yet.
      const streamOpts = endpoint?.streamOptions;
      const timeoutMs = streamOpts?.timeoutMs ?? 300_000;
      connectTimeout = startConnectTimeout(timeoutMs, signal);
      const combinedSignal = connectTimeout.signal;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
          'anthropic-version': '2023-06-01',
          'Accept': 'text/event-stream',
          ...(streamOpts?.headers || {}),
        },
        body: JSON.stringify(body),
        signal: combinedSignal,
      });

      const errBody = response.ok ? '' : await response.text().catch(() => '(no body)');

      // Dead account (billing_error, "credit balance is too low", revoked
      // key): retrying cannot help, so fail over now and open the breaker.
      const exhaustion = response.ok ? null : detectProviderExhaustion(response.status, errBody);
      if (exhaustion) {
        const err = new Error(`${providerLabel} API error ${response.status}: ${errBody}`);
        err.nonRetryable = true;
        err.statusCode = response.status;
        err.providerUnavailable = { reason: exhaustion.reason };
        throw err;
      }

      // Non-retryable error (4xx except 429) — fail immediately, don't retry
      if (!response.ok && !RETRYABLE_STATUS.has(response.status)) {
        const err = new Error(`${providerLabel} API error ${response.status}: ${errBody}`);
        err.nonRetryable = true;
        throw err;
      }

      // Retryable error
      if (!response.ok) {
        lastError = new Error(`${providerLabel} API error ${response.status}: ${errBody}`);
        log.warn(`Transient ${providerLabel} API error`, {
          model, status: response.status, attempt,
          error: errBody.slice(0, 300),
        });
        continue;
      }

      // Success — parse Anthropic SSE and yield OpenAI-compatible chunks
      log.debug(`${providerLabel} streaming started`, { model });
      // Headers are in: the generation itself may legitimately run long.
      connectTimeout.clear();
      for await (const chunk of parseAnthropicStream(response.body, signal, providerLabel, model, streamOpts?.idleTimeoutMs)) {
        if (!yieldedOutput && carriesOutput(chunk)) yieldedOutput = true;
        yield chunk;
      }
      return;

    } catch (err) {
      // A user Stop / build timeout aborts with a custom { code } reason,
      // not an AbortError: check the signal so a stopped build is never
      // retried into continuing.
      if (signal?.aborted) throw err;
      // Mid-stream failure: surface it so the fallback wrapper resets the
      // turn instead of this loop appending a second response.
      if (yieldedOutput) throw err;
      if (err.name === 'AbortError') throw err;
      if (err.nonRetryable) throw err;
      lastError = err;
      log.warn(`${providerLabel} API call failed`, { model, attempt, error: err.message });
    } finally {
      connectTimeout?.clear();
    }
  }

  throw lastError || new Error(`${providerLabel} API call failed after ${MAX_RETRIES} retries`);
}

/**
 * One body read, failed when the server goes silent for idleTimeoutMs. The
 * connect timeout stops at headers, so this is what bounds a stalled body.
 */
function readWithIdleTimeout(reader, idleTimeoutMs) {
  if (!(idleTimeoutMs > 0)) return reader.read();
  let timer;
  const idle = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`SSE stream idle for ${idleTimeoutMs}ms`)), idleTimeoutMs);
  });
  return Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
}

/**
 * Parse Anthropic SSE stream and yield OpenAI-compatible chunks.
 *
 * Anthropic SSE format:
 *   event: message_start
 *   data: {"type":"message_start","message":{...}}
 *
 *   event: content_block_start
 *   data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}
 *
 *   event: content_block_delta
 *   data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}
 *
 *   event: message_delta
 *   data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":42}}
 *
 *   event: message_stop
 *   data: {"type":"message_stop"}
 *
 * We map each relevant event to an OpenAI chunk shape.
 */
async function* parseAnthropicStream(body, signal, providerLabel = 'Anthropic', model = 'unknown', idleTimeoutMs = 60_000) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  // State tracking
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheCreationTokens = 0;  // tokens just written to the ephemeral cache
  let cacheReadTokens = 0;      // tokens served from the ephemeral cache
  let currentBlockIdx = -1;
  let toolBlockIndex = -1;  // Tracks which tool_call index we're on for OpenAI format

  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Stream aborted', 'AbortError');
      }

      const { done, value } = await readWithIdleTimeout(reader, idleTimeoutMs);
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();

        // Skip event: lines and empty lines
        if (!trimmed || trimmed.startsWith('event:')) continue;
        if (!trimmed.startsWith('data:')) continue;

        const data = trimmed.slice(5).trim();
        if (!data) continue;

        let evt;
        try {
          evt = JSON.parse(data);
        } catch {
          log.debug('Anthropic SSE parse skip', { data: data.slice(0, 200) });
          continue;
        }

        switch (evt.type) {
          case 'message_start': {
            if (evt.message?.usage) {
              const u = evt.message.usage;
              inputTokens = u.input_tokens || 0;
              // Cache fields are billed (writes at 1.25x input, reads at the
              // cached rate); message_delta may restate them later.
              const cacheCreate = u.cache_creation_input_tokens || 0;
              const cacheRead = u.cache_read_input_tokens || 0;
              cacheCreationTokens = cacheCreate;
              cacheReadTokens = cacheRead;
              if (cacheCreate || cacheRead) {
                log.info('prompt-cache usage', {
                  providerLabel,
                  model,
                  cacheCreationTokens: cacheCreate,
                  cacheReadTokens: cacheRead,
                  freshInputTokens: inputTokens,
                });
              }
            }
            break;
          }

          case 'content_block_start': {
            const idx = evt.index ?? 0;
            currentBlockIdx = idx;

            if (evt.content_block?.type === 'tool_use') {
              toolBlockIndex++;
              // Yield tool_call start with id and name
              yield {
                choices: [{
                  index: 0,
                  delta: {
                    tool_calls: [{
                      index: toolBlockIndex,
                      id: evt.content_block.id,
                      type: 'function',
                      function: {
                        name: evt.content_block.name,
                        arguments: '',
                      },
                    }],
                  },
                }],
              };
            }
            break;
          }

          case 'content_block_delta': {
            if (!evt.delta) break;

            switch (evt.delta.type) {
              case 'text_delta': {
                if (evt.delta.text) {
                  yield {
                    choices: [{
                      index: 0,
                      delta: { content: evt.delta.text },
                    }],
                  };
                }
                break;
              }

              case 'input_json_delta': {
                if (evt.delta.partial_json) {
                  yield {
                    choices: [{
                      index: 0,
                      delta: {
                        tool_calls: [{
                          index: toolBlockIndex,
                          function: {
                            arguments: evt.delta.partial_json,
                          },
                        }],
                      },
                    }],
                  };
                }
                break;
              }

              case 'thinking_delta':
                // Yield as reasoning_content so agentLoop captures it for
                // round-tripping. DeepSeek's anthropic endpoint requires
                // thinking blocks passed back in conversation history.
                if (evt.delta.thinking) {
                  yield {
                    choices: [{
                      index: 0,
                      delta: { reasoning_content: evt.delta.thinking },
                    }],
                  };
                }
                break;
            }
            break;
          }

          case 'message_delta': {
            if (evt.usage) {
              outputTokens = evt.usage.output_tokens || 0;
              // message_start carries cache-create / cache-read; message_delta
              // may restate them. Keep the latest for downstream telemetry.
              if (evt.usage.cache_creation_input_tokens !== undefined) {
                cacheCreationTokens = evt.usage.cache_creation_input_tokens;
              }
              if (evt.usage.cache_read_input_tokens !== undefined) {
                cacheReadTokens = evt.usage.cache_read_input_tokens;
              }
            }

            const stopReason = evt.delta?.stop_reason;
            if (stopReason) {
              // Yield finish_reason
              yield {
                choices: [{
                  index: 0,
                  delta: {},
                  finish_reason: STOP_REASON_MAP[stopReason] || 'stop',
                }],
              };

              // Yield usage (OpenAI-compatible format + cache fields for
              // our billing pipeline — downstream code tolerates extras).
              yield {
                usage: {
                  prompt_tokens: inputTokens,
                  completion_tokens: outputTokens,
                  total_tokens: inputTokens + outputTokens,
                  cache_creation_input_tokens: cacheCreationTokens,
                  cache_read_input_tokens: cacheReadTokens,
                },
              };
            }
            break;
          }

          case 'message_stop': {
            return; // Stream complete
          }

          case 'error': {
            const errMsg = evt.error?.message || data;
            throw new Error(`Anthropic stream error: ${errMsg}`);
          }
        }
      }
    }
  } finally {
    // An errored body rejects cancel(); never leave that unhandled.
    reader.cancel().catch(() => {});
  }
}
