import { describe, expect, it } from 'vitest';
import { autoBuildsFor, costCell, orderedRows, relativeLabel, retailLabel, x402Builds } from './modelRows';
import type { ModelUsagePayload, ModelUsageRow } from '@/lib/modelUsage';

const row = (overrides: Partial<ModelUsageRow>): ModelUsageRow => ({
  id: 'x', name: 'X', provider: 'p', providerName: 'P', description: 'd', costTier: null, available: true,
  retail: null, relativeRate: null, measured: null, estimate: null, ...overrides,
});

describe('costCell', () => {
  it('shows the measured middle half, the median, and the sample size', () => {
    expect(costCell(row({ measured: { builds: 163, median: 15, p25: 3, p75: 43, p90: 100, max: 400 } }))).toEqual({
      range: '3–43 credits', median: 'median 15', basis: 'measured from 163 builds', estimated: false,
    });
    expect(costCell(row({ measured: { builds: 1, median: 9, p25: 9, p75: 9, p90: 9, max: 9 } })).basis).toBe('measured from 1 build');
  });

  it('flags an estimate and says why there is no measurement', () => {
    expect(costCell(row({ estimate: { median: 180, estimated: true, basis: 'auto-median-x-output-rate' } }))).toEqual({
      range: 'about 180 credits', median: null, basis: 'estimated, no builds yet', estimated: true,
    });
    expect(costCell(row({}))).toEqual({ range: null, median: null, basis: 'no rate published yet', estimated: false });
    expect(costCell(row({ retail: { inputPerMtok: 0.5, outputPerMtok: 2, tier: 'commodity' } })).basis).toBe('not measured yet');
  });
});

describe('labels', () => {
  it('formats the relative rate and retail card', () => {
    expect(relativeLabel(1)).toBe('1×');
    expect(relativeLabel(3)).toBe('3×');
    expect(relativeLabel(0.44)).toBe('0.44×');
    expect(relativeLabel(3.5)).toBe('3.5×');
    expect(relativeLabel(null)).toBe('—');
    expect(retailLabel({ inputPerMtok: 0.5, outputPerMtok: 2, tier: 'commodity' })).toBe('$0.50 in / $2.00 out');
    expect(retailLabel(null)).toBe('—');
  });
});

describe('build arithmetic', () => {
  it('rounds builds per balance down and refuses an unknown median', () => {
    expect(autoBuildsFor(200, 15)).toBe(13);
    expect(autoBuildsFor(1000, 15)).toBe(66);
    expect(autoBuildsFor(200, null)).toBeNull();
    expect(autoBuildsFor(200, 0)).toBeNull();
  });

  it('derives the x402 sentence from the payload, never from copy', () => {
    const payload = {
      x402: { priceUsd: 1, credits: 200 },
      auto: { id: 'd4f', name: 'Codebase Auto', measured: { builds: 163, median: 15, p25: 3, p75: 43, p90: 100, max: 400 } },
    };
    expect(x402Builds(payload)).toEqual({ priceUsd: 1, credits: 200, builds: 13 });
    expect(x402Builds({ ...payload, x402: null })).toBeNull();
    expect(x402Builds({ ...payload, auto: { ...payload.auto, measured: null } })).toBeNull();
  });
});

describe('orderedRows', () => {
  it('puts Codebase Auto first and keeps registry order after it', () => {
    const payload = {
      generatedAt: 0, windowDays: 90, creditsPerDollar: 1000, x402: null,
      auto: { id: 'd4f', name: 'Codebase Auto', measured: null },
      models: [row({ id: 'a' }), row({ id: 'd4f' }), row({ id: 'b' })],
    } satisfies ModelUsagePayload;
    expect(orderedRows(payload).map((m) => m.id)).toEqual(['d4f', 'a', 'b']);
  });
});
