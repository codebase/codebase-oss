/**
 * Per-build token accounting, bucketed by the model that produced the tokens.
 *
 * A build is not served by one model: repair escalation runs Pro after the
 * cheap model failed QA, provider fallback can move a stream mid-build, and
 * subagents run on their own model. Billing the aggregate at any single
 * model's price is wrong in one direction or the other (H2). Every usage
 * event lands in the aggregate and in a bucket for the model that was
 * actually streaming. Live budgets and the final debit must both price
 * each segment at its own card.
 */

import { calculateBuildCost } from '../../lib/pricing.js';
import { buildRunFor } from '../buildRun.js';

const EMPTY = () => ({ input: 0, output: 0, cachedInput: 0 });

/** Anthropic prices a prompt-cache write at 1.25x the input rate. */
export const CACHE_WRITE_INPUT_MULTIPLIER = 1.25;

/**
 * Normalize a provider usage payload. OpenAI reports
 * prompt_tokens_details.cached_tokens, Anthropic cache_read_input_tokens,
 * Google cached_content_token_count. Anthropic cache writes
 * (cache_creation_input_tokens) sit outside its input_tokens and are kept as
 * cacheWriteInput, present only when non-zero.
 */
export function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return EMPTY();
  const cacheWriteInput = Number(usage.prompt_tokens_details?.cache_write_tokens
    ?? usage.cache_creation_input_tokens) || 0;
  const reportedCost = typeof usage.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0;
  return {
    input: Number(usage.prompt_tokens) || 0,
    output: Number(usage.completion_tokens) || 0,
    cachedInput: Number(
      usage.prompt_tokens_details?.cached_tokens
      || usage.cache_read_input_tokens
      || usage.cached_content_token_count
      || 0,
    ) || 0,
    ...(cacheWriteInput > 0 ? { cacheWriteInput } : {}),
    ...(reportedCost ? { providerCostUsd: usage.cost, providerCostIncomplete: usage.costIsPartial === true } : {}),
  };
}

/**
 * Input tokens to price for a segment. debitCredits has no cache-write field,
 * so an Anthropic-protocol segment's cache writes are folded into its fresh
 * input at their 1.25x premium. Other protocols count cached prompt tokens
 * inside prompt_tokens already.
 */
export function billableInputTokens(segment, protocol) {
  const writes = Number(segment?.cacheWriteInput) || 0;
  const input = Number(segment?.input) || 0;
  if (writes <= 0 || protocol !== 'anthropic') return input;
  return input + Math.ceil(writes * CACHE_WRITE_INPUT_MULTIPLIER);
}

/**
 * Add already-normalized usage to the build run's token accumulator.
 * No-op when no build is in flight (the run's tokens are null once it is
 * debited — see creditDebiting's finally block — and there is no run between
 * builds).
 *
 * @param {object} target — the build run, or the session it belongs to
 * @param {{input:number, output:number, cachedInput:number}} usage
 * @param {string} [modelId] — the model that served these tokens (the USAGE
 *   event's model). Defaults to the routing receipt's actualModel, else the
 *   build's model, for callers that cannot know it.
 */
export function recordBuildUsage(target, usage, modelId) {
  const run = buildRunFor(target);
  const tokens = run?.tokens;
  if (!tokens) return;
  const model = modelId || run.routingReceipt?.actualModel || run.model || 'unknown';

  tokens.input += usage.input;
  tokens.output += usage.output;
  tokens.cachedInput += usage.cachedInput;

  tokens.byModel ??= {};
  const bucket = (tokens.byModel[model] ??= EMPTY());
  const hadUsage = bucket.input > 0 || bucket.output > 0 || bucket.cachedInput > 0
    || bucket.cacheWriteInput > 0 || bucket.providerCostUsd !== undefined;
  const hasCost = typeof usage.providerCostUsd === 'number'
    && Number.isFinite(usage.providerCostUsd) && usage.providerCostUsd >= 0;
  if (hasCost || bucket.providerCostUsd !== undefined) {
    bucket.providerCostIncomplete = bucket.providerCostIncomplete === true
      || usage.providerCostIncomplete === true || !hasCost
      || (hadUsage && bucket.providerCostUsd === undefined);
    bucket.providerCostUsd = (bucket.providerCostUsd ?? 0) + (hasCost ? usage.providerCostUsd : 0);
  }
  bucket.input += usage.input;
  bucket.output += usage.output;
  bucket.cachedInput += usage.cachedInput;

  if (usage.cacheWriteInput > 0) {
    tokens.cacheWriteInput = (tokens.cacheWriteInput || 0) + usage.cacheWriteInput;
    bucket.cacheWriteInput = (bucket.cacheWriteInput || 0) + usage.cacheWriteInput;
  }
}

/**
 * Segments to price, one per model with non-zero usage. Accumulators that
 * predate bucketing (or never saw a model) collapse to a single segment at
 * the given fallback model.
 */
export function buildTokenSegments(tokens, fallbackModel) {
  if (!tokens) return [];
  const hasUsage = (t) => t.input > 0 || t.output > 0 || t.cachedInput > 0
    || t.cacheWriteInput > 0 || t.providerCostUsd > 0;
  const segment = (model, t) => ({
    model,
    input: t.input,
    output: t.output,
    cachedInput: t.cachedInput,
    ...(t.cacheWriteInput > 0 ? { cacheWriteInput: t.cacheWriteInput } : {}),
    ...(t.providerCostUsd !== undefined ? {
      providerCostUsd: t.providerCostUsd, providerCostIncomplete: t.providerCostIncomplete === true,
    } : {}),
  });
  const buckets = Object.entries(tokens.byModel || {})
    .filter(([, t]) => hasUsage(t))
    .map(([model, t]) => segment(model, t));
  if (buckets.length > 0) return buckets;
  if (!hasUsage(tokens)) return [];
  return [segment(fallbackModel, tokens)];
}

/** Only OpenRouter's complete usage.cost replaces the conservative rate card. */
export function reportedProviderCost(segment, resolved) {
  if (resolved?.provider !== 'openrouter' || segment?.providerCostIncomplete === true
    || typeof segment?.providerCostUsd !== 'number' || !Number.isFinite(segment.providerCostUsd)
    || segment.providerCostUsd < 0) return null;
  return segment.providerCostUsd * (resolved.model?.providerCostMultiplier ?? 1);
}

/** Conservative live budget, never reduced by a discounted provider expense. */
export function estimateBuildTokenCost(tokens, fallbackModel, resolveModelFn, atMs = Date.now()) {
  return buildTokenSegments(tokens, fallbackModel).reduce((total, segment) => {
    const resolved = resolveModelFn(segment.model);
    const reported = reportedProviderCost(segment, resolved);
    const protocol = resolved?.protocol || 'openai';
    const estimate = calculateBuildCost({
      pricing: resolved?.model,
      protocol,
      inputTokens: billableInputTokens(segment, protocol),
      cachedInputTokens: segment.cachedInput,
      outputTokens: segment.output,
      atMs,
    }).cost;
    return total + Math.max(estimate, reported ?? 0);
  }, 0);
}
