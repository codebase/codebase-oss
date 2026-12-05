/**
 * Build cost calculator.
 *
 * Pure function — given a model's pricing table and the token counts
 * the build accumulated, returns the wall-clock cost in USD. Used by:
 *
 *   - The per-build budget cap in `agent/buildEventProcessor.js`
 *     (was inline; extracted here to fix the Anthropic-semantics bug
 *     described below)
 *   - The sweep harness in `scripts/test-build.mjs` to populate the
 *     `cost_usd` column in `docs/benchmarks/sweep-history.csv`
 *
 * # The Anthropic vs OpenAI fresh/total bug this fixes
 *
 * OpenAI returns `usage.prompt_tokens` as the TOTAL input tokens, and
 * `prompt_tokens_details.cached_tokens` as the subset of those that
 * were cache-served. Total = fresh + cached.
 *
 * Anthropic returns `usage.input_tokens` as the FRESH input tokens
 * only. The cache contribution is reported separately on
 * `cache_read_input_tokens` (and `cache_creation_input_tokens`) and is
 * disjoint. Total = input_tokens + cache_read_input_tokens.
 *
 * The previous inline calc did `inputFull = inputTokens - cachedTokens`
 * unconditionally, which was correct for OpenAI and silently broken for
 * Anthropic — fresh tokens went negative, got clamped to 0, and the
 * fresh portion of the bill effectively cost nothing. On a cache-heavy
 * Anthropic build (~75% cache hit, our typical pattern post-Phase 0)
 * the budget cap saw 90%+ less cost than it should have.
 *
 * The helper takes `protocol` ('anthropic' | 'openai') and computes
 * the right thing. Default is 'openai' which matches the historical
 * inline behaviour for non-Anthropic callers.
 */

/**
 * Fallback cache-read discount for models without an explicit cached-input
 * rate. Provider pricing varies, so models with published cache pricing
 * should set `cachedInputCostPerMTok` instead.
 */
export const DEFAULT_CACHE_READ_DISCOUNT = 0.10;
export const DEEPSEEK_V4_PRICING_MODE = 'deepseek-v4-utc-peak-offpeak-v1';
const DEEPSEEK_WEEKEND_OFFPEAK_EFFECTIVE_AT = Date.UTC(2026, 7, 22, 16);

export function isDeepSeekOffPeak(atMs) {
  if (!Number.isFinite(atMs)) return false;
  if (atMs >= DEEPSEEK_WEEKEND_OFFPEAK_EFFECTIVE_AT) {
    const shanghaiDay = new Date(atMs + 8 * 60 * 60 * 1000).getUTCDay();
    if (shanghaiDay === 0 || shanghaiDay === 6) return true;
  }
  const hour = new Date(atMs).getUTCHours();
  return !((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
}

export function resolveScheduledPricing(pricing, atMs = Date.now()) {
  if (pricing?.pricingMode !== DEEPSEEK_V4_PRICING_MODE || !isDeepSeekOffPeak(atMs)) {
    return pricing || {};
  }
  return {
    ...pricing,
    inputCostPerMTok: pricing.offPeakInputCostPerMTok ?? pricing.inputCostPerMTok,
    cachedInputCostPerMTok:
      pricing.offPeakCachedInputCostPerMTok ?? pricing.cachedInputCostPerMTok,
    outputCostPerMTok: pricing.offPeakOutputCostPerMTok ?? pricing.outputCostPerMTok,
  };
}

/**
 * @typedef {object} ModelPricing
 * @property {number} inputCostPerMTok  - Standard input rate, USD per million tokens.
 * @property {number} [cachedInputCostPerMTok] - Cache-read rate, USD per million tokens.
 * @property {number} outputCostPerMTok - Output rate, USD per million tokens.
 */

/**
 * @typedef {object} CalculateBuildCostInput
 * @property {ModelPricing} pricing        - { inputCostPerMTok, outputCostPerMTok }
 * @property {number} inputTokens          - Raw input-tokens count from the API usage event.
 *                                            For Anthropic protocol this is fresh-only;
 *                                            for OpenAI protocol this is total (incl. cached).
 * @property {number} cachedInputTokens    - Cache-served input tokens (always a count, never a fraction).
 * @property {number} outputTokens         - Output tokens.
 * @property {'anthropic'|'openai'} [protocol='openai'] - Which semantics `inputTokens` follows.
 * @property {number} [cacheReadDiscount=0.10] - Cache-read rate as a fraction of input rate.
 * @property {number} [atMs] - Billing timestamp for scheduled provider rates.
 */

/**
 * @typedef {object} BuildCostBreakdown
 * @property {number} cost              - Total cost in USD.
 * @property {number} freshInputTokens  - The disambiguated fresh-only count.
 * @property {number} freshInputCost    - Fresh input dollars.
 * @property {number} cachedInputCost   - Cached input dollars.
 * @property {number} outputCost        - Output dollars.
 */

/**
 * @param {CalculateBuildCostInput} input
 * @returns {BuildCostBreakdown}
 */
export function calculateBuildCost({
  pricing,
  inputTokens = 0,
  cachedInputTokens = 0,
  outputTokens = 0,
  protocol = 'openai',
  cacheReadDiscount = DEFAULT_CACHE_READ_DISCOUNT,
  atMs = Date.now(),
}) {
  const effectivePricing = resolveScheduledPricing(pricing, atMs);
  const inputRate = effectivePricing?.inputCostPerMTok ?? 0;
  const cachedInputRate = effectivePricing?.cachedInputCostPerMTok
    ?? inputRate * cacheReadDiscount;
  const outputRate = effectivePricing?.outputCostPerMTok ?? 0;

  const cached = Math.max(0, Number(cachedInputTokens) || 0);
  const rawInput = Math.max(0, Number(inputTokens) || 0);
  const output = Math.max(0, Number(outputTokens) || 0);

  // Disambiguate the fresh count based on which API semantics the raw
  // inputTokens follows.
  const freshInputTokens = protocol === 'anthropic'
    ? rawInput
    : Math.max(0, rawInput - cached);

  const freshInputCost = (freshInputTokens * inputRate) / 1e6;
  const cachedInputCost = (cached * cachedInputRate) / 1e6;
  const outputCost = (output * outputRate) / 1e6;
  const cost = freshInputCost + cachedInputCost + outputCost;

  return {
    cost,
    freshInputTokens,
    freshInputCost,
    cachedInputCost,
    outputCost,
  };
}

/**
 * Convenience: compute total input tokens including cache, regardless
 * of protocol semantics. Useful for "did this build hit the context
 * window" checks where you want fresh + cached.
 *
 * @param {{inputTokens?:number, cachedInputTokens?:number, protocol?:string}} input
 * @returns {number}
 */
export function totalInputTokens({
  inputTokens = 0,
  cachedInputTokens = 0,
  protocol = 'openai',
}) {
  const cached = Math.max(0, Number(cachedInputTokens) || 0);
  const raw = Math.max(0, Number(inputTokens) || 0);
  return protocol === 'anthropic' ? raw + cached : Math.max(raw, cached);
}
