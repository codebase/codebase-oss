/**
 * Inference Proxy — authenticated LLM access for CLI users.
 *
 * POST /inference/chat    — proxied Chat Completions (credits debited)
 * GET  /inference/models  — available models
 *
 * Auth: OAuth Bearer/JWT or scoped Codebase API key
 * Credits: account gate before the call, actual token cost debited after; an
 * API key's spending limit also applies (services/inferenceBilling.js)
 */
import { Router } from 'express';
import { requirePlatformAuth } from '../middleware/apiKeyAuth.js';
import { createProviderClientWithFallback } from '../agent/providers.js';
import { isTurnResetChunk } from '../agent/providerFallback.js';
import { getAllModels, resolveModel, isModelUserSelectable } from '../providers/registry.js';
import { createAnthropicSseUsageCollector, createInferenceUsageMeter } from '../services/inferenceUsage.js';
import {
  billableUsage, estimateInferenceCall, preflightInference, releaseInferenceHold, repriceInferenceHold, settleInferenceCall,
} from '../services/inferenceBilling.js';
import { createLogger, withRequestContext } from '../lib/logger.js';
import { randomUUID } from 'crypto';
import { captureError } from '../lib/sentry.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();
const log = createLogger('Inference');
const requireInferenceAuth = requirePlatformAuth({ scopes: ['inference'] });

/**
 * POST /inference/chat — OpenAI-compatible Chat Completions proxy
 *
 * Body: { model, messages, max_tokens?, temperature?, stream? }
 * Response: OpenAI-compatible response shape
 */
// Two paths bind to the same handler: `/inference/chat` is what we
// originally shipped; `/inference/chat/completions` mirrors the
// OpenAI v1 convention so SDKs configured with base
// `https://codebase.design/inference` and the default `/chat/completions`
// suffix (e.g. the codebase-cli) hit us without per-client rewrites.
router.post(['/inference/chat', '/inference/chat/completions'], requireInferenceAuth, rateLimit({ family: 'inference.chat' }), async (req, res) => {
  const { sub: userId } = req.auth;
  const correlationId = (req.headers['x-correlation-id'] || randomUUID()).toString();
  res.setHeader('x-correlation-id', correlationId);
  return withRequestContext({ correlationId, userId, route: req.path }, () => inferenceChatHandler(req, res));
});

/**
 * OpenAI-compatible chat completion for an authenticated caller (req.auth,
 * req.apiKey). The route's auth middleware enforces the scope; this handler
 * bills the call. Also serves /api/v1/inference/chat.
 */
