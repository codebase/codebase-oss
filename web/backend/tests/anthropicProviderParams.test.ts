/**
 * code-lkdc — Anthropic-protocol thinking-control param forwarding.
 *
 * The in-house "Codebase Auto" model (MiniMax-M2.7) speaks the Anthropic
 * Messages API via SGLang and disables thinking through
 * `chat_template_kwargs.enable_thinking:false` + `reasoning_effort:low` in its
 * registry defaultParams. Those knobs used to be dropped on the wire (only
 * temperature/top_p/top_k/stop_sequences were forwarded), so SGLang never
 * stopped emitting <think> blocks and builds timed out.
 *
 * These tests pin the contract:
 *   - non-native Anthropic-shim endpoints DO receive the thinking-control
 *     passthrough params, and
 *   - the native Anthropic API does NOT (it 400s on unknown top-level params).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { streamChatAnthropic } from '../agent/anthropicProvider.js';

/** A Response-like object whose body streams a single message_stop event. */
function fakeAnthropicResponse() {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ),
      );
      controller.close();
    },
  });
  return { ok: true, status: 200, body };
}

/** Drain the generator and return the JSON body passed to fetch. */
async function captureBody(endpoint: any, params: any) {
  const fetchMock = vi.fn(async () => fakeAnthropicResponse());
  vi.stubGlobal('fetch', fetchMock);
  // eslint-disable-next-line no-empty
  for await (const _ of streamChatAnthropic(endpoint, params)) {
  }
  const [, init] = fetchMock.mock.calls[0];
  return JSON.parse(init.body);
}

const baseStreamOptions = { timeoutMs: 1000, idleTimeoutMs: 1000, headers: {} };
const params = { model: 'm', messages: [{ role: 'user', content: 'hi' }] };

describe('streamChatAnthropic thinking-control params', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('forwards chat_template_kwargs + reasoning_effort to in-house (non-native) shims', async () => {
    const endpoint = {
      providerId: 'codebase',
      providerName: 'Codebase',
      baseUrl: 'https://minimax.codebase.design/v1',
      anthropicBaseUrl: 'https://minimax.codebase.design',
      apiKey: 'k',
      authStyle: 'bearer',
      defaultParams: {
        max_tokens: 16384,
        reasoning_effort: 'low',
        chat_template_kwargs: { enable_thinking: false },
      },
      streamOptions: baseStreamOptions,
    };
    const body = await captureBody(endpoint, params);
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(body.reasoning_effort).toBe('low');
    expect(body.thinking_token_budget).toBe(2000);
  });

  it('applies per-turn paramOverrides: thinking as-is, shim-only fields only where allowed', async () => {
    const deepseek = {
      providerId: 'deepseek',
      providerName: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/anthropic',
      anthropicBaseUrl: null,
      apiKey: 'k',
      authStyle: null,
      defaultParams: { max_tokens: 24000, thinking: { type: 'enabled', budget_tokens: 9000 } },
      streamOptions: baseStreamOptions,
    };
    // Registry default reaches the wire on its own …
    expect((await captureBody(deepseek, params)).thinking).toEqual({ type: 'enabled', budget_tokens: 9000 });
    // … and a turn override replaces it wholesale.
    const overridden = await captureBody(deepseek, {
      ...params,
      paramOverrides: { thinking: { type: 'disabled' }, reasoning_effort: 'low', chat_template_kwargs: { enable_thinking: false } },
    });
    expect(overridden.thinking).toEqual({ type: 'disabled' });
    expect(overridden.reasoning_effort).toBe('low');
    expect(overridden.chat_template_kwargs).toEqual({ enable_thinking: false });

    const native = { ...deepseek, providerId: 'anthropic', baseUrl: 'https://api.anthropic.com', defaultParams: { max_tokens: 16384 } };
    const nativeBody = await captureBody(native, {
      ...params,
      paramOverrides: { thinking: { type: 'enabled', budget_tokens: 2048 }, reasoning_effort: 'low', chat_template_kwargs: { enable_thinking: false } },
    });
    expect(nativeBody.thinking).toEqual({ type: 'enabled', budget_tokens: 2048 });
    expect(nativeBody).not.toHaveProperty('reasoning_effort');
    expect(nativeBody).not.toHaveProperty('chat_template_kwargs');
  });

  it('does NOT send shim-only thinking params to the native Anthropic API', async () => {
    const endpoint = {
      providerId: 'anthropic',
      providerName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
      anthropicBaseUrl: null,
      apiKey: 'k',
      authStyle: null,
      defaultParams: { max_tokens: 16384 },
      streamOptions: baseStreamOptions,
    };
    const body = await captureBody(endpoint, params);
    expect(body.thinking_token_budget).toBeUndefined();
    expect(body.chat_template_kwargs).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('sends only vLLM-supported extras and maps required tool choice to any', async () => {
    const endpoint = {
      providerId: 'codebase-qwen',
      providerName: 'Codebase',
      baseUrl: 'https://qwen27b.codebase.foundation/v1',
      anthropicBaseUrl: 'https://qwen27b.codebase.foundation',
      apiKey: 'k',
      authStyle: 'bearer',
      anthropicParamAllowlist: ['chat_template_kwargs'],
      defaultParams: {
        max_tokens: 32768,
        reasoning_effort: 'low',
        chat_template_kwargs: { enable_thinking: false },
      },
      streamOptions: baseStreamOptions,
    };
    const body = await captureBody(endpoint, {
      ...params,
      maxTokens: 24576,
      toolChoice: 'required',
      tools: [{
        type: 'function',
        function: {
          name: 'read_file',
          description: 'Read a file',
          parameters: { type: 'object', properties: {} },
        },
      }],
    });
    expect(body.max_tokens).toBe(24576);
    expect(body.tool_choice).toEqual({ type: 'any' });
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(body.thinking_token_budget).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('keeps the default budget for the current DeepSeek default', async () => {
    const endpoint = {
      providerId: 'deepseek',
      providerName: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/anthropic',
      anthropicBaseUrl: null,
      apiKey: 'k',
      authStyle: null,
      defaultParams: { max_tokens: 24000 },
      streamOptions: baseStreamOptions,
    };
    const body = await captureBody(endpoint, params);
    expect(body.thinking_token_budget).toBe(2000);
  });
});
