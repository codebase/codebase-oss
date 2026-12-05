/**
 * Chat Completions Provider Client
 *
 * Unified client for calling /v1/chat/completions on any OpenAI-compatible
 * endpoint. No proxy, no protocol translation — direct HTTP.
 *
 * All provider config (URLs, keys, params) comes from the central registry
 * in providers/registry.js. This file only handles the HTTP/streaming logic.
 *
 * Supports: vLLM, Z.AI, Groq, OpenAI, Google, Anthropic, MiniMax.
 *
 * Features over Codex:
 *   - Speaks Chat Completions natively (every provider supports it)
 *   - Exponential backoff retry for transient errors (429, 502, 503)
 */

import { createHash } from 'node:crypto';
import { createLogger } from '../lib/logger.js';
import { parseSSEStream } from './streamParser.js';
import { streamChatAnthropic } from './anthropicProvider.js';
import { getProviderEndpoint, getProviderFallbacks, PROVIDERS, PROVIDER_FALLBACKS, resolveMaxOutputTokens } from '../providers/registry.js';
import { carriesOutput, streamChatWithFallback } from './providerFallback.js';
import { classifyProviderError, detectProviderExhaustion } from './providerErrors.js';
import { isProviderUnavailable, markProviderUnavailable } from '../providers/providerAvailability.js';
import { parseRetryAfterMs, startConnectTimeout } from './streamOptions.js';
import { SYSTEM_PROMPT_ALL_BOUNDARIES_RX } from './prompts/system.js';
import { recordProviderError } from '../services/providerHealthMonitor.js';

const log = createLogger('AgentProvider');

/** Transient HTTP status codes that are worth retrying */
const RETRYABLE_STATUS = new Set([429, 502, 503, 504, 529]);

/**
 * In-house tunneled origins. A 502/503/504 from these means the GPU host or
 * its model server is DOWN (Cloudflare bad-gateway), not "busy — retry later".
 * Retrying a dead origin while honoring Cloudflare's Retry-After: 60 burned
 * 4×60s per call during the 2026-06 outage before failing over, even though
 * the fallback chain (other in-house host → Fireworks) would have answered
 * instantly. For these providers, infrastructure 5xx fails over immediately;
 * 429 (genuine backpressure) still retries.
 */
const IN_HOUSE_FAIL_FAST = new Set(['codebase', 'codebase-qwen']);
const INFRA_5XX = new Set([502, 503, 504, 530]);

/** Cap honored Retry-After hints — this is an interactive product; waiting
 *  out a 60s cooldown ×4 attempts reads as a hang. Long cooldowns are what
 *  the fallback chain is for. */
const MAX_RETRY_AFTER_MS = 8_000;

/** Max retry attempts for transient failures */
const MAX_RETRIES = 3;

/** Base delay for exponential backoff (ms) */
const BASE_RETRY_DELAY = 1000;

/**
 * Remove Codebase-only message metadata before an OpenAI-compatible request.
 * Our in-house Qwen endpoint is the one exception: Qwen3.8 benefits from
 * completed reasoning being preserved across tool turns and accepts it under
 * the `reasoning` field. Other providers remain spec-clean.
 */
export function sanitizeOpenAIMessageMetadata(message, providerId) {
  const preserveQwenReasoning = providerId === 'codebase-qwen'
    && message?.role === 'assistant';
  const reasoning = preserveQwenReasoning
    ? message.reasoning ?? message.reasoning_content
    : undefined;
  const details = providerId === 'openrouter' && message?.role === 'assistant'
    && Array.isArray(message.reasoning_details) ? message.reasoning_details : undefined;
  const dropFields = new Set(['_governor', 'reasoning_content', 'reasoning', 'reasoning_details']);
  const needsSanitizing = reasoning !== undefined
    || Object.keys(message).some((key) => key.startsWith('_') || dropFields.has(key));

  if (!needsSanitizing) return message;

  const clean = {};
  for (const key of Object.keys(message)) {
    if (key.startsWith('_') || dropFields.has(key)) continue;
    clean[key] = message[key];
  }
  if (typeof reasoning === 'string' && reasoning.trim()) {
    clean.reasoning = reasoning;
  }
  if (details?.length) clean.reasoning_details = details;
  return clean;
}

