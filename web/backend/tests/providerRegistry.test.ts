import { describe, it, expect } from 'vitest';
// @ts-ignore - JS module without type declarations
import {
  DEFAULT_MODEL,
  INHOUSE_QWEN_CONTEXT_WINDOW,
  INHOUSE_QWEN_MAX_OUTPUT_TOKENS,
  PROVIDERS,
  PROVIDER_FALLBACKS,
  getAllModelsGrouped,
  getProviderBaseUrl,
  getProviderEndpoint,
  resolveConfiguredDefaultModel,
  qwenFlashRates,
} from '../providers/registry.js';

function withEnv(key: string, value: string | undefined, fn: () => void) {
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    fn();
  } finally {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
}

function withEnvMany(values: Record<string, string | undefined>, fn: () => void) {
  const prev = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    prev.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of prev.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe('provider registry base URL normalization', () => {
  it('inherits the default API path when an env override is only a host root', () => {
    withEnv('CODEBASE_ENDPOINT', 'https://minimax.codebase.design/', () => {
      expect(getProviderBaseUrl('codebase')).toBe('https://minimax.codebase.design/v1');
    });
  });

  it('preserves explicit env override paths', () => {
    withEnv('CODEBASE_ENDPOINT', 'https://minimax.codebase.design/custom-api', () => {
      expect(getProviderBaseUrl('codebase')).toBe('https://minimax.codebase.design/custom-api');
    });
  });
});

describe('provider registry model visibility', () => {
  it('hides in-house Qwen unless it is explicitly enabled', () => {
    const values = getAllModelsGrouped()
      .flatMap((group: { items: Array<{ value: string }> }) => group.items.map((item) => item.value));

    expect(values).not.toContain('q27fp8');
  });

  it('keeps the launch picker curated even when all provider keys are present', () => {
    withEnvMany({
      CODEBASE_API_KEY: 'test',
      MINIMAX_API_KEY: 'test',
      ZHIPU_API_KEY: 'test',
      QWEN_API_KEY: 'test',
      MOONSHOT_API_KEY: 'test',
      XIAOMI_API_KEY: 'test',
      DEEPSEEK_API_KEY: 'test',
      ANTHROPIC_API_KEY: 'test',
      GEMINI_API_KEY: 'test',
    }, () => {
      const values = getAllModelsGrouped()
        .flatMap((group: { items: Array<{ value: string }> }) => group.items.map((item) => item.value));

      expect(values).toContain('d4f');
      expect(values).toContain('MiniMax-M3');
      expect(values).not.toContain('glm-5.3');
      expect(values).toContain('kimi-k3');
      expect(values).toContain('mimo-v2.6-pro');
      expect(values).not.toContain('glm-5.2');
      expect(values).not.toContain('mimo-v2.5-pro');

      expect(values).not.toContain('deepseek-v4-flash');
      expect(values).not.toContain('claude-sonnet-5');
      expect(values).not.toContain('gemini-3.1-pro-preview');
      expect(values).not.toContain('MiniMax-M2.7-highspeed');
      expect(values).not.toContain('MiniMax-M2.5-highspeed');
      expect(values).not.toContain('qwen3-coder-plus');
      expect(values).not.toContain('qwen3.6-plus');
      expect(values).not.toContain('kimi-k2.7-code');
      expect(values).not.toContain('kimi-k2.6');
      expect(values).not.toContain('mimo-v2.5');
    });
  });
});

describe('provider registry defaults', () => {
  it('defaults to Codebase Auto instead of a paid provider that can billing-fail hard', () => {
    expect(DEFAULT_MODEL).toBe('d4f');
  });

  it('rejects a stale configured default instead of creating an unknown provider', () => {
    expect(resolveConfiguredDefaultModel('MiniMax-M2.7')).toBe('d4f');
    expect(resolveConfiguredDefaultModel('MiniMax-M3')).toBe('MiniMax-M3');
  });

  it('uses Kimi K3 tool-calling sampler requirements', () => {
    const endpoint = getProviderEndpoint('moonshot', 'kimi-k3');
    expect(endpoint?.defaultParams.temperature).toBe(0.6);
    expect(endpoint?.defaultParams.thinking).toEqual({ type: 'disabled' });
    expect(endpoint?.defaultParams.max_tokens).toBe(32768);
  });

  it('uses mandatory low thinking for GLM 5.3 without changing legacy sessions', () => {
    expect(getProviderEndpoint('zhipu', 'glm-5.3')?.defaultParams).toMatchObject({
      thinking: { type: 'enabled' }, reasoning_effort: 'low',
    });
    expect(getProviderEndpoint('zhipu', 'glm-5.2')?.defaultParams.thinking).toEqual({ type: 'disabled' });
  });

  it('keeps MiniMax turns within the price tier the debit path supports', () => {
    expect(PROVIDERS.minimax.models.find(({ id }) => id === 'MiniMax-M3')?.contextWindow).toBe(512000);
  });

  it('retains the Auto alias and replaces the retired Fireworks fallback IDs', () => {
    expect(PROVIDERS.codebase.models[0]).toMatchObject({ id: 'd4f', name: 'Codebase Auto' });
    expect(PROVIDERS.codebase.models[0].description).toContain('Qwen Flash Next');
    expect(PROVIDER_FALLBACKS.codebase[0]).toEqual({
      provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash',
    });
    expect(PROVIDER_FALLBACKS.codebase[1]).toEqual({
      provider: 'fireworks', model: 'accounts/fireworks/models/deepseek-v4p1-flash',
    });
    const retired = ['accounts/fireworks/models/deepseek-v4-flash', 'accounts/fireworks/models/deepseek-v4-pro'];
    for (const chain of Object.values(PROVIDER_FALLBACKS)) {
      for (const hop of chain) {
        expect(retired).not.toContain(hop.model);
        expect(hop.provider).not.toBe('zhipu');
        expect(hop.model).not.toBe('MiniMax-M2.7-highspeed');
        expect(PROVIDERS[hop.provider].models.some(({ id }) => id === hop.model)).toBe(true);
      }
    }
  });
});

describe('provider registry audited wholesale pricing', () => {
  it('prices the enabled official cloud Qwen route for the configured deployment', () => {
    expect(qwenFlashRates('https://dashscope-us.aliyuncs.com/compatible-mode/v1')).toEqual({
      inputCostPerMTok: 0.113, cachedInputCostPerMTok: 0.014, outputCostPerMTok: 0.382,
    });
    expect(qwenFlashRates('https://dashscope-intl.aliyuncs.com/compatible-mode/v1')).toEqual({
      inputCostPerMTok: 0.15, cachedInputCostPerMTok: 0.016, outputCostPerMTok: 0.47,
    });
    expect(PROVIDERS.qwen.hidden).toBe(false);
    expect(PROVIDERS.qwen.models.some(({ id }) => id === 'qwen3.8-flash')).toBe(true);
  });

  it('uses current explicit cache-read rates for audited cloud endpoints', () => {
    const cases = [
      ['fireworks', 'accounts/fireworks/models/deepseek-v4p1-flash', 0.30, 0.006, 1.20],
      ['zhipu', 'glm-5.3', 1.4, 0.26, 4.4],
      ['xiaomi', 'mimo-v2.6-pro', 0.435, 0.0036, 0.87],
      ['anthropic', 'claude-sonnet-5-5', 2, 0.2, 10],
      ['anthropic', 'claude-opus-5-5', 4, 0.2, 20],
      ['anthropic', 'claude-fable-5-1', 10, 0.25, 50],
      ['fireworks', 'accounts/fireworks/models/deepseek-v4-flash', 0.14, 0.03, 0.28],
      ['openai', 'gpt-5.6-luna', 0.2, 0.02, 1.2],
      ['openai', 'gpt-5.2-codex', 1.75, 0.175, 14],
      ['xiaomi', 'mimo-v2.5-pro', 0.435, 0.0036, 0.87],
      ['xiaomi', 'mimo-v2.5', 0.14, 0.0028, 0.28],
    ] as const;

    for (const [provider, modelId, input, cachedInput, output] of cases) {
      const model = PROVIDERS[provider].models.find(({ id }) => id === modelId);
      expect(model).toMatchObject({
        inputCostPerMTok: input,
        cachedInputCostPerMTok: cachedInput,
        outputCostPerMTok: output,
      });
    }
  });

  it('prices the Qwen 480B route for the default International endpoint', () => {
    withEnv('QWEN_BASE_URL', undefined, () => {
      expect(getProviderBaseUrl('qwen')).toBe('https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
      expect(PROVIDERS.qwen.models.find(({ id }) => id === 'qwen3-coder-480b-a35b-instruct'))
        .toMatchObject({
          inputCostPerMTok: 1.5,
          outputCostPerMTok: 7.5,
          pricingTiers: [
            { upToInputTokens: 32000, inputCostPerMTok: 1.5, outputCostPerMTok: 7.5 },
            { upToInputTokens: 128000, inputCostPerMTok: 2.7, outputCostPerMTok: 13.5 },
            { upToInputTokens: 200000, inputCostPerMTok: 4.5, outputCostPerMTok: 22.5 },
          ],
        });
    });
  });

  it('stores official DeepSeek peak and off-peak rates', () => {
    expect(PROVIDERS.deepseek.models).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'deepseek-flash',
        inputCostPerMTok: 0.30,
        cachedInputCostPerMTok: 0.006,
        outputCostPerMTok: 1.20,
        pricingMode: 'deepseek-v4-utc-peak-offpeak-v1',
        offPeakInputCostPerMTok: 0.15,
        offPeakCachedInputCostPerMTok: 0.003,
        offPeakOutputCostPerMTok: 0.60,
      }),
      expect.objectContaining({
        id: 'deepseek-v4-pro',
        inputCostPerMTok: 1.32,
        cachedInputCostPerMTok: 0.044,
        outputCostPerMTok: 3.96,
        offPeakInputCostPerMTok: 0.66,
        offPeakCachedInputCostPerMTok: 0.022,
        offPeakOutputCostPerMTok: 1.98,
      }),
    ]));
  });
});

