import { describe, expect, it, vi } from 'vitest';
import { createAnthropicSseUsageCollector, createInferenceUsageMeter, settleInferenceUsage } from '../services/inferenceUsage.js';

describe('settleInferenceUsage', () => {
  it('gives every call its own debit idempotency key', async () => {
    const debitCredits = vi.fn().mockResolvedValue({ costMicrodollars: 0, creditsCharged: 0 });
    const logUsage = vi.fn().mockResolvedValue(undefined);
    const call = { userId: 'u', sessionId: 's', model: 'm', provider: 'p', inputTokens: 1, outputTokens: 1 };
    await settleInferenceUsage(call, { debitCredits, logUsage });
    await settleInferenceUsage(call, { debitCredits, logUsage });
    const keys = debitCredits.mock.calls.map((c) => c[1].debitKey);
    expect(keys[0]).toMatch(/^inference:/);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('debits token cost and writes a dashboard-visible CLI ledger row', async () => {
    const debitCredits = vi.fn().mockResolvedValue({
      costMicrodollars: 1234,
      creditsCharged: 2,
    });
    const logUsage = vi.fn().mockResolvedValue(undefined);

    await settleInferenceUsage({
      userId: 'developer@example.com',
      sessionId: 'cli:request-1',
      model: 'q27fp8',
      provider: 'codebase-qwen',
      inputTokens: 12_345.9,
      cachedInputTokens: 2_000,
      outputTokens: 678.2,
      isCheap: true,
    }, { debitCredits, logUsage });

    expect(debitCredits).toHaveBeenCalledWith('developer@example.com', {
      model: 'q27fp8',
      inputTokens: 12_345,
      cachedInputTokens: 2_000,
      outputTokens: 678,
      inputTokensIncludeCached: true,
      chargeCredits: true,
      debitKey: expect.stringMatching(/^inference:/),
      usageLog: expect.objectContaining({
        sessionId: 'cli:request-1', provider: 'codebase-qwen',
        inputTokens: 12_345, cachedInputTokens: 2_000, outputTokens: 678,
        buildType: 'cli-inference', buildOutcome: 'success', isCheapModel: true,
      }),
    });
    expect(logUsage).not.toHaveBeenCalled();
  });

  it('tells the debit that Anthropic input counts are fresh-only so cached tokens are not subtracted twice', async () => {
    const debitCredits = vi.fn().mockResolvedValue({ costMicrodollars: 0, creditsCharged: 0 });
    const logUsage = vi.fn().mockResolvedValue(undefined);

    await settleInferenceUsage({
      userId: 'developer@example.com',
      sessionId: 'cli:request-2',
      model: 'claude-sonnet-5',
      provider: 'anthropic',
      protocol: 'anthropic',
      inputTokens: 1_000,
      cachedInputTokens: 4_000,
      outputTokens: 10,
      isCheap: false,
    }, { debitCredits, logUsage });

    expect(debitCredits).toHaveBeenCalledWith('developer@example.com', expect.objectContaining({
      inputTokens: 1_000,
      cachedInputTokens: 4_000,
      inputTokensIncludeCached: false,
    }));
  });

  it('normalizes invalid token counts and clamps cached input to total input', async () => {
    const debitCredits = vi.fn().mockResolvedValue({
      costMicrodollars: 0,
      creditsCharged: 0,
    });
    const logUsage = vi.fn().mockResolvedValue(undefined);

    await settleInferenceUsage({
      userId: 'developer@example.com',
      sessionId: 'cli:request-2',
      model: 'd4f',
      provider: 'codebase',
      inputTokens: 10,
      cachedInputTokens: 50,
      outputTokens: Number.NaN,
      isCheap: true,
    }, { debitCredits, logUsage });

    expect(debitCredits).toHaveBeenCalledWith(
      'developer@example.com',
      expect.objectContaining({ inputTokens: 10, cachedInputTokens: 10, outputTokens: 0 }),
    );
  });

  it('collects Anthropic usage across split SSE chunks', () => {
    const collector = createAnthropicSseUsageCollector();
    collector.push(Buffer.from('event: message_start\ndata: {"message":{"usage":{"input_tokens":120,'));
    collector.push(Buffer.from('"cache_read_input_tokens":40,"output_tokens":1}}}\n\n'));
    collector.push(Buffer.from('event: message_delta\ndata: {"usage":{"output_tokens":75}}\n\n'));

    expect(collector.finish()).toEqual({
      inputTokens: 120,
      cachedInputTokens: 40,
      outputTokens: 75,
    });
  });

  it('charges Anthropic cache writes at the existing premium and logs the unweighted count', async () => {
    const debitCredits = vi.fn().mockResolvedValue({ creditsCharged: 10 });
    const logUsage = vi.fn();
    await settleInferenceUsage({
      userId: 'u', sessionId: 's', model: 'm', provider: 'anthropic', protocol: 'anthropic',
      inputTokens: 100, cachedInputTokens: 400, cacheWriteInputTokens: 200, outputTokens: 10,
    }, { debitCredits, logUsage });
    expect(debitCredits.mock.calls[0][1]).toMatchObject({ inputTokens: 350, cachedInputTokens: 400, inputTokensIncludeCached: false });
    expect(debitCredits.mock.calls[0][1].usageLog).toMatchObject({ inputTokens: 100, cacheWriteInputTokens: 200 });
    expect(logUsage).not.toHaveBeenCalled();
  });

  it.each([
    ['openrouter', false, 0, 1.055, true],
    ['openrouter', true, 0.01, 1.055, false],
    ['other', false, 0.01, 1.055, false],
    ['openrouter', false, Number.NaN, 1.055, false],
    ['openrouter', false, -1, 1.055, false],
    ['openrouter', false, 0.01, Number.NaN, false],
  ])('accepts complete reported expense only from OpenRouter (%s/%s/%s/%s)', async (provider, incomplete, cost, multiplier, overrides) => {
    const debitCredits = vi.fn().mockResolvedValue({ creditsCharged: 1 });
    await settleInferenceUsage({
      userId: 'u', sessionId: 's', model: 'm', provider,
      inputTokens: 100, outputTokens: 10, providerCostUsd: cost,
      providerCostIncomplete: incomplete, providerCostMultiplier: multiplier,
    }, { debitCredits, logUsage: vi.fn() });
    if (overrides) expect(debitCredits.mock.calls[0][1].providerCostMicrodollars).toBe(0);
    else expect(debitCredits.mock.calls[0][1]).not.toHaveProperty('providerCostMicrodollars');
  });

  it('collects cache-write-only Anthropic usage', () => {
    const collector = createAnthropicSseUsageCollector();
    collector.push(Buffer.from('data: {"message":{"usage":{"input_tokens":0,"cache_creation_input_tokens":200}}}\n\n'));
    expect(collector.finish()).toEqual({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 200 });
  });
});

describe('inference attempt usage meter', () => {
  const resolved = { provider: 'p', protocol: 'openai', model: { id: 'upstream', costTier: 'cheap' } };
  const estimate = { inputTokens: 50, outputTokens: 100, credits: 2 };
  const meter = () => createInferenceUsageMeter({ model: 'alias', resolved, estimate,
    resolveModelFn: (model: string) => ({ provider: 'anthropic', protocol: 'anthropic', model: { id: model } }) });

  it('does not turn empty or malformed usage into a reported zero-token call', () => {
    const usage = meter();
    usage.record({ usage: {} });
    usage.record({ usage: { prompt_tokens: Number.NaN, completion_tokens: -1 } });
    expect(usage.estimated).toBe(true);
    expect(usage.segments()[0]).toMatchObject({ inputTokens: 50, outputTokens: 100 });
  });

  it('honors a genuine reported zero-token call instead of billing the estimate', () => {
    const usage = meter();
    usage.record({ usage: { prompt_tokens: 0, completion_tokens: 0 } });
    expect(usage.estimated).toBe(false);
    expect(usage.segments()[0]).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  });

  it('keeps usage from before a restart without applying it to the next attempt', () => {
    const usage = meter();
    usage.record({ usage: { prompt_tokens: 10, completion_tokens: 2 } });
    usage.restart();
    usage.record({ usage: { prompt_tokens: 20, completion_tokens: 3 } });
    expect(usage.segments().map((s: any) => s.inputTokens)).toEqual([10, 20]);
    expect(usage.responseUsage().total_tokens).toBe(35);
  });

  it('preserves a primary alias and follows the authorized fallback model', () => {
    const usage = meter();
    usage.record({ servedModel: 'upstream', usage: { prompt_tokens: 10 } });
    usage.selectModel('other');
    usage.record({ servedModel: 'other', usage: { prompt_tokens: 20 } });
    expect(usage.segments().map((s: any) => s.model)).toEqual(['alias', 'other']);
  });

  it('does not let provider payloads switch the billing model without admission', () => {
    const usage = meter();
    expect(() => usage.record({ servedModel: 'other', usage: { prompt_tokens: 20 } })).toThrow('authorized model');
    expect(usage.started).toBe(false);
  });

  it('normalizes Anthropic fresh/read/write counts for the OpenAI-compatible response', () => {
    const usage = meter();
    usage.selectModel('other');
    usage.record({ usage: { prompt_tokens: 20, completion_tokens: 3, cache_read_input_tokens: 100, cache_creation_input_tokens: 40 } });
    expect(usage.responseUsage()).toMatchObject({ prompt_tokens: 160, completion_tokens: 3,
      prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 40 } });
    expect(usage.segments()[0]).toMatchObject({ inputTokens: 20, cachedInputTokens: 100, cacheWriteInputTokens: 40 });
  });

  it('ignores an expense that does not cover a later token snapshot', () => {
    const usage = meter();
    usage.record({ usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.01 } });
    usage.record({ usage: { prompt_tokens: 10, completion_tokens: 3 } });
    expect(usage.segments()[0].providerCostIncomplete).toBe(true);
    usage.record({ usage: { prompt_tokens: 10, completion_tokens: 3, cost: 0.02 } });
    expect(usage.segments()[0]).toMatchObject({ providerCostIncomplete: false, providerCostUsd: 0.02 });
  });
});
