import { describe, expect, it } from 'vitest';

// @ts-ignore - JS module without type declarations
import {
  calculateBuildCost,
  isDeepSeekOffPeak,
  resolveScheduledPricing,
  totalInputTokens,
  DEFAULT_CACHE_READ_DISCOUNT,
} from '../lib/pricing.js';

/**
 * Pricing helper covers two concerns:
 *   1. Disambiguating Anthropic's "input_tokens = fresh-only" semantics
 *      from OpenAI's "prompt_tokens = total" so the cost calc is correct
 *      for both. The previous inline calc was Anthropic-broken — see
 *      pricing.js JSDoc for the bug history.
 *   2. Producing a consistent breakdown the sweep CSV and the per-build
 *      budget cap can both lean on.
 */

const SONNET_PRICING = { inputCostPerMTok: 3.00, outputCostPerMTok: 15.00 };
const MINIMAX_DIRECT_PRICING = { inputCostPerMTok: 0.60, outputCostPerMTok: 2.40 };
const FREE_PRICING = { inputCostPerMTok: 0, outputCostPerMTok: 0 };
const DEEPSEEK_FLASH_PRICING = {
  pricingMode: 'deepseek-v4-utc-peak-offpeak-v1',
  inputCostPerMTok: 0.44,
  cachedInputCostPerMTok: 0.014,
  outputCostPerMTok: 1.32,
  offPeakInputCostPerMTok: 0.22,
  offPeakCachedInputCostPerMTok: 0.007,
  offPeakOutputCostPerMTok: 0.66,
};

describe('DeepSeek scheduled rates', () => {
  it('uses peak rates in the published UTC windows', () => {
    const atMs = Date.UTC(2026, 7, 21, 6, 30);
    expect(isDeepSeekOffPeak(atMs)).toBe(false);
    expect(resolveScheduledPricing(DEEPSEEK_FLASH_PRICING, atMs).inputCostPerMTok).toBe(0.44);
    expect(calculateBuildCost({
      pricing: DEEPSEEK_FLASH_PRICING,
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      atMs,
    }).cost).toBeCloseTo(1.76, 8);
  });

  it('uses off-peak rates outside the windows and throughout Beijing weekends', () => {
    for (const atMs of [
      Date.UTC(2026, 7, 21, 4, 30),
      Date.UTC(2026, 7, 23, 2, 0),
    ]) {
      expect(isDeepSeekOffPeak(atMs)).toBe(true);
      expect(calculateBuildCost({
        pricing: DEEPSEEK_FLASH_PRICING,
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        atMs,
      }).cost).toBeCloseTo(0.88, 8);
    }
  });
});

describe('calculateBuildCost — OpenAI semantics (prompt_tokens = total)', () => {
  it('returns input + output cost when no cache hit', () => {
    const r = calculateBuildCost({
      pricing: { inputCostPerMTok: 1, outputCostPerMTok: 2 },
      inputTokens: 1_000_000,
      cachedInputTokens: 0,
      outputTokens: 500_000,
      protocol: 'openai',
    });
    // 1M input @ $1 + 500K output @ $2 = $1 + $1 = $2
    expect(r.cost).toBeCloseTo(2.0, 6);
    expect(r.freshInputTokens).toBe(1_000_000);
    expect(r.freshInputCost).toBeCloseTo(1.0, 6);
    expect(r.cachedInputCost).toBe(0);
    expect(r.outputCost).toBeCloseTo(1.0, 6);
  });

  it('discounts cached portion at 10% by default', () => {
    const r = calculateBuildCost({
      pricing: { inputCostPerMTok: 1, outputCostPerMTok: 2 },
      inputTokens: 1_000_000,         // total
      cachedInputTokens: 800_000,     // 80% cache hit
      outputTokens: 100_000,
      protocol: 'openai',
    });
    // fresh 200K @ $1 = $0.20
    // cached 800K @ $0.10 = $0.08
    // output 100K @ $2 = $0.20
    // total = $0.48
    expect(r.cost).toBeCloseTo(0.48, 6);
    expect(r.freshInputTokens).toBe(200_000);
  });

  it('uses an explicit provider cache-hit rate when published', () => {
    const r = calculateBuildCost({
      pricing: {
        inputCostPerMTok: 3,
        cachedInputCostPerMTok: 0.3,
        outputCostPerMTok: 15,
      },
      inputTokens: 502_158,
      cachedInputTokens: 459_776,
      outputTokens: 19_912,
      protocol: 'openai',
    });

    expect(r.freshInputTokens).toBe(42_382);
    expect(r.freshInputCost).toBeCloseTo(0.127146, 6);
    expect(r.cachedInputCost).toBeCloseTo(0.1379328, 6);
    expect(r.outputCost).toBeCloseTo(0.29868, 6);
    expect(r.cost).toBeCloseTo(0.5637588, 6);
  });

  it('clamps fresh at 0 when cached > prompt_tokens (defensive)', () => {
    const r = calculateBuildCost({
      pricing: { inputCostPerMTok: 1, outputCostPerMTok: 1 },
      inputTokens: 100,
      cachedInputTokens: 500, // shouldn't happen on OpenAI but be safe
      outputTokens: 0,
      protocol: 'openai',
    });
    expect(r.freshInputTokens).toBe(0);
    expect(r.cachedInputCost).toBeCloseTo(500 * 0.1 / 1e6, 9);
  });
});