describe('getProviderEndpoint — defaultParams merging', () => {
  it('returns provider-level defaultParams when no model id is given', () => {
    const ep = getProviderEndpoint('codebase');
    // codebase provider now serves d4f (in-house DeepSeek V4 Flash) — its
    // defaultParams carry d4f-specific flags rather than MiniMax sampler values.
    expect(ep?.defaultParams).toEqual(expect.objectContaining({
      max_tokens: 32768,
      supportsRequiredToolChoice: false,
      chat_template_kwargs: { enable_thinking: true },
    }));
    expect(ep?.defaultParams.nonStreaming).toBeUndefined();
  });

  it('per-model defaultParams override provider-level on the same provider', () => {
    // cerebras has llama3.1-8b with temp 0.6/top_p 0.9 and zai-glm-4.7
    // with temp 0.6/top_p 0.95. Same provider, different per-model.
    const llama = getProviderEndpoint('cerebras', 'llama3.1-8b');
    expect(llama?.defaultParams.temperature).toBe(0.6);
    expect(llama?.defaultParams.top_p).toBe(0.9);

    const glm = getProviderEndpoint('cerebras', 'zai-glm-4.7');
    expect(glm?.defaultParams.temperature).toBe(0.6);
    expect(glm?.defaultParams.top_p).toBe(0.95);

    // gpt-oss-120b has no per-model override → falls back to provider
    // (cerebras has empty defaultParams).
    const gptOss = getProviderEndpoint('cerebras', 'gpt-oss-120b');
    expect(gptOss?.defaultParams).toEqual({});
  });

  it('returns the recommended MiniMax M2 family settings on the minimax provider', () => {
    // codebase no longer serves MiniMax models (it hosts d4f / DeepSeek V4 Flash
    // now). MiniMax M2 sampler settings are only on the `minimax` provider.
    const minimaxDirect = getProviderEndpoint('minimax', 'MiniMax-M2.7-highspeed');
    expect(minimaxDirect?.defaultParams.temperature).toBe(1.0);
    expect(minimaxDirect?.defaultParams.top_p).toBe(0.95);
  });

  it('returns balanced Qwen3.8 thinking settings', () => {
    const inHouse = getProviderEndpoint('codebase-qwen', 'Qwen3.6-27B-FP8');
    expect(inHouse?.defaultParams).toMatchObject({
      max_tokens: INHOUSE_QWEN_MAX_OUTPUT_TOKENS,
      temperature: 1.0,
      top_p: 0.95,
      top_k: 20,
      min_p: 0,
      presence_penalty: 0,
      repetition_penalty: 1,
      reasoning_effort: 'medium',
      chat_template_kwargs: { enable_thinking: true, preserve_thinking: true },
    });
    expect(inHouse?.protocol).toBe('openai');
    expect(inHouse?.baseUrl).toBe('https://qwen27b.codebase.foundation/v1');
    expect(inHouse?.authStyle).toBe('bearer');
    expect(inHouse?.anthropicBaseUrl).toBeNull();
    expect(inHouse?.anthropicParamAllowlist).toBeNull();
    expect(INHOUSE_QWEN_CONTEXT_WINDOW).toBe(262144);
    expect(INHOUSE_QWEN_MAX_OUTPUT_TOKENS).toBe(32768);

    const dashscope = getProviderEndpoint('qwen', 'qwen3.6-35b-a3b');
    expect(dashscope?.defaultParams).toMatchObject({
      temperature: 0.7,
      top_p: 0.8,
      top_k: 20,
    });
  });

  it('uses the dedicated OpenAI base URL override for in-house Qwen', () => {
    const previous = process.env.QWEN35B_INHOUSE_BASE_URL;
    process.env.QWEN35B_INHOUSE_BASE_URL = ' http://10.0.0.92:8001/v1/ ';
    try {
      const endpoint = getProviderEndpoint('codebase-qwen', 'q27fp8');
      expect(endpoint?.baseUrl).toBe('http://10.0.0.92:8001/v1');
      expect(endpoint?.protocol).toBe('openai');
    } finally {
      if (previous === undefined) delete process.env.QWEN35B_INHOUSE_BASE_URL;
      else process.env.QWEN35B_INHOUSE_BASE_URL = previous;
    }
  });

  it('returns null for unknown provider', () => {
    expect(getProviderEndpoint('not-a-real-provider')).toBeNull();
  });

  it('falls back to provider defaults when model id is not in the provider', () => {
    // Asking for a model that doesn't exist on this provider falls
    // back to provider-level defaults rather than throwing.
    // codebase provider defaults now reflect d4f config (no sampler values).
    const ep = getProviderEndpoint('codebase', 'totally-unknown-model');
    expect(ep?.defaultParams).toEqual(expect.objectContaining({
      max_tokens: 32768,
      supportsRequiredToolChoice: false,
    }));
    expect(ep?.defaultParams.nonStreaming).toBeUndefined();
  });
});