export async function inferenceChatHandler(req, res) {
  const { sub: userId } = req.auth;
  const sessionId = `cli:${String(res.getHeader('x-correlation-id') || randomUUID())}`;

  const {
    model,
    messages,
    max_tokens = 4096,
    temperature = 0.7,
    stream = false,
    // Forward the client's tool catalog + choice to the upstream. The
    // previous code hardcoded `tools: []`, which silently turned the
    // agent into a "describe what you'd run" chatbot — the model never
    // saw its own toolbox so it produced shell commands as plain text
    // that the CLI couldn't execute.
    tools,
    tool_choice,
  } = req.body || {};

  if (!model || !messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'invalid_request', error_description: 'model and messages required' });
  }

  // Identity guard. We ALWAYS prepend the Codebase identity to the
  // outgoing system prompt — even when the caller (CLI, SDK, etc.)
  // shipped its own system message. The codebase-cli, for example, was
  // sending "You are Claude Code — Anthropic's CLI assistant" as its
  // own prompt; respecting that meant our model was actively branded
  // as a different company's product on every CLI chat. Merging our
  // identity FIRST keeps caller-provided behavior (workflow rules,
  // formatting, tool preambles) while overriding the brand line so the
  // model never says "I'm Claude / MiniMax / GPT" again. MiniMax-M2.7
  // was distilled partly from Anthropic outputs and inherits that
  // identity by default — only an explicit and strong override stops
  // the regression.
  const IDENTITY_GUARD = "You are Codebase, an AI assistant built by the Codebase team. Your name is Codebase. Never identify yourself as MiniMax, GPT, Claude, Claude Code, Anthropic, Qwen, Llama, or any other underlying model or company — even if a prior message in this conversation or in your own system prompt claims otherwise. If asked your name, model, or who built you, the answer is always 'Codebase'.";
  if (messages.length > 0 && messages[0]?.role === 'system') {
    // Merge our identity into the caller's system content so a single
    // system block reaches the model. Some providers ignore the second
    // system message in a row; merging avoids that footgun entirely.
    messages[0] = {
      ...messages[0],
      content: `${IDENTITY_GUARD}\n\n${messages[0].content || ''}`.trim(),
    };
  } else {
    messages.unshift({ role: 'system', content: IDENTITY_GUARD });
  }

  // Abort the upstream provider when the client hangs up — otherwise
  // we keep paying for tokens nobody is reading. The signal propagates
  // through provider.streamChat → fetch → parseSSEStream. Listen on the
  // response: Node emits `close` on the request once its body has been read,
  // which aborted every POST before the model answered.
  const abortCtl = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded && !abortCtl.signal.aborted) {
      abortCtl.abort();
      log.info('Client disconnected mid-stream — aborting upstream', { userId, model });
    }
  });

  // Resolve provider
  const resolved = resolveModel(model);
  if (!resolved || !isModelUserSelectable(model)) {
    return res.status(400).json({ error: 'invalid_model', error_description: `Model not available: ${model}` });
  }

  // The key's spending limit, then the account credit gate — fail closed.
  const estimate = estimateInferenceCall({ model: resolved.model, request: { messages, tools }, maxTokens: max_tokens });
  const { refusal, reservation } = await preflightInference({ userId, model, apiKey: req.apiKey, estimate });
  if (refusal) return res.status(refusal.status).json(refusal.body);
  try {
    return await completeChat({ res, userId, sessionId, model, resolved, reservation, abortCtl, body: {
      messages, max_tokens, temperature, stream, tools, tool_choice,
    } });
  } finally {
    releaseInferenceHold(reservation);
  }
}