describe('calculateBuildCost — Anthropic semantics (input_tokens = fresh-only)', () => {
  it('does NOT subtract cached from input — fresh is whatever input_tokens reports', () => {
    // Reproduces the live build pattern from the validation sweep:
    // MiniMax direct (anthropic protocol) reports inputTokens=4162 fresh
    // and cachedInputTokens=13001. Bug in the old inline calc would
    // compute freshInput = 4162 - 13001 = -8839 → clamp to 0 → undercharge.
    const r = calculateBuildCost({
      pricing: MINIMAX_DIRECT_PRICING,
      inputTokens: 4162,
      cachedInputTokens: 13001,
      outputTokens: 189,
      protocol: 'anthropic',
    });
    expect(r.freshInputTokens).toBe(4162);
    // fresh: 4162 * $0.60/M = $0.0024972
    // cached: 13001 * $0.06/M = $0.00078006
    // output: 189 * $2.40/M = $0.0004536
    // total ≈ $0.00373086
    expect(r.cost).toBeCloseTo(0.0024972 + 0.00078006 + 0.0004536, 7);
    expect(r.freshInputCost).toBeCloseTo(0.0024972, 7);
    expect(r.cachedInputCost).toBeCloseTo(0.00078006, 7);
  });

  it('counterfactual: same call under broken OpenAI-style would undercharge', () => {
    // Demonstrates the bug. Same numbers, OpenAI-style subtract logic
    // would give freshInput=0 → fresh portion costs $0 → cost ≈ $0.00078 + output.
    const broken = calculateBuildCost({
      pricing: MINIMAX_DIRECT_PRICING,
      inputTokens: 4162,
      cachedInputTokens: 13001,
      outputTokens: 189,
      protocol: 'openai',
    });
    const correct = calculateBuildCost({
      pricing: MINIMAX_DIRECT_PRICING,
      inputTokens: 4162,
      cachedInputTokens: 13001,
      outputTokens: 189,
      protocol: 'anthropic',
    });
    expect(correct.cost).toBeGreaterThan(broken.cost);
    expect(broken.freshInputTokens).toBe(0);
    expect(correct.freshInputTokens).toBe(4162);
  });
});

describe('calculateBuildCost — free models', () => {
  it('returns 0 cost for an in-house free model', () => {
    const r = calculateBuildCost({
      pricing: FREE_PRICING,
      inputTokens: 50_000,
      cachedInputTokens: 0,
      outputTokens: 1000,
      protocol: 'openai',
    });
    expect(r.cost).toBe(0);
    expect(r.freshInputCost).toBe(0);
    expect(r.outputCost).toBe(0);
  });

  it('returns 0 cost when pricing is missing fields', () => {
    const r = calculateBuildCost({
      pricing: {},
      inputTokens: 10000,
      cachedInputTokens: 5000,
      outputTokens: 200,
      protocol: 'anthropic',
    });
    expect(r.cost).toBe(0);
  });

  it('returns 0 cost when pricing is null', () => {
    const r = calculateBuildCost({
      pricing: null,
      inputTokens: 1000,
      cachedInputTokens: 0,
      outputTokens: 100,
    });
    expect(r.cost).toBe(0);
  });
});

describe('calculateBuildCost — defensive inputs', () => {
  it('coerces NaN / negative / undefined to zero', () => {
    const r = calculateBuildCost({
      pricing: SONNET_PRICING,
      inputTokens: NaN,
      cachedInputTokens: -1,
      outputTokens: undefined,
      protocol: 'anthropic',
    });
    expect(r.cost).toBe(0);
    expect(r.freshInputTokens).toBe(0);
  });

  it('honors a custom cacheReadDiscount', () => {
    const r = calculateBuildCost({
      pricing: { inputCostPerMTok: 1, outputCostPerMTok: 0 },
      inputTokens: 1_000_000,
      cachedInputTokens: 1_000_000,
      outputTokens: 0,
      protocol: 'anthropic',
      cacheReadDiscount: 0.5, // OpenAI's 50% rate, hypothetically
    });
    // fresh 1M @ $1 = $1
    // cached 1M @ $0.50 = $0.50
    expect(r.cost).toBeCloseTo(1.5, 6);
  });

  it('default cacheReadDiscount is 0.10', () => {
    expect(DEFAULT_CACHE_READ_DISCOUNT).toBe(0.10);
  });
});

describe('totalInputTokens — protocol-aware sum', () => {
  it('Anthropic: total = fresh + cached', () => {
    expect(totalInputTokens({ inputTokens: 4000, cachedInputTokens: 13000, protocol: 'anthropic' })).toBe(17000);
  });

  it('OpenAI: total = max(prompt_tokens, cached) — prompt_tokens already includes cached', () => {
    expect(totalInputTokens({ inputTokens: 17000, cachedInputTokens: 13000, protocol: 'openai' })).toBe(17000);
  });

  it('handles zero / missing fields', () => {
    expect(totalInputTokens({})).toBe(0);
    expect(totalInputTokens({ inputTokens: 0, cachedInputTokens: 0 })).toBe(0);
  });
});
