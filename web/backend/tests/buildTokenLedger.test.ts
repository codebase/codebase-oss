import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import { buildTokenSegments, estimateBuildTokenCost, normalizeUsage, recordBuildUsage } from '../agent/build/buildTokenLedger.js';

describe('normalizeUsage', () => {
  it('reads OpenAI, Anthropic, and Google cached-token shapes', () => {
    expect(normalizeUsage({ prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 60 } }))
      .toEqual({ input: 100, output: 20, cachedInput: 60 });
    expect(normalizeUsage({ prompt_tokens: 100, completion_tokens: 20, cache_read_input_tokens: 40 }))
      .toEqual({ input: 100, output: 20, cachedInput: 40 });
    expect(normalizeUsage({ prompt_tokens: 100, completion_tokens: 20, cached_content_token_count: 10 }))
      .toEqual({ input: 100, output: 20, cachedInput: 10 });
    expect(normalizeUsage({})).toEqual({ input: 0, output: 0, cachedInput: 0 });
    expect(normalizeUsage(null)).toEqual({ input: 0, output: 0, cachedInput: 0 });
  });
});

describe('recordBuildUsage', () => {
  it('accumulates the aggregate and a per-model bucket', () => {
    const session = { _buildTokens: { input: 0, output: 0, cachedInput: 0 }, model: 'd4f' };

    recordBuildUsage(session, { input: 100, output: 10, cachedInput: 50 }, 'd4f');
    recordBuildUsage(session, { input: 200, output: 20, cachedInput: 0 }, 'deepseek-v4-pro');
    recordBuildUsage(session, { input: 300, output: 30, cachedInput: 100 }, 'd4f');

    expect(session._buildTokens).toMatchObject({ input: 600, output: 60, cachedInput: 150 });
    expect(session._buildTokens.byModel).toEqual({
      d4f: { input: 400, output: 40, cachedInput: 150 },
      'deepseek-v4-pro': { input: 200, output: 20, cachedInput: 0 },
    });
  });

  it('defaults the bucket to the model actually serving the stream', () => {
    const session = {
      _buildTokens: { input: 0, output: 0, cachedInput: 0 },
      model: 'q27fp8',
      currentRoutingReceipt: { actualModel: 'deepseek-v4-pro' },
    };
    recordBuildUsage(session, { input: 10, output: 1, cachedInput: 0 });
    expect(Object.keys(session._buildTokens.byModel)).toEqual(['deepseek-v4-pro']);

    delete session.currentRoutingReceipt;
    recordBuildUsage(session, { input: 10, output: 1, cachedInput: 0 });
    expect(Object.keys(session._buildTokens.byModel).sort()).toEqual(['deepseek-v4-pro', 'q27fp8']);
  });

  it('is a no-op outside a build (no accumulator)', () => {
    const session = { model: 'd4f' };
    recordBuildUsage(session, { input: 10, output: 1, cachedInput: 0 });
    expect(session._buildTokens).toBeUndefined();
  });
});

describe('buildTokenSegments', () => {
  it('returns one segment per model with usage', () => {
    expect(buildTokenSegments({
      input: 300, output: 30, cachedInput: 0,
      byModel: {
        d4f: { input: 100, output: 10, cachedInput: 0 },
        'deepseek-v4-pro': { input: 200, output: 20, cachedInput: 0 },
        idle: { input: 0, output: 0, cachedInput: 0 },
      },
    }, 'q27fp8')).toEqual([
      { model: 'd4f', input: 100, output: 10, cachedInput: 0 },
      { model: 'deepseek-v4-pro', input: 200, output: 20, cachedInput: 0 },
    ]);
  });

  it('falls back to a single segment at the given model when no buckets were recorded', () => {
    expect(buildTokenSegments({ input: 5, output: 1, cachedInput: 2 }, 'd4f'))
      .toEqual([{ model: 'd4f', input: 5, output: 1, cachedInput: 2 }]);
    expect(buildTokenSegments(null, 'd4f')).toEqual([]);
    expect(buildTokenSegments({ input: 0, output: 0, cachedInput: 0 }, 'd4f')).toEqual([]);
  });
});

describe('estimateBuildTokenCost', () => {
  const resolve = (model: string) => ({
    protocol: model === 'anthropic-model' ? 'anthropic' : 'openai',
    model: { inputCostPerMTok: 2, cachedInputCostPerMTok: 0.2, outputCostPerMTok: 4 },
  });

  it('preserves cache semantics separately for OpenAI and Anthropic segments', () => {
    const tokens = {
      input: 200, output: 20, cachedInput: 160,
      byModel: {
        'openai-model': { input: 100, output: 10, cachedInput: 80 },
        'anthropic-model': { input: 100, output: 10, cachedInput: 80 },
      },
    };
    // OpenAI: 20 fresh + 80 cached. Anthropic: 100 fresh + 80 cached.
    expect(estimateBuildTokenCost(tokens, 'openai-model', resolve)).toBeCloseTo(0.000352, 9);
  });

  it('retains legacy single-model accounting and empty-ledger behavior', () => {
    expect(estimateBuildTokenCost({ input: 100, output: 10, cachedInput: 80 }, 'openai-model', resolve))
      .toBeCloseTo(0.000096, 9);
    expect(estimateBuildTokenCost(null, 'openai-model', resolve)).toBe(0);
  });
});
