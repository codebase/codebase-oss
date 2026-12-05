import { randomUUID } from 'node:crypto';
import { debitCredits } from './creditService.js';

function nonNegativeTokenCount(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

/** Cumulative usage snapshots belong to one attempt, not the whole fallback chain. */
export function createInferenceUsageMeter({ model, resolved, estimate, resolveModelFn }) {
  const attempts = [];
  let target = { model, resolved, estimate };
  let current = null;
  const selectModel = (modelId, nextEstimate = target.estimate) => {
    const nextResolved = modelId === resolved.model.id ? resolved : resolveModelFn(modelId);
    if (!nextResolved) throw new Error(`Cannot meter unregistered fallback model: ${modelId}`);
    target = { model: modelId === resolved.model.id ? model : modelId, resolved: nextResolved, estimate: nextEstimate };
    current = null;
  };
  return {
    selectModel,
    restart() { current = null; },
    record(chunk) {
      if (chunk.servedModel && chunk.servedModel !== target.resolved.model.id && chunk.servedModel !== target.model) {
        throw new Error('Provider usage model differs from the authorized model');
      }
      if (!current) {
        current = { ...target, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reported: false };
        attempts.push(current);
      }
      const usage = chunk.usage;
      if (!usage) return;
      const counts = {
        inputTokens: usage.prompt_tokens,
        cachedInputTokens: usage.prompt_tokens_details?.cached_tokens ?? usage.cache_read_input_tokens,
        cacheWriteInputTokens: usage.prompt_tokens_details?.cache_write_tokens ?? usage.cache_creation_input_tokens,
        outputTokens: usage.completion_tokens,
      };
      const previousTotal = current.inputTokens + current.cachedInputTokens + current.cacheWriteInputTokens + current.outputTokens;
      current.reported ||= Object.values(counts).some((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0);
      for (const [key, value] of Object.entries(counts)) current[key] = Math.max(current[key], nonNegativeTokenCount(value));
      if (typeof usage.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0) {
        current.providerCostUsd = usage.cost;
        current.providerCostIncomplete = usage.costIsPartial === true;
      } else if (current.providerCostUsd !== undefined
        && current.inputTokens + current.cachedInputTokens + current.cacheWriteInputTokens + current.outputTokens > previousTotal) {
        current.providerCostIncomplete = true;
      }
    },
    get started() { return attempts.length > 0; },
    get model() { return target.model; },
    get estimated() { return attempts.some((attempt) => !attempt.reported); },
    segments() {
      return attempts.map((attempt) => ({
        model: attempt.model,
        provider: attempt.resolved.provider,
        protocol: attempt.resolved.protocol,
        isCheap: attempt.resolved.model.costTier === 'cheap',
        inputTokens: attempt.reported ? attempt.inputTokens : attempt.estimate.inputTokens,
        cachedInputTokens: attempt.reported ? attempt.cachedInputTokens : 0,
        outputTokens: attempt.reported ? attempt.outputTokens : attempt.estimate.outputTokens,
        ...(attempt.cacheWriteInputTokens > 0 ? { cacheWriteInputTokens: attempt.cacheWriteInputTokens } : {}),
        ...(attempt.providerCostUsd !== undefined ? {
          providerCostUsd: attempt.providerCostUsd,
          providerCostIncomplete: attempt.providerCostIncomplete,
          providerCostMultiplier: attempt.resolved.model.providerCostMultiplier ?? 1,
        } : {}),
      }));
    },
    responseUsage() {
      const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } };
      for (const attempt of attempts) {
        const cached = attempt.resolved.protocol === 'anthropic' ? attempt.cachedInputTokens : Math.min(attempt.inputTokens, attempt.cachedInputTokens);
        usage.prompt_tokens += attempt.inputTokens + (attempt.resolved.protocol === 'anthropic' ? cached + attempt.cacheWriteInputTokens : 0);
        usage.completion_tokens += attempt.outputTokens;
        usage.prompt_tokens_details.cached_tokens += cached;
        usage.prompt_tokens_details.cache_write_tokens += attempt.cacheWriteInputTokens;
      }
      usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
      return usage;
    },
  };
}

/**
 * Settle one CLI/API inference attempt against metered credits and
 * append the same usage row consumed by the web usage dashboard.
 */