/**
 * Some OpenAI-compatible chat templates accept exactly one system message,
 * and only at index zero. Compaction summaries are intentionally represented
 * as later system messages, so merge those messages at the provider boundary
 * without changing the conversation stored by the agent.
 */
export function coalesceLeadingSystemMessage(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const systemMessages = messages.filter((message) => message?.role === 'system');
  if (systemMessages.length === 0) return messages.slice();
  if (systemMessages.length === 1 && messages[0] === systemMessages[0]) return messages.slice();

  const content = systemMessages
    .map((message) => typeof message.content === 'string'
      ? message.content
      : JSON.stringify(message.content ?? ''))
    .filter(Boolean)
    .join('\n\n---\n\n');
  const first = systemMessages[0];
  return [
    { ...first, content },
    ...messages.filter((message) => message?.role !== 'system'),
  ];
}

/**
 * Sleep with jitter for retry backoff.
 * @param {number} attempt - 0-indexed attempt number
 * @param {AbortSignal} [signal]
 */
function backoffDelay(attempt, signal, { explicitMs, maxMs } = {}) {
  // Prefer a provider-supplied Retry-After hint (clamped to maxMs) over
  // synthetic exponential backoff — retrying inside a stated cooldown just
  // burns attempts and hammers the fallback.
  const synthetic = BASE_RETRY_DELAY * Math.pow(2, attempt) * (0.5 + Math.random() * 0.5);
  const delay = (typeof explicitMs === 'number' && explicitMs >= 0)
    ? Math.min(explicitMs, maxMs ?? explicitMs)
    : synthetic;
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
 * Create a provider client for the given provider ID.
 *
 * Reads all config (base URL, API key, protocol, default params) from the
 * central registry. No hardcoded URLs or keys in this file.
 *
 * @param {string} providerId - One of the provider IDs in the registry
 * @returns {object} Provider client with streamChat() method
 */
/** Per-turn body overrides (see streamChat); mutates and returns `body`. */
export function applyParamOverrides(body, paramOverrides) {
  if (!paramOverrides || typeof paramOverrides !== 'object') return body;
  for (const [key, value] of Object.entries(paramOverrides)) {
    if (key === 'chat_template_kwargs' && value && typeof value === 'object') {
      body.chat_template_kwargs = { ...(body.chat_template_kwargs || {}), ...value };
    } else {
      body[key] = value;
    }
  }
  return body;
}

export function createProviderClient(providerId) {
  const endpoint = getProviderEndpoint(providerId);
  if (!endpoint) {
    throw new Error(`Unknown provider: ${providerId}. Available: ${Object.keys(PROVIDERS).join(', ')}`);
  }

  const { apiKey, baseUrl, protocol, defaultParams } = endpoint;
  if (!apiKey) {
    throw new Error(`No API key configured for provider ${providerId}`);
  }

  return {
    providerId,
    baseUrl,

    /**
     * Call /chat/completions with streaming. Returns an async iterable of SSE chunks.
     *
     * @param {object} params
     * @param {string} params.model - Model ID
     * @param {Array} params.messages - Chat messages array
     * @param {Array} [params.tools] - Tool definitions
     * @param {string} [params.toolChoice='auto'] - Tool choice strategy
     * @param {AbortSignal} [params.signal] - Cancellation signal
     * @param {number} [params.temperature] - Sampling temperature
     * @param {string} [params.sessionId] - Server-owned session, hashed for OpenRouter affinity
     * @param {object} [params.paramOverrides] - Request-body fields for this
     *   turn only (agentLoop `turnParams`); `chat_template_kwargs` merges
     *   over the endpoint default so one flag can flip without dropping the rest.
     *   OpenAI protocol only — the Anthropic adapter has no such knobs.
     * @returns {AsyncGenerator<object>} SSE chunk objects
     */
    async *streamChat({ model, messages, tools, toolChoice = 'auto', signal, temperature, maxTokens, sessionId, paramOverrides = null }) {
      // Per-model defaultParams override provider-level defaults. Re-fetch
      // the endpoint with the model id so e.g. cerebras/llama3.1-8b can
      // use temp 0.6 while cerebras/zai-glm-4.7 uses temp 0.6/top_p 0.95
      // and cerebras/gpt-oss-120b uses neither, all from the same provider.
      const perCallEndpoint = getProviderEndpoint(providerId, model) || endpoint;
      const perCallDefaults = perCallEndpoint.defaultParams || defaultParams;

      // Anthropic protocol dispatch — adapter yields OpenAI-compatible chunks
      if (protocol === 'anthropic') {
        yield* streamChatAnthropic(perCallEndpoint, {
          model,
          messages,
          tools,
          toolChoice,
          signal,
          temperature,
          maxTokens: resolveMaxOutputTokens(perCallEndpoint, model, maxTokens),
          paramOverrides,
        });
        return;
      }

      // OpenAI Chat Completions path
      // Sanitize messages: some providers (Qwen, DeepSeek) reject non-string content
      // on system/user messages. Ensure content is always a string or null.
      // Also strip the SYSTEM_PROMPT cache-boundary sentinels — they are
      // meaningful only to the Anthropic adapter (cache_control split); on
      // OpenAI-compatible endpoints they would be wasted tokens with no
      // caching effect. Both the dynamic and scaffold sentinels are removed
      // in a single pass via SYSTEM_PROMPT_ALL_BOUNDARIES_RX.
      //
      // Per OpenAI spec, `tool_calls[*].function.arguments` MUST be a JSON
      // string, not an object. vLLM (and any spec-strict server) returns a
      // 400 on the whole request if even one tool call in history has an
      // object there — one malformed call kills the entire turn. Guarantee
      // stringification here so callers can stay sloppy.
      const sanitizedMessages = messages.map(msg => {
        let out = msg;
        if (msg.role === 'system' && typeof msg.content === 'string') {
          const stripped = msg.content.replace(SYSTEM_PROMPT_ALL_BOUNDARIES_RX, '\n\n---\n\n');
          if (stripped !== msg.content) {
            out = { ...out, content: stripped };
          }
        }
        if (msg.content && typeof msg.content === 'object' && !Array.isArray(msg.content)) {
          // Object content on system/user role — stringify it
          log.warn('Non-string content detected, sanitizing', { role: msg.role, contentType: typeof msg.content });
          out = { ...out, content: JSON.stringify(msg.content) };
        }
        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          let mutated = false;
          const normalized = msg.tool_calls.map((tc) => {
            const args = tc?.function?.arguments;
            // Detect malformed JSON in tool_call args BEFORE forwarding to the
            // provider. A prior turn's drop bug can leave history with args
            // like `{` — re-sending that to vLLM trips a 400 ("Unterminated
            // string"), failing the entire turn instead of just the bad
            // call. Replace malformed args with `{}` so the turn proceeds.
            if (typeof args === 'string') {
              if (!args.trim()) {
                mutated = true;
                return { ...tc, function: { ...tc.function, arguments: '{}' } };
              }
              try {
                JSON.parse(args);
                return tc;
              } catch {
                mutated = true;
                log.warn('tool_calls.arguments was malformed JSON, replacing with {}', {
                  role: msg.role, name: tc?.function?.name, snippet: args.slice(0, 50),
                });
                return { ...tc, function: { ...tc.function, arguments: '{}' } };
              }
            }
            mutated = true;
            log.warn('tool_calls.arguments was not a string, stringifying', {
              role: msg.role,
              name: tc?.function?.name,
              argsType: args === null ? 'null' : typeof args,
            });
            return {
              ...tc,
              function: {
                ...tc.function,
                arguments: args == null ? '{}' : JSON.stringify(args),
              },
            };
          });
          if (mutated) out = { ...out, tool_calls: normalized };
        }
        // Strip internal-only fields that are NOT part of the OpenAI chat
        // completions spec. These leak from our agent loop into the wire
        // payload and get rejected by spec-strict providers (Cerebras, GLM,
        // others) with 400 errors that cascade through the fallback chain:
        //   - `_governor`: our governor's nudge tag (user messages)
        //   - `reasoning_content`/`reasoning`: round-tripped thinking that
        //     in-house vLLM accepts but most other providers reject
        //   - `_*`: any other underscore-prefixed internal field
        return sanitizeOpenAIMessageMetadata(out, providerId);
      });

      // Per-provider opt-out from SSE streaming. Some vLLM-served models
      // (qwen27b right now) have a streaming-specific parser bug that
      // drops `tool_calls.arguments` deltas mid-args even though the
      // non-streaming response returns the full call cleanly. Setting
      // `nonStreaming: true` in the provider's defaultParams flips this
      // call to a single POST with `stream: false`, then yields ONE
      // synthetic delta chunk so the agent loop's stream consumer
      // doesn't need to know the difference. UX cost: no live thinking
      // tokens in the narrator panel during this turn.
      const nonStreaming = !!perCallDefaults?.nonStreaming;
      const supportsRequired = perCallDefaults?.supportsRequiredToolChoice !== false;
      const supportsParallel = perCallDefaults?.supportsParallelToolCalls !== false;
      const singleLeadingSystemMessage = perCallDefaults?.singleLeadingSystemMessage === true;
      // thinking_token_budget is a non-standard param only some in-house
      // reasoning models (SGLang MiniMax/MiMo) accept. Opt-in per provider via
      // defaultParams.thinkingTokenBudget — sending it blindly makes the
      // vLLM-served d4f return EMPTY output and makes Cerebras 400.
      const thinkingTokenBudget = perCallDefaults?.thinkingTokenBudget;
      const bodyDefaults = { ...perCallDefaults };
      // Strip non-spec / internal control fields before forwarding upstream.
      delete bodyDefaults.nonStreaming;
      delete bodyDefaults.supportsRequiredToolChoice;
      delete bodyDefaults.supportsParallelToolCalls;
      delete bodyDefaults.thinkingTokenBudget;
      delete bodyDefaults.singleLeadingSystemMessage;

      const wireMessages = singleLeadingSystemMessage
        ? coalesceLeadingSystemMessage(sanitizedMessages)
        : sanitizedMessages;

      const body = {
        model,
        messages: wireMessages,
        stream: !nonStreaming,
        ...(nonStreaming ? {} : { stream_options: { include_usage: true } }),
        ...bodyDefaults,
      };

      if (tools?.length) {
        body.tools = tools;
        // Some vLLM tool-call parsers (qwen3_coder among them) explicitly
        // do not support `tool_choice: "required"` and silently emit
        // empty tool_calls when asked for it. The provider config can
        // flag this via `supportsRequiredToolChoice: false`, and we
        // downgrade required→auto here so the model still gets to call
        // tools — just without the forcing. Verified by inspecting the
        // parser source on the inference engine side.
        body.tool_choice = (!supportsRequired && toolChoice === 'required')
          ? 'auto'
          : toolChoice;
        if (supportsParallel) body.parallel_tool_calls = true;
      }

      if (temperature !== undefined) {
        body.temperature = temperature;
      }

      // Single source of truth for the output cap (registry.resolveMaxOutputTokens):
      // per-call override (loop escalation) > endpoint default > global floor.
      // Set explicitly so a provider that omits max_tokens can't silently fall
      // back to a low cap and reintroduce mid-tool-call truncation.
      body.max_tokens = resolveMaxOutputTokens(perCallEndpoint, model, maxTokens);

      if (thinkingTokenBudget != null) {
        body.thinking_token_budget = thinkingTokenBudget;
      }

      applyParamOverrides(body, paramOverrides);
      if (providerId === 'openrouter') {
        // Keep exact model, privacy and spending policy authoritative even
        // when the agent overrides turn-level sampling/output parameters.
        if (!perCallDefaults.provider?.max_price) throw new Error('Unregistered OpenRouter model');
        body.model = model;
        body.provider = structuredClone(perCallDefaults.provider);
        delete body.models;
        delete body.session_id;
        delete body.prompt_cache_key;
        if (typeof sessionId === 'string' && sessionId.length > 0) {
          body.session_id = `cb-${createHash('sha256').update(sessionId).digest('hex')}`;
        }
        if (!supportsParallel) delete body.parallel_tool_calls;
      }

      const url = `${baseUrl}/chat/completions`;

      // Retry loop for transient failures
      let lastError;
      let retryAfterMs = null; // provider Retry-After hint from the last response
      // Once output reaches the consumer a retry would stream a second full
      // response after the first one's partial text and tool calls.
      let yieldedOutput = false;
      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        let connectTimeout = null;
        if (attempt > 0) {
          log.info('Retrying API call', { providerId, model, attempt, maxRetries: MAX_RETRIES, retryAfterMs });
          await backoffDelay(attempt - 1, signal, {
            explicitMs: retryAfterMs,
            maxMs: perCallEndpoint.streamOptions?.maxRetryDelayMs,
          });
          retryAfterMs = null;
        }

        try {
          // Pull the connect timeout from the per-model StreamOptions
          // (clamped to a safe range by createStreamOptions). The signal
          // is combined with the caller's cancellation signal so either
          // a model-side timeout OR a client disconnect aborts the fetch.
          const streamOpts = perCallEndpoint.streamOptions;
          connectTimeout = startConnectTimeout(streamOpts.timeoutMs, signal);
          const combinedSignal = connectTimeout.signal;
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey}`,
              ...streamOpts.headers,
            },
            body: JSON.stringify(body),
            signal: combinedSignal,
          });

          // Auth failure on an in-house endpoint means our routing credential
          // is stale, not that the user's request is invalid. Mark only that
          // case retryable so Codebase Auto can move to a configured fallback.
          // Third-party 401/403 responses still surface immediately.
          // A dead account (expired plan, empty balance, revoked key) answers
          // the same way on every retry — Zhipu sends its expired-plan notice
          // as a 429. Fail over now and let the breaker keep it out of later
          // turns, instead of burning ~8 s of backoff per turn.
          const errBody = response.ok ? '' : await response.text().catch(() => '(no body)');
          const exhaustion = response.ok ? null : detectProviderExhaustion(response.status, errBody, {
            credentialsCount: !IN_HOUSE_FAIL_FAST.has(providerId),
          });
          if (exhaustion) {
            log.warn('Provider account unavailable — failing over without retry', {
              providerId, model, status: response.status, reason: exhaustion.reason,
              error: errBody.slice(0, 300),
            });
            throw providerUnavailableError(
              `${providerId} API error ${response.status}: ${errBody}`,
              response.status,
              exhaustion.reason,
            );
          }

          if (!response.ok && !RETRYABLE_STATUS.has(response.status)) {
            const inHouseAuthFailure = IN_HOUSE_FAIL_FAST.has(providerId)
              && (response.status === 401 || response.status === 403);
            throw new ProviderError(
              `${providerId} API error ${response.status}: ${errBody}`,
              response.status,
              inHouseAuthFailure,
            );
          }

          // In-house origin returning an infrastructure 5xx: the host is down,
          // not busy. Throw retryable so the FALLBACK chain engages now instead
          // of burning attempts (and Retry-After cooldowns) on a dead tunnel.
          if (!response.ok && IN_HOUSE_FAIL_FAST.has(providerId) && INFRA_5XX.has(response.status)) {
            log.warn('In-house origin down — failing over immediately', {
              providerId, model, status: response.status,
            });
            throw new ProviderError(
              `${providerId} API error ${response.status}: ${errBody.slice(0, 300)}`,
              response.status,
              true,
            );
          }

          // Retryable error — try again
          if (!response.ok) {
            const hinted = parseRetryAfterMs(response.headers);
            retryAfterMs = typeof hinted === 'number' ? Math.min(hinted, MAX_RETRY_AFTER_MS) : null;
            lastError = new ProviderError(
              `${providerId} API error ${response.status}: ${errBody}`,
              response.status,
              true,
            );
            log.warn('Transient API error', {
              providerId, model, status: response.status, attempt,
              retryAfterMs,
              error: errBody.slice(0, 300),
            });
            continue;
          }

          // Success — non-streaming path: read the full JSON body and
          // synthesize a single delta-shaped chunk so the agent loop's
          // for-await consumer doesn't need to know we bypassed SSE.
          if (nonStreaming) {
            const data = await response.json();
            const choice = data.choices?.[0];
            const message = choice?.message || {};
            // Convert non-stream `message` shape → stream `delta` shape.
            // The agent loop reads: delta.role, delta.content, delta.reasoning,
            // delta.reasoning_content, delta.tool_calls (with .function.name
            // and .function.arguments as strings).
            const delta = {};
            if (message.role) delta.role = message.role;
            if (message.content) delta.content = message.content;
            if (message.reasoning) delta.reasoning = message.reasoning;
            if (message.reasoning_content) delta.reasoning_content = message.reasoning_content;
            if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
              delta.tool_calls = message.tool_calls.map((tc, idx) => ({
                index: idx,
                id: tc.id || `call_${idx}`,
                type: tc.type || 'function',
                function: {
                  name: tc.function?.name || '',
                  arguments: typeof tc.function?.arguments === 'string'
                    ? tc.function.arguments
                    : JSON.stringify(tc.function?.arguments ?? {}),
                },
              }));
            }
            // Single content/tool-call chunk, then a finish_reason chunk,
            // then a usage chunk — matches the SSE wire ordering closely
            // enough that downstream code (agentLoop) treats it identically.
            yield { choices: [{ index: 0, delta, finish_reason: null }] };
            yield { choices: [{ index: 0, delta: {}, finish_reason: choice?.finish_reason || 'stop' }] };
            if (data.usage) yield { choices: [], usage: data.usage };
            log.debug('Non-streaming response received', {
              providerId, model,
              completionTokens: data.usage?.completion_tokens,
              toolCalls: message.tool_calls?.length || 0,
              finishReason: choice?.finish_reason,
            });
            return;
          }

          // Success — parse SSE stream. idle-timeout comes from the
          // per-model StreamOptions so slow vs fast models can tune
          // independently.
          log.debug('Streaming response started', { providerId, model });
          // Headers are in: the generation itself may legitimately run long,
          // and a stalled body is caught by idleTimeoutMs.
          connectTimeout.clear();
          for await (const chunk of parseSSEStream(response.body, {
            signal,
            idleTimeoutMs: perCallEndpoint.streamOptions.idleTimeoutMs,
          })) {
            if (!yieldedOutput && carriesOutput(chunk)) yieldedOutput = true;
            yield chunk;
          }
          return; // Done — no more retries needed

        } catch (err) {
          // Mid-stream failure: surface it so the fallback wrapper resets the
          // turn instead of this loop appending a second response.
          if (yieldedOutput) throw err;
          // Cancellation (user stop / build/idle timeout) aborts the signal with
          // a custom { code, message } reason — NOT a DOMException — so err.name
          // isn't 'AbortError'. Check the signal directly so a stopped build is
          // never retried into continuing.
          if (signal?.aborted) throw err;
          // AbortError — don't retry, propagate immediately
          if (err.name === 'AbortError') throw err;

          // ProviderError (non-retryable) — propagate immediately
          if (err instanceof ProviderError && !err.retryable) throw err;
          // In-house tunnel/auth failures are fallback signals, not reasons to
          // retry the same dead origin with backoff. Let the outer orchestrator
          // move to the next configured provider immediately.
          if (err instanceof ProviderError
            && IN_HOUSE_FAIL_FAST.has(providerId)
            && (INFRA_5XX.has(err.statusCode) || err.statusCode === 401 || err.statusCode === 403)) {
            throw err;
          }

          // Network errors or retryable ProviderErrors — retry
          lastError = err;
          log.warn('API call failed', {
            providerId, model, attempt,
            error: err.message,
          });
        } finally {
          connectTimeout?.clear();
        }
      }

      // All retries exhausted
      throw lastError || new Error(`${providerId} API call failed after ${MAX_RETRIES} retries`);
    },
  };
}

/**
 * Create a provider client with automatic fallback to other providers on
 * transient failures. Falls through the PROVIDER_FALLBACKS chain before
 * giving up. When a failure occurs mid-stream the fallback receives a
 * resume context containing the already-streamed assistant text — see
 * providerFallback.js.
 *
 * @param {string} providerId - Primary provider ID
 * @returns {object} Provider client with streamChat() that tries fallbacks on failure
 */
/**
 * Passive health bookkeeping for one failed provider call: feed the health
 * monitor, and open the availability breaker when the account itself is dead.
 */
export function noteProviderFailure({ provider, model, error }) {
  if (!provider) return;
  const classified = classifyProviderError(error, { provider, model });
  recordProviderError(provider, {
    category: classified.category,
    detail: classified.privateDetail,
  });
  if (error?.providerUnavailable) {
    markProviderUnavailable(provider, {
      model,
      reason: error.providerUnavailable.reason,
      detail: classified.privateDetail,
    });
  }
}

export function createProviderClientWithFallback(providerId, options = {}) {
  const primary = createProviderClient(providerId);
  const fallbackDefs = PROVIDER_FALLBACKS[providerId] || [];

  const buildFallbackClients = (defs) => defs.flatMap((fb) => {
    try {
      const client = createProviderClient(fb.provider);
      return [{
        provider: fb.provider,
        model: fb.model,
        streamChat: (params) => client.streamChat(params),
      }];
    } catch (err) {
      if (String(err?.message || '').startsWith('No API key configured for provider ')) {
        log.warn('Skipping unconfigured fallback provider', {
          providerId,
          fallbackProvider: fb.provider,
        });
        return [];
      }
      throw err;
    }
  });
  const fallbackClients = buildFallbackClients(fallbackDefs);
  const modelClients = new Map();

  return {
    ...primary,
    streamChat(params) {
      if (!modelClients.has(params.model)) {
        const defs = getProviderFallbacks(providerId, params.model);
        modelClients.set(params.model, defs === fallbackDefs ? fallbackClients : buildFallbackClients(defs));
      }
      const callerOnProviderError = options.onProviderError;
      return streamChatWithFallback(params, primary, modelClients.get(params.model), {
        ...options,
        primaryProvider: providerId,
        isProviderUnavailable,
        onProviderError: ({ provider, model, error }) => {
          noteProviderFailure({ provider, model, error });
          callerOnProviderError?.({ provider, model, error });
        },
      });
    },
  };
}

/**
 * Custom error class for provider-specific errors.
 */
export class ProviderError extends Error {
  constructor(message, statusCode, retryable = false) {
    super(message);
    this.name = 'ProviderError';
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

/**
 * A provider whose account cannot serve requests right now. Not retryable on
 * the same provider; `providerUnavailable` tells the fallback orchestrator to
 * switch immediately and the client wrapper to open the breaker.
 */
function providerUnavailableError(message, statusCode, reason) {
  const err = new ProviderError(message, statusCode, false);
  err.providerUnavailable = { reason };
  return err;
}
