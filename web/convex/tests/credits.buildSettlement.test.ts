import { describe, expect, it } from 'vitest';
import { internal } from '../_generated/api';
import { testAs } from './auth.helpers';

async function setup() {
  const t = testAs('buyer');
  await t.mutation(internal.plans.seed, {});
  await t.mutation(internal.credits.ensureUser, { userId: 'buyer' });
  await t.run(async (ctx) => {
    for (const modelId of ['a', 'b']) await ctx.db.insert('modelPricing', {
      modelId, provider: 'test', inputCostPerMtok: 0.1, outputCostPerMtok: 0.4,
      isCheap: true, isFree: false, updatedAt: 1,
    });
  });
  return t;
}
const segment = (model: string) => ({ model, inputTokens: 1_000_000,
  cachedInputTokens: 0, outputTokens: 0, inputTokensIncludeCached: true });
const args = {
  userId: 'buyer', debitKey: 'build:session:1234', chargeCredits: true,
  segments: [segment('a'), segment('b')],
  usageLog: { sessionId: 'session', model: 'b', provider: 'test', inputTokens: 2_000_000,
    outputTokens: 0, buildType: 'follow_up', isCheapModel: true, buildOutcome: 'success',
    routing: { actualModel: 'b', costMicrodollars: 999 }, startedAt: 1, finishedAt: 2 },
};

describe('atomic build settlement', () => {
  it('commits all segments with one history row and replays without charging again', async () => {
    const t = await setup();
    const first = await t.mutation(internal.credits.settleBuildUsage, args);
    expect(first.creditsCharged).toBeGreaterThan(0);
    expect(first.creditsCharged).toBe(first.segments.reduce((sum: number, value: { creditsCharged: number }) => sum + value.creditsCharged, 0));
    expect(await t.mutation(internal.credits.settleBuildUsage, args)).toEqual(first);
    const rows = await t.run((ctx) => ctx.db.query('usageLog').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: 'b', creditsCharged: first.creditsCharged,
      costMicrodollars: first.costMicrodollars, routing: { costMicrodollars: first.costMicrodollars } });
    expect((await t.query(internal.credits.getBalance, { userId: 'buyer' })).creditsRemaining).toBe(1000 - first.creditsCharged);
    await expect(t.mutation(internal.credits.settleBuildUsage, { ...args, userId: 'other' })).rejects.toThrow('ownership mismatch');
  });

  it('rolls back earlier segments and receipts when a later segment fails', async () => {
    const t = await setup();
    await expect(t.mutation(internal.credits.settleBuildUsage, { ...args,
      segments: [segment('a'), { ...segment('b'), providerCostMicrodollars: -1 }] })).rejects.toThrow('Invalid provider cost');
    expect((await t.query(internal.credits.getBalance, { userId: 'buyer' })).creditsRemaining).toBe(1000);
    expect(await t.run((ctx) => ctx.db.query('usageLog').collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('creditDebits').collect())).toEqual([]);
  });

  it('attributes all segments to the initiating key exactly once', async () => {
    const t = await setup();
    const id = await t.run((ctx) => ctx.db.insert('apiKeys', { userId: 'buyer', keyHash: 'synthetic-hash',
      prefix: 'batch-key', name: 'synthetic key', scopes: ['builds:write'], environment: 'test',
      createdAt: 1, budgetCredits: 1000, creditsSpent: 0 }));
    const request = { ...args, apiKeyPrefix: 'batch-key' };
    const first = await t.mutation(internal.credits.settleBuildUsage, request);
    expect(await t.mutation(internal.credits.settleBuildUsage, request)).toEqual(first);
    expect((await t.run((ctx) => ctx.db.get(id)))?.creditsSpent).toBe(first.creditsCharged);
    expect(first.segments.at(-1)?.apiKeyCreditsSpent).toBe(first.creditsCharged);
  });

  it('honors a preexisting segment receipt during a rolling update', async () => {
    const t = await setup();
    const old = await t.mutation(internal.credits.debitCredits, { userId: 'buyer', ...segment('a'),
      debitKey: `${args.debitKey}:0:a`, chargeCredits: true });
    const settled = await t.mutation(internal.credits.settleBuildUsage, args);
    expect(settled.segments[0].creditsCharged).toBe(old.creditsCharged);
    expect((await t.query(internal.credits.getBalance, { userId: 'buyer' })).creditsRemaining).toBe(1000 - settled.creditsCharged);
    expect(await t.run((ctx) => ctx.db.query('usageLog').collect())).toHaveLength(1);
  });

  it('keeps waived failures uncharged while recording their expense once', async () => {
    const t = await setup();
    const settled = await t.mutation(internal.credits.settleBuildUsage, { ...args, chargeCredits: false,
      usageLog: { ...args.usageLog, buildOutcome: 'qa_failed' } });
    expect(settled.creditsCharged).toBe(0);
    expect(settled.costMicrodollars).toBeGreaterThan(0);
    expect((await t.query(internal.credits.getBalance, { userId: 'buyer' })).creditsRemaining).toBe(1000);
    expect(await t.run((ctx) => ctx.db.query('usageLog').collect())).toHaveLength(1);
  });

  it.each([0, 33])('refuses an invalid %s-segment batch before charging', async (count) => {
    const t = await setup();
    await expect(t.mutation(internal.credits.settleBuildUsage, { ...args,
      segments: Array.from({ length: count }, () => segment('a')) })).rejects.toThrow('Invalid build settlement');
    expect((await t.query(internal.credits.getBalance, { userId: 'buyer' })).creditsRemaining).toBe(1000);
  });

  it('records a flat image charge with the delivered image model in the same transaction', async () => {
    const t = await setup();
    const image = { userId: 'buyer', model: 'grid-image', inputTokens: 0, outputTokens: 0,
      fixedCredits: 20, debitKey: 'image:atomic', usageLog: { sessionId: 'image-session',
        model: 'image-delivered-model', provider: 'grid', inputTokens: 0, cachedInputTokens: 0,
        outputTokens: 0, buildType: 'image-generation', isCheapModel: false, buildOutcome: 'success', startedAt: 1, finishedAt: 2 } };
    const first = await t.mutation(internal.credits.debitCredits, image);
    expect(first.creditsCharged).toBe(20);
    expect(await t.mutation(internal.credits.debitCredits, image)).toEqual(first);
    const rows = await t.run((ctx) => ctx.db.query('usageLog').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: 'image-delivered-model', creditsCharged: 20 });
    expect((await t.query(internal.credits.getBalance, { userId: 'buyer' })).creditsRemaining).toBe(980);
  });
});