export async function settleInferenceUsage({
  userId,
  sessionId,
  model,
  provider,
  protocol = 'openai',
  inputTokens,
  cachedInputTokens = 0,
  cacheWriteInputTokens = 0,
  outputTokens,
  providerCostUsd,
  providerCostIncomplete = false,
  providerCostMultiplier = 1,
  isCheap,
  apiKeyPrefix,
  debitKey = `inference:${randomUUID()}`,
}, deps = { debitCredits }) {
  // Anthropic reports input_tokens as the FRESH count with cache reads
  // separate; OpenAI-style prompt_tokens includes them. Clamping cached to
  // input and telling the debit "includes cached" for Anthropic subtracted
  // the cache reads twice and under-billed every cache-heavy call (T1.8).
  const inputIncludesCached = protocol !== 'anthropic';
  const normalizedInput = nonNegativeTokenCount(inputTokens);
  const normalizedCached = inputIncludesCached
    ? Math.min(normalizedInput, nonNegativeTokenCount(cachedInputTokens))
    : nonNegativeTokenCount(cachedInputTokens);
  const normalizedOutput = nonNegativeTokenCount(outputTokens);
  const normalizedWrites = nonNegativeTokenCount(cacheWriteInputTokens);
  const reportedExpense = provider === 'openrouter' && !providerCostIncomplete
    && typeof providerCostUsd === 'number' && Number.isFinite(providerCostUsd) && providerCostUsd >= 0
    && Number.isFinite(providerCostMultiplier) && providerCostMultiplier >= 1
    ? Math.round(providerCostUsd * providerCostMultiplier * 1_000_000) : null;

  const debit = await deps.debitCredits(userId, {
    model,
    inputTokens: normalizedInput + (inputIncludesCached ? 0 : Math.ceil(normalizedWrites * 1.25)),
    cachedInputTokens: normalizedCached,
    outputTokens: normalizedOutput,
    inputTokensIncludeCached: inputIncludesCached,
    chargeCredits: true,
    // A call an API key made counts toward that key's spending limit.
    ...(apiKeyPrefix ? { apiKeyPrefix } : {}),
    // One key per call: a retried mutation for this call charges once.
    debitKey,
    ...(reportedExpense !== null ? { providerCostMicrodollars: reportedExpense } : {}),
    // Convex commits this row, the balance and the debit receipt together.
    usageLog: {
      sessionId,
      provider,
      inputTokens: normalizedInput,
      cachedInputTokens: normalizedCached,
      ...(normalizedWrites > 0 ? { cacheWriteInputTokens: normalizedWrites } : {}),
      outputTokens: normalizedOutput,
      buildType: 'cli-inference',
      isCheapModel: Boolean(isCheap),
      buildOutcome: 'success',
      startedAt: Date.now(),
      finishedAt: Date.now(),
    },
  });

  return debit;
}

export function createAnthropicSseUsageCollector() {
  let buffer = '';
  const usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };

  const consumeLine = (line) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try {
      const event = JSON.parse(payload);
      const eventUsage = event?.message?.usage ?? event?.usage;
      if (!eventUsage) return;
      usage.inputTokens = Math.max(usage.inputTokens, nonNegativeTokenCount(eventUsage.input_tokens));
      usage.cachedInputTokens = Math.max(
        usage.cachedInputTokens,
        nonNegativeTokenCount(eventUsage.cache_read_input_tokens),
      );
      usage.outputTokens = Math.max(usage.outputTokens, nonNegativeTokenCount(eventUsage.output_tokens));
      const writes = nonNegativeTokenCount(eventUsage.cache_creation_input_tokens);
      if (writes > 0) usage.cacheWriteInputTokens = Math.max(usage.cacheWriteInputTokens || 0, writes);
    } catch {
      // A split JSON line remains in buffer; a complete malformed event carries
      // no trustworthy billing usage and is ignored.
    }
  };

  return {
    push(chunk) {
      buffer += Buffer.isBuffer(chunk)
        ? chunk.toString('utf8')
        : Buffer.from(chunk).toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) consumeLine(line);
    },
    finish() {
      if (buffer) consumeLine(buffer);
      buffer = '';
      return { ...usage };
    },
  };
}
