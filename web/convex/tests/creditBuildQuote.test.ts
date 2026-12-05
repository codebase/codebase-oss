import { describe, expect, it } from 'vitest';
import { internal } from '../_generated/api';
import { testAs } from './auth.helpers';

describe('build credit quotes', () => {
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1])('refuses invalid token counts: %s', async inputTokens => {
    const t = testAs('owner');
    await expect(t.query(internal.credits.quoteBuildCredits, {
      segments: [{ model: 'd4f', inputTokens, outputTokens: 0 }],
    })).rejects.toThrow('Invalid token counts');
  });

  it('bounds the quote batch and accepts an empty zero quote', async () => {
    const t = testAs('owner');
    expect(await t.query(internal.credits.quoteBuildCredits, { segments: [] })).toEqual({ credits: 0 });
    await expect(t.query(internal.credits.quoteBuildCredits, {
      segments: Array.from({ length: 33 }, () => ({ model: 'd4f', inputTokens: 0, outputTokens: 0 })),
    })).rejects.toThrow('Too many pricing segments');
  });

  it('quotes the observed 165-credit build at retail without debiting anything', async () => {
    const t = testAs('owner');
    await t.mutation(internal.credits.ensureUser, { userId: 'owner' });
    await t.mutation(internal.modelPricing.upsert, {
      modelId: 'd4f', provider: 'codebase', inputCostPerMtok: 0.025,
      outputCostPerMtok: 0.1, isCheap: true, isFree: false,
    });
    await t.mutation(internal.modelRetailPricing.upsert, {
      modelId: 'd4f', retailInputPerMtok: 0.5, retailOutputPerMtok: 2, tier: 'commodity',
    });
    const usage = { model: 'd4f', inputTokens: 287715, cachedInputTokens: 0, outputTokens: 10274 };
    expect(await t.query(internal.credits.quoteBuildCredits, { segments: [usage] })).toEqual({ credits: 165 });
    expect((await t.query(internal.credits.getBalance, { userId: 'owner' })).creditsRemaining).toBe(1000);
    expect(await t.mutation(internal.credits.debitCredits, { userId: 'owner', ...usage }))
      .toMatchObject({ creditsCharged: 165 });
  });

  it('matches per-segment rounding, cache prices and Anthropic fresh-input semantics', async () => {
    const t = testAs('owner');
    await t.mutation(internal.credits.ensureUser, { userId: 'owner' });
    await t.mutation(internal.modelPricing.upsert, {
      modelId: 'cached', provider: 'test', inputCostPerMtok: 1,
      cachedInputCostPerMtok: 0.1, outputCostPerMtok: 2, isCheap: false, isFree: false,
    });
    const segments = [
      { model: 'cached', inputTokens: 1000, cachedInputTokens: 900, outputTokens: 10 },
      { model: 'cached', inputTokens: 100, cachedInputTokens: 900, outputTokens: 10, inputTokensIncludeCached: false },
    ];
    const before = await t.query(internal.credits.getBalance, { userId: 'owner' });
    const quote = await t.query(internal.credits.quoteBuildCredits, { segments });
    let actual = 0;
    for (const segment of segments) {
      actual += (await t.mutation(internal.credits.debitCredits, { userId: 'owner', ...segment })).creditsCharged;
    }
    expect(quote.credits).toBe(actual);
    expect(before.creditsRemaining).toBe(1000);
  });
});
