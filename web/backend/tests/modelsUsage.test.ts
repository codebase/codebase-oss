/**
 * GET /api/v1/models/usage: the public, cached merge of the curated model
 * registry with measured credits per build. The page built on it must never
 * show a hidden model or a hand-typed number, so the merge is checked
 * against the real registry and the estimate math is pinned here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { getFunctionName } from 'convex/server';

const { mockConvexQuery } = vi.hoisted(() => ({ mockConvexQuery: vi.fn() }));
vi.mock('../lib/convexClient.js', () => ({ convexQuery: (...args: any[]) => mockConvexQuery(...args) }));
vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (_req: any, res: any) => res.status(401).json({ error: 'unauthorized' }),
}));

import modelsRoutes from '../routes/v1/models.js';
import { mergeModelUsage, relativeRate, estimateMedian, modelUsageCache } from '../lib/modelUsage.js';
import { getAllModels, PROVIDERS } from '../providers/registry.js';
import { invokeJson } from './helpers/expressHarness.ts';

const RETAIL = [
  { modelId: 'd4f', retailInputPerMtok: 0.5, retailOutputPerMtok: 2, tier: 'commodity' },
  { modelId: 'deepseek-v4-pro', retailInputPerMtok: 2, retailOutputPerMtok: 6, tier: 'premium' },
  { modelId: 'kimi-k3', retailInputPerMtok: 5, retailOutputPerMtok: 24, tier: 'premium' },
  { modelId: 'MiniMax-M3', retailInputPerMtok: 0.5, retailOutputPerMtok: 2, tier: 'premium' },
];
const STATS = {
  windowDays: 90, since: 1, generatedAt: 2, rowsScanned: 3, truncated: false,
  models: [
    { model: 'd4f', builds: 163, p25: 3, median: 15, p75: 43, p90: 100, max: 400, firstSeen: 1, lastSeen: 2 },
    { model: 'deepseek-v4-pro', builds: 26, p25: 30, median: 50, p75: 74, p90: 262, max: 300, firstSeen: 1, lastSeen: 2 },
    { model: 'claude-opus-5-5', builds: 2, p25: 900, median: 900, p75: 900, p90: 900, max: 900, firstSeen: 1, lastSeen: 2 },
  ],
};
const CURATED = getAllModels({ includeUnavailable: true });

function answer(ref: any) {
  const name = getFunctionName(ref);
  if (name === 'modelUsageStats:perModel') return STATS;
  if (name === 'modelRetailPricing:list') return RETAIL;
  throw new Error(`unexpected query ${name}`);
}

describe('estimate math', () => {
  it('compares retail output rates to Codebase Auto', () => {
    expect(relativeRate({ retailOutputPerMtok: 6 }, { retailOutputPerMtok: 2 })).toBe(3);
    expect(relativeRate({ retailOutputPerMtok: 0.87 }, { retailOutputPerMtok: 2 })).toBe(0.44);
    expect(relativeRate(null, { retailOutputPerMtok: 2 })).toBeNull();
  });

  it('scales the measured Auto median by the output-rate ratio, never below one credit', () => {
    expect(estimateMedian(15, 12)).toBe(180);
    expect(estimateMedian(15, 0.44)).toBe(7);
    expect(estimateMedian(1, 0.01)).toBe(1);
    expect(estimateMedian(null, 3)).toBeNull();
    expect(estimateMedian(15, null)).toBeNull();
  });
});

describe('mergeModelUsage', () => {
  const merged = mergeModelUsage({ models: CURATED, retail: RETAIL, stats: STATS, x402: { priceUsd: 1, credits: 200 } });

  it('renders exactly the curated registry, in registry order, without hidden models', () => {
    expect(merged.models.map((m) => m.id)).toEqual(CURATED.map((m) => m.id));
    const hidden = new Set<string>();
    for (const [providerId, provider] of Object.entries(PROVIDERS as Record<string, any>)) {
      for (const model of provider.models) if (provider.hidden || model.hidden) hidden.add(`${providerId}:${model.id}`);
    }
    for (const model of merged.models) expect(hidden.has(`${model.provider}:${model.id}`)).toBe(false);
    expect(merged.models.some((m) => m.id === 'claude-opus-5-5')).toBe(false);
    expect(JSON.stringify(merged)).not.toMatch(/claude|anthropic|openai|gpt-5|gemini/i);
  });

  it('marks measured models and estimates the rest from the Auto median', () => {
    const auto = merged.models.find((m) => m.id === 'd4f')!;
    expect(auto).toMatchObject({
      name: 'Codebase Auto', relativeRate: 1, estimate: null,
      retail: { inputPerMtok: 0.5, outputPerMtok: 2, tier: 'commodity' },
      measured: { builds: 163, median: 15, p25: 3, p75: 43, p90: 100, max: 400 },
    });
    expect(auto).not.toHaveProperty('firstSeen');
    expect(merged.auto).toEqual({ id: 'd4f', name: 'Codebase Auto', measured: auto.measured });

    const pro = merged.models.find((m) => m.id === 'deepseek-v4-pro')!;
    expect(pro.measured?.median).toBe(50);
    expect(pro.relativeRate).toBe(3);
    expect(pro.estimate).toBeNull();

    const kimi = merged.models.find((m) => m.id === 'kimi-k3')!;
    expect(kimi.measured).toBeNull();
    expect(kimi.relativeRate).toBe(12);
    expect(kimi.estimate).toEqual({ median: 180, estimated: true, basis: 'auto-median-x-output-rate' });

    const unpriced = merged.models.find((m) => !RETAIL.some((r) => r.modelId === m.id))!;
    expect(unpriced).toMatchObject({ retail: null, relativeRate: null, estimate: null });
  });

  it('carries the conversion facts the pages compute from', () => {
    expect(merged).toMatchObject({ windowDays: 90, creditsPerDollar: 1000, x402: { priceUsd: 1, credits: 200 } });
    expect(merged.models.every((m) => typeof m.description === 'string' && m.description.length > 0)).toBe(true);
  });

  it('survives a missing stats or retail payload', () => {
    const bare = mergeModelUsage({ models: CURATED, retail: null, stats: null, x402: null });
    expect(bare.auto).toEqual({ id: 'd4f', name: 'Codebase Auto', measured: null });
    expect(bare.models.every((m) => m.measured === null && m.estimate === null && m.retail === null)).toBe(true);
    expect(bare.x402).toBeNull();
  });
});

describe('GET /api/v1/models/usage', () => {
  const app = express();
  app.use(modelsRoutes);
  const get = () => invokeJson(app, 'GET', '/api/v1/models/usage');

  beforeEach(() => {
    modelUsageCache.clear();
    mockConvexQuery.mockReset().mockImplementation(async (ref: any) => answer(ref));
  });
  afterEach(() => vi.useRealTimers());

  it('is public and returns the merged payload with a five-minute cache header', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    const body = res.json as any;
    expect(body.auto.measured.median).toBe(15);
    expect(body.models.map((m: any) => m.id)).toEqual(CURATED.map((m) => m.id));
    expect(mockConvexQuery).toHaveBeenCalledTimes(2);
    expect(mockConvexQuery.mock.calls.map(([ref]) => getFunctionName(ref)).sort())
      .toEqual(['modelRetailPricing:list', 'modelUsageStats:perModel']);
    expect(mockConvexQuery.mock.calls.find(([ref]) => getFunctionName(ref) === 'modelUsageStats:perModel')?.[1])
      .toEqual({ days: 90 });
  });

  it('serves from memory for five minutes, then refreshes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-05T00:00:00Z'));
    await get();
    await get();
    expect(mockConvexQuery).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date('2026-11-05T00:04:59Z'));
    await get();
    expect(mockConvexQuery).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date('2026-11-05T00:05:01Z'));
    await get();
    expect(mockConvexQuery).toHaveBeenCalledTimes(4);
  });

  it('still lists the curated models when Convex is unreachable, without caching the gap', async () => {
    mockConvexQuery.mockRejectedValue(new Error('convex down'));
    const res = await get();
    expect(res.status).toBe(200);
    const body = res.json as any;
    expect(body.auto.measured).toBeNull();
    expect(body.models.length).toBe(CURATED.length);
    expect(body.models.every((m: any) => m.measured === null && m.estimate === null)).toBe(true);
    mockConvexQuery.mockImplementation(async (ref: any) => answer(ref));
    expect(((await get()).json as any).auto.measured.median).toBe(15);
  });

  it('keeps the existing model listing behind an API key', async () => {
    expect((await invokeJson(app, 'GET', '/api/v1/models')).status).toBe(401);
  });
});
