import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculateBuildCost } from '../lib/pricing.js';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function registry(enabled: boolean, key = 'test-openrouter') {
  vi.stubEnv('CODEBASE_ENABLE_OPENROUTER', String(enabled));
  vi.stubEnv('OPENROUTER_API_KEY', key);
  vi.stubEnv('CODEBASE_ENABLE_INHOUSE_QWEN', 'true');
  vi.stubEnv('QWEN35B_INHOUSE_API_KEY', 'test-inhouse');
  vi.resetModules();
  return import('../providers/registry.js');
}

describe('OpenRouter curated picker', () => {
  it('requires both the feature flag and a configured key', async () => {
    expect((await registry(false)).PROVIDERS.openrouter.hidden).toBe(true);
    expect((await registry(true, '')).PROVIDERS.openrouter.hidden).toBe(true);
    expect((await registry(true)).PROVIDERS.openrouter.hidden).toBe(false);
  });

  it('exposes exact cloud model IDs and removes the separate in-house Qwen option', async () => {
    vi.stubEnv('CODEBASE_API_KEY', 'test-auto');
    vi.stubEnv('QWEN_API_KEY', 'test-qwen');
    vi.stubEnv('MINIMAX_API_KEY', 'test-minimax');
    vi.stubEnv('DEEPSEEK_API_KEY', 'test-deepseek');
    vi.stubEnv('MOONSHOT_API_KEY', 'test-kimi');
    vi.stubEnv('XIAOMI_API_KEY', 'test-mimo');
    const r = await registry(true);
    expect(r.getAllModelsGrouped().flatMap(group => group.items.map(item => item.value))).toEqual([
      'd4f', 'z-ai/glm-5.3', 'qwen/qwen3.8-2.4t-a95b', 'MiniMax-M3',
      'qwen3.8-flash', 'deepseek-flash', 'deepseek-v4-pro', 'kimi-k3', 'mimo-v2.6-pro',
    ]);
    expect(r.PROVIDERS['codebase-qwen'].models.some(model => model.id === 'q27fp8')).toBe(true);
  });

  it('never assumes cache discounts for the conservative OpenRouter cost envelope', async () => {
    const r = await registry(true);
    for (const model of r.PROVIDERS.openrouter.models) {
      expect(calculateBuildCost({ pricing: model, inputTokens: 1e6, cachedInputTokens: 1e6 }).cost)
        .toBeCloseTo(model.inputCostPerMTok);
    }
  });
});

describe('OpenRouter request policy', () => {
  it('uses a stable opaque session key and cannot be repinned by turn overrides', async () => {
    await registry(true);
    const { createProviderClient } = await import('../agent/providers.js');
    const fetchMock = vi.fn(async () => new Response('data: [DONE]\n\n'));
    vi.stubGlobal('fetch', fetchMock);
    for (const sessionId of ['session-a', 'session-a', 'session-b']) {
      for await (const chunk of createProviderClient('openrouter').streamChat({
        model: 'z-ai/glm-5.3', sessionId,
        messages: [{ role: 'user', content: 'hi' }],
        paramOverrides: { session_id: 'wrong-session', prompt_cache_key: 'wrong-session' },
      })) { void chunk; }
    }
    const bodies = fetchMock.mock.calls.map(call => JSON.parse(call[1].body));
    expect(bodies[0].session_id).toMatch(/^cb-[a-f0-9]{64}$/);
    expect(bodies[1].session_id).toBe(bodies[0].session_id);
    expect(bodies[2].session_id).not.toBe(bodies[0].session_id);
    expect(bodies[0]).not.toHaveProperty('prompt_cache_key');
    expect(bodies[0].session_id).not.toContain('session-a');
  });

  it('pins model, privacy, and price ceilings despite turn overrides', async () => {
    const r = await registry(true);
    const { createProviderClient } = await import('../agent/providers.js');
    const fetchMock = vi.fn(async () => new Response('data: [DONE]\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const model = 'deepseek/deepseek-v4.1-flash';
    for await (const chunk of createProviderClient('openrouter').streamChat({
      model, messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'test', parameters: { type: 'object' } } }],
      paramOverrides: {
        model: 'openrouter/auto', models: ['unpriced/model'], provider: { zdr: false },
        parallel_tool_calls: true, temperature: 0.6,
      },
    })) { void chunk; }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe(model);
    expect(body.provider).toEqual(r.getProviderEndpoint('openrouter', model)!.defaultParams.provider);
    expect(body.provider).toMatchObject({ require_parameters: true, zdr: true, data_collection: 'deny' });
    expect(body.provider.max_price).toEqual({ prompt: 0.3, completion: 1.2 });
    expect(body.temperature).toBe(0.6);
    expect(body).not.toHaveProperty('models');
    expect(body).not.toHaveProperty('parallel_tool_calls');
    expect(body).not.toHaveProperty('supportsParallelToolCalls');
  });

  it('rejects unpriced model IDs before making a request', async () => {
    await registry(true);
    const { createProviderClient } = await import('../agent/providers.js');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect((async () => {
      for await (const chunk of createProviderClient('openrouter').streamChat({
        model: 'unpriced/model', messages: [{ role: 'user', content: 'hi' }],
      })) { void chunk; }
    })()).rejects.toThrow('Unregistered OpenRouter model');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
