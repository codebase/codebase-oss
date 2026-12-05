import { describe, expect, it, vi } from 'vitest';
import { MODEL_USAGE_PATH, autoBuildStats, fetchModelUsage, type ModelUsagePayload } from './modelUsage';

const payload: ModelUsagePayload = {
  generatedAt: 1, windowDays: 90, creditsPerDollar: 1000, x402: { priceUsd: 1, credits: 200 },
  auto: { id: 'd4f', name: 'Codebase Auto', measured: { builds: 163, median: 15, p25: 3, p75: 43, p90: 100, max: 400 } },
  models: [],
};

const respond = (status: number, body: unknown) =>
  vi.fn(async () => ({ ok: status === 200, status, json: async () => body })) as unknown as typeof fetch;

describe('fetchModelUsage', () => {
  it('reads the public usage endpoint uncached', async () => {
    const fetchImpl = respond(200, payload);
    expect(await fetchModelUsage({ fetchImpl, base: 'http://backend' })).toEqual(payload);
    expect(fetchImpl).toHaveBeenCalledWith(`http://backend${MODEL_USAGE_PATH}`, { cache: 'no-store' });
  });

  it('returns null on an error status, a malformed body, or a network failure', async () => {
    expect(await fetchModelUsage({ fetchImpl: respond(500, { error: 'down' }), base: 'http://b' })).toBeNull();
    expect(await fetchModelUsage({ fetchImpl: respond(200, { models: 'nope' }), base: 'http://b' })).toBeNull();
    const failing = vi.fn(async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
    expect(await fetchModelUsage({ fetchImpl: failing, base: 'http://b' })).toBeNull();
  });
});

describe('autoBuildStats', () => {
  it('extracts the measured Auto cost with its window', () => {
    expect(autoBuildStats(payload)).toEqual({ builds: 163, median: 15, p25: 3, p75: 43, p90: 100, max: 400, windowDays: 90 });
  });

  it('is null without a measurement, so pages fall back to the models page', () => {
    expect(autoBuildStats(null)).toBeNull();
    expect(autoBuildStats({ ...payload, auto: { ...payload.auto, measured: null } })).toBeNull();
    expect(autoBuildStats({ ...payload, auto: { ...payload.auto, measured: { ...payload.auto.measured!, builds: 0 } } })).toBeNull();
  });
});
