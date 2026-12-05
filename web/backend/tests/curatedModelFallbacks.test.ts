import { describe, expect, it } from 'vitest';
import { getProviderFallbacks, PROVIDERS } from '../providers/registry.js';

describe('curated model provider routing', () => {
  it.each([
    ['deepseek', 'deepseek-flash', 'deepseek/deepseek-v4.1-flash'],
    ['deepseek', 'deepseek-v4-pro', 'deepseek/deepseek-v4-pro-0813'],
    ['minimax', 'MiniMax-M3', 'minimax/minimax-m3'],
    ['moonshot', 'kimi-k3', 'moonshotai/kimi-k3'],
    ['xiaomi', 'mimo-v2.6-pro', 'xiaomi/mimo-v2.6-pro'],
  ])('keeps %s/%s on a same-model backup', (provider, model, backup) => {
    expect(PROVIDERS[provider].hidden).toBe(false);
    expect(getProviderFallbacks(provider, model)).toEqual([{ provider: 'openrouter', model: backup }]);
    expect(getProviderFallbacks('openrouter', backup)).toEqual([{ provider, model }]);
  });
  it('never silently downgrades GLM or premium Qwen to Flash', () => {
    expect(getProviderFallbacks('openrouter', 'z-ai/glm-5.3')).toEqual([]);
    expect(getProviderFallbacks('openrouter', 'qwen/qwen3.8-2.4t-a95b')).toEqual([]);
    expect(getProviderFallbacks('qwen', 'qwen3.8-flash')).toEqual([]);
    expect(getProviderFallbacks('codebase', 'd4f').length).toBeGreaterThan(0);
  });
  it('keeps backup duplicates hidden and enforces privacy/price ceilings', () => {
    for (const model of PROVIDERS.openrouter.models) {
      expect(model.defaultParams.provider).toMatchObject({ zdr: true, data_collection: 'deny', require_parameters: true });
      expect(model.inputCostPerMTok).toBeCloseTo(model.defaultParams.provider.max_price.prompt * 1.055);
      if (!['z-ai/glm-5.3', 'qwen/qwen3.8-2.4t-a95b'].includes(model.id)) expect(model.hidden).toBe(true);
    }
    expect(PROVIDERS['codebase-qwen'].hidden).toBe(true);
  });
});