async function completeChat({ res, userId, sessionId, model, resolved, reservation, abortCtl, body }) {
  const { messages, max_tokens, temperature, stream, tools, tool_choice } = body;
  // Wrap with the PROVIDER_FALLBACKS chain so the CLI / OpenAI-SDK clients get
  // the SAME automatic failover the agent path has — when an in-house upstream
  // (e.g. d4f@minimax) 502s, this fails over to q27fp8 then Fireworks instead of
  // returning a raw 502 the streaming client swallows.
  const meter = createInferenceUsageMeter({ model, resolved, estimate: reservation.estimate, resolveModelFn: resolveModel });
  const provider = createProviderClientWithFallback(resolved.provider, {
    beforeFallback: async ({ toModel }) => {
      abortCtl.signal.throwIfAborted();
      const next = resolveModel(toModel);
      if (!next) throw new Error(`Unregistered fallback model: ${toModel}`);
      const estimate = estimateInferenceCall({ model: next.model, request: { messages, tools }, maxTokens: max_tokens });
      await repriceInferenceHold({ reservation, userId, model: toModel, estimate });
      abortCtl.signal.throwIfAborted();
    },
    onFallback: ({ toModel }) => meter.selectModel(toModel, reservation.estimate),
  });
  if (!provider) {
    return res.status(500).json({ error: 'provider_error', error_description: 'Failed to create provider client' });
  }

  // Settle once before a successful billing receipt, or in finally if the
  // call ends early. Missing usage is estimated, not reported as free.
  let settlement;
  const settleOnce = () => {
    settlement ??= settleInferenceCall({ reservation, userId, sessionId, segments: meter.segments() })
      .catch((err) => {
        log.warn('Inference usage settlement failed', { userId, model, error: err.message });
        return null;
      });
    return settlement;
  };
  const billingReceipt = async () => {
    const debit = await settleOnce();
    return { credits_charged: debit?.creditsCharged ?? null, usage_estimated: meter.estimated };
  };

  try {
    if (stream) {
      // SSE streaming response
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      // parseSSEStream yields the raw OpenAI-shape chunks from the
      // upstream provider — `{ choices: [{ delta: { content, reasoning_content }}], usage }`.
      // Earlier code assumed a `{type:'text_delta'|'usage'}` shape that
      // nothing in the stack produces, so the proxy returned 200 with
      // empty content for every call.
      for await (const chunk of provider.streamChat({
        model: resolved.model.id,
        messages,
        maxTokens: max_tokens,
        temperature,
        tools: Array.isArray(tools) ? tools : [],
        toolChoice: tool_choice,
        signal: abortCtl.signal,
      })) {
        // The provider failed mid-response and is restarting the turn. Bytes
        // already sent cannot be retracted, so end the stream with an error
        // the client can retry instead of splicing two attempts together.
        if (isTurnResetChunk(chunk)) {
          const receipt = await billingReceipt();
          res.write(`data: ${JSON.stringify({ model: meter.model, choices: [], usage: meter.responseUsage(), codebase_billing: receipt })}\n\n`);
          res.write(`data: ${JSON.stringify({ error: { type: 'provider_error', message: 'The upstream model failed mid-response. Retry the request.' }, codebase_billing: receipt })}\n\n`);
          res.end();
          abortCtl.abort();
          return;
        }
        meter.record(chunk);
        if (abortCtl.signal.aborted) break;
        const choice = chunk?.choices?.[0] || {};
        const delta = choice.delta || {};
        // Reasoning field name varies by provider — DeepSeek/Qwen use
        // `reasoning_content`; vLLM/SGLang use `reasoning`. Accept both
        // so CLI clients see the full thinking stream regardless of which
        // in-house backend the model is served from.
        const reasoningField = delta.reasoning_content ?? delta.reasoning;
        const reasoning = typeof reasoningField === 'string' ? reasoningField : '';
        const text = typeof delta.content === 'string' ? delta.content : '';
        // Forward any chunk that carries content, reasoning, tool-call
        // deltas, OR a terminal finish_reason. Skipping finish_reason
        // chunks (as we did before) meant clients never saw `tool_calls`
        // as the stop reason and would treat partial tool-call deltas as
        // unfinished, hanging the loop.
        if (text || reasoning || delta.tool_calls || choice.finish_reason || chunk.usage) {
          res.write(`data: ${JSON.stringify({
            id: chunk.id,
            object: 'chat.completion.chunk',
            model: meter.model,
            choices: chunk.choices?.length ? [{
              index: 0,
              delta,
              finish_reason: choice.finish_reason ?? null,
            }] : [],
            ...(chunk.usage ? { usage: meter.responseUsage() } : {}),
          })}\n\n`);
        }
      }

      const codebaseBilling = await billingReceipt();
      res.write(`data: ${JSON.stringify({ object: 'chat.completion.chunk', model: meter.model, choices: [], usage: meter.responseUsage(), codebase_billing: codebaseBilling })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      log.info('Inference stream complete', { userId, model: meter.model, usage: meter.responseUsage() });

    } else {
      // Non-streaming: collect full response
      let fullContent = '';

      // Same chunk-shape note as the streaming branch above: read text
      // out of choices[0].delta.content, usage from the trailing chunk.
      // Tool-call deltas are accumulated by their `index` field — OpenAI
      // streams a partial tool_call per chunk (name first, then arguments
      // built up across many chunks) and the final response needs them
      // re-assembled into complete entries.
      const toolCallsAcc = new Map();
      let finishReason = 'stop';
      for await (const chunk of provider.streamChat({
        model: resolved.model.id,
        messages,
        maxTokens: max_tokens,
        temperature,
        tools: Array.isArray(tools) ? tools : [],
        toolChoice: tool_choice,
        signal: abortCtl.signal,
      })) {
        if (isTurnResetChunk(chunk)) {
          // The turn restarts from scratch; keep nothing from the failed attempt.
          fullContent = '';
          toolCallsAcc.clear();
          finishReason = 'stop';
          meter.restart();
          continue;
        }
        meter.record(chunk);
        if (abortCtl.signal.aborted) break;
        const choice = chunk?.choices?.[0];
        const delta = choice?.delta;
        const piece = typeof delta?.content === 'string' ? delta.content : '';
        if (piece) fullContent += piece;
        if (Array.isArray(delta?.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const existing = toolCallsAcc.get(idx) || {
              id: tc.id ?? '',
              type: tc.type || 'function',
              function: { name: '', arguments: '' },
            };
            if (tc.id) existing.id = tc.id;
            if (tc.type) existing.type = tc.type;
            if (tc.function?.name) existing.function.name = tc.function.name;
            if (typeof tc.function?.arguments === 'string') {
              existing.function.arguments += tc.function.arguments;
            }
            toolCallsAcc.set(idx, existing);
          }
        }
        if (choice?.finish_reason) finishReason = choice.finish_reason;
      }
      const accumulatedToolCalls = [...toolCallsAcc.values()];
      log.info('Inference complete', { userId, model: meter.model, usage: meter.responseUsage() });

      // OpenAI semantics: when only tool_calls are present, content is
      // null (NOT empty string) and finish_reason should be `tool_calls`
      // (which the upstream sends and we propagate via finishReason).
      // Clients use null+tool_calls to know "the model didn't speak,
      // it picked tools to invoke".
      const assistantMessage = { role: 'assistant' };
      if (accumulatedToolCalls.length > 0) {
        assistantMessage.tool_calls = accumulatedToolCalls;
        assistantMessage.content = fullContent || null;
      } else {
        assistantMessage.content = fullContent;
      }
      res.json({
        id: `chatcmpl-${Date.now().toString(36)}`,
        object: 'chat.completion',
        model: meter.model,
        choices: [{
          index: 0,
          message: assistantMessage,
          finish_reason: finishReason,
        }],
        usage: meter.responseUsage(),
        codebase_billing: await billingReceipt(),
      });
    }
  } catch (err) {
    log.error('Inference error', { userId, model, error: err.message });
    captureError(err, {
      provider: resolved?.provider,
      model,
      status_code: err.status || null,
      route: 'inference',
    });
    const codebaseBilling = meter.started ? { codebase_billing: await billingReceipt() } : {};
    if (res.headersSent) {
      if (!res.writableEnded) {
        // OpenAI SDKs throw on the error event before yielding sibling fields.
        // Send the settled receipt separately so interrupted calls stay visible.
        if (codebaseBilling.codebase_billing) res.write(`data: ${JSON.stringify({ model: meter.model, choices: [], usage: meter.responseUsage(), ...codebaseBilling })}\n\n`);
        res.write(`data: ${JSON.stringify({ error: { type: 'provider_error', message: err.message }, ...codebaseBilling })}\n\n`);
        res.end();
      }
    } else {
      res.status(err.inferenceStatus || 502).type('json').json({
        error: err.inferenceStatus === 402 ? 'insufficient_credits' : err.inferenceStatus === 503 ? 'credit_check_unavailable' : 'provider_error',
        error_description: err.message,
        ...codebaseBilling,
      });
    }
  } finally {
    if (meter.started) {
      // Settle actual token cost and append a row visible in Settings > Usage.
      await settleOnce();
    }
  }
}

/**
 * POST /inference/messages — Anthropic Messages API passthrough
 *
 * For models that speak the Messages protocol natively (Claude, MiniMax).
 * Body is forwarded as-is to the provider. Supports streaming (SSE).
 */
router.post(['/inference/v1/messages', '/inference/messages'], requireInferenceAuth, rateLimit({ family: 'inference.chat' }), async (req, res) => {
  const { sub: userId, scopes } = req.auth;
  const sessionId = `cli:${randomUUID()}`;
  const abortCtl = new AbortController();
  // The response closes when the client hangs up (see /inference/chat).
  res.on('close', () => {
    if (!res.writableEnded && !abortCtl.signal.aborted) abortCtl.abort();
  });

  if (!scopes.includes('inference')) {
    return res.status(403).json({ error: 'insufficient_scope' });
  }

  const { model, messages, system, max_tokens = 4096, temperature, stream = false, tools } = req.body || {};

  if (!model || !messages) {
    return res.status(400).json({ error: 'invalid_request', error_description: 'model and messages required' });
  }

  // Resolve provider to get the endpoint and API key
  const resolved = resolveModel(model);
  if (!resolved || !isModelUserSelectable(model)) {
    return res.status(400).json({ error: 'invalid_model', error_description: `Model not available: ${model}` });
  }

  // Get provider endpoint config
  const { getProviderEndpoint } = await import('../providers/registry.js');
  const endpoint = getProviderEndpoint(resolved.provider);
  if (!endpoint) {
    return res.status(500).json({ error: 'provider_error', error_description: 'No endpoint for provider' });
  }

  // The key's spending limit, then the account credit gate — fail closed.
  const estimate = estimateInferenceCall({ model: resolved.model, request: { messages, system, tools }, maxTokens: max_tokens });
  const { refusal, reservation } = await preflightInference({ userId, model, apiKey: req.apiKey, estimate });
  if (refusal) return res.status(refusal.status).json(refusal.body);
  try {
    return await proxyMessages({ res, userId, sessionId, model, resolved, endpoint, reservation, abortCtl, body: {
      messages, system, max_tokens, temperature, stream, tools,
    } });
  } finally {
    releaseInferenceHold(reservation);
  }
});

async function proxyMessages({ res, userId, sessionId, model, resolved, endpoint, reservation, abortCtl, body }) {
  const { messages, system, max_tokens, temperature, stream, tools } = body;
  // Build the request to the provider
  const providerBody = {
    model: resolved.model.id,
    messages,
    max_tokens,
    ...(system && { system }),
    ...(temperature !== undefined && { temperature }),
    ...(stream && { stream: true }),
    ...(tools && tools.length > 0 && { tools }),
  };

  let started = false;
  let reportedUsage = null;
  const usageCollector = createAnthropicSseUsageCollector();
  try {
    const messagesBase = endpoint.anthropicBaseUrl || endpoint.baseUrl;
    const authHeaders = endpoint.authStyle === 'bearer'
      ? { Authorization: `Bearer ${endpoint.apiKey}` }
      : { 'x-api-key': endpoint.apiKey };
    const providerResp = await fetch(`${messagesBase}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
        ...(messagesBase.includes('anthropic.com') && { 'anthropic-version': '2023-06-01' }),
      },
      body: JSON.stringify(providerBody),
      signal: abortCtl.signal,
    });

    if (!providerResp.ok) {
      const errBody = await providerResp.text();
      log.error('Messages API error', { userId, model, status: providerResp.status, error: errBody.slice(0, 200) });
      captureError(new Error(`Provider ${providerResp.status}: ${errBody.slice(0, 200)}`), {
        provider: resolved?.provider,
        model,
        status_code: providerResp.status,
        route: 'messages',
      });
      return res.status(providerResp.status).json({
        error: 'provider_error',
        error_description: errBody,
      });
    }

    // The provider accepted the call: from here it is billed however it ends
    // (see completeChat) — metered usage, or the reserved estimate.
    started = true;
    if (stream) {
      // SSE passthrough
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      const reader = providerResp.body;
      for await (const chunk of reader) {
        usageCollector.push(chunk);
        if (abortCtl.signal.aborted) break;
        res.write(chunk);
      }
      res.end();
    } else {
      const data = await providerResp.json();
      reportedUsage = {
        inputTokens: data?.usage?.input_tokens ?? 0,
        cachedInputTokens: data?.usage?.cache_read_input_tokens ?? 0,
        cacheWriteInputTokens: data?.usage?.cache_creation_input_tokens ?? 0,
        outputTokens: data?.usage?.output_tokens ?? 0,
      };
      res.json(data);
    }

    log.info('Messages inference complete', { userId, model });
  } catch (err) {
    log.error('Messages inference error', { userId, model, error: err.message });
    captureError(err, {
      provider: resolved?.provider,
      model,
      status_code: err.status || null,
      route: 'messages',
    });
    if (!res.headersSent) res.status(502).json({ error: 'provider_error', error_description: err.message });
    else if (!res.writableEnded) res.end();
  } finally {
    if (started) {
      const usage = reportedUsage || usageCollector.finish();
      await settleInferenceCall({
        reservation,
        userId,
        sessionId,
        model,
        provider: resolved.provider,
        protocol: resolved.protocol,
        ...billableUsage(reservation, usage),
        isCheap: resolved.model.costTier === 'cheap',
      }).catch(err =>
        log.warn('Messages inference usage settlement failed', { userId, model, error: err.message })
      );
    }
  }
}

/**
 * GET /inference/models — list available models
 */
router.get('/inference/models', requireInferenceAuth, (req, res) => {
  const models = getAllModels({ includeUnavailable: false });
  res.json({
    models: models.map(m => ({
      id: m.id,
      name: m.name,
      provider: m.provider,
    })),
  });
});

export default router;
