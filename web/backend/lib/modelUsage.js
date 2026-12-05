/**
 * Merge the curated model registry with measured credits per build.
 *
 * The /models and /pricing pages render this payload, so every number in it
 * is either read from the billing ledger (`measured`) or derived from a
 * published retail rate and flagged (`estimate`). Nothing here is typed in.
 */
import { DEFAULT_MODEL } from '../providers/registry.js';

/** 1 credit = $0.001 of retail usage. */
export const CREDITS_PER_DOLLAR = 1000;
const CACHE_TTL_MS = 5 * 60 * 1000;

/** Retail output rate relative to Codebase Auto's, two decimals; null without a rate. */
export function relativeRate(retail, autoRetail) {
  const rate = retail?.retailOutputPerMtok;
  const autoRate = autoRetail?.retailOutputPerMtok;
  if (!(rate > 0) || !(autoRate > 0)) return null;
  return Math.round((rate / autoRate) * 100) / 100;
}

/**
 * A model with no measured builds gets Auto's measured median scaled by the
 * retail output-rate ratio. A floor of one credit matches the minimum charge.
 */
export function estimateMedian(autoMedian, ratio) {
  if (!(autoMedian > 0) || !(ratio > 0)) return null;
  return Math.max(1, Math.round(autoMedian * ratio));
}

function measuredFor(stat) {
  if (!stat || !(stat.builds >= 1)) return null;
  return { builds: stat.builds, median: stat.median, p25: stat.p25, p75: stat.p75, p90: stat.p90, max: stat.max };
}

/**
 * @param {object} input
 * @param {Array} input.models - registry rows from getAllModels (curated, non-hidden)
 * @param {Array|null} input.retail - modelRetailPricing rows
 * @param {object|null} input.stats - modelUsageStats.perModel result
 * @param {{priceUsd:number, credits:number}|null} input.x402
 */
export function mergeModelUsage({ models, retail, stats, x402, autoId = DEFAULT_MODEL }) {
  const retailById = new Map((retail ?? []).map((row) => [row.modelId, row]));
  const statsById = new Map((stats?.models ?? []).map((row) => [row.model, row]));
  const autoRetail = retailById.get(autoId) ?? null;
  const autoMeasured = measuredFor(statsById.get(autoId));
  const autoModel = models.find((m) => m.id === autoId);

  const rows = models.map((model) => {
    const retailRow = retailById.get(model.id) ?? null;
    const measured = measuredFor(statsById.get(model.id));
    const ratio = relativeRate(retailRow, autoRetail);
    const estimated = measured ? null : estimateMedian(autoMeasured?.median ?? null, ratio);
    return {
      id: model.id,
      name: model.name,
      provider: model.provider,
      providerName: model.providerName,
      description: model.description,
      costTier: model.costTier ?? null,
      available: model.available,
      retail: retailRow
        ? { inputPerMtok: retailRow.retailInputPerMtok, outputPerMtok: retailRow.retailOutputPerMtok, tier: retailRow.tier }
        : null,
      relativeRate: ratio,
      measured,
      estimate: estimated === null ? null : { median: estimated, estimated: true, basis: 'auto-median-x-output-rate' },
    };
  });

  return {
    generatedAt: stats?.generatedAt ?? Date.now(),
    windowDays: stats?.windowDays ?? null,
    creditsPerDollar: CREDITS_PER_DOLLAR,
    auto: { id: autoId, name: autoModel?.name ?? autoId, measured: autoMeasured },
    x402: x402 ? { priceUsd: x402.priceUsd, credits: x402.credits } : null,
    models: rows,
  };
}

/** Parses an x402 price such as "$1.00" to dollars. */
export function x402Facts(config) {
  if (!config) return null;
  const priceUsd = Number.parseFloat(String(config.price ?? '').replace(/[^0-9.]/g, ''));
  if (!(priceUsd > 0) || !(config.creditsPerPayment > 0)) return null;
  return { priceUsd, credits: config.creditsPerPayment };
}

/**
 * Single-entry cache for the public payload. A failed refresh serves the
 * previous payload rather than an empty one, and is not cached itself.
 */
export const modelUsageCache = {
  value: null,
  expiresAt: 0,
  clear() { this.value = null; this.expiresAt = 0; },
  async get(load, now = Date.now()) {
    if (this.value && now < this.expiresAt) return this.value;
    const next = await load();
    if (next.complete) {
      this.value = next.payload;
      this.expiresAt = now + CACHE_TTL_MS;
    }
    return next.payload;
  },
};
