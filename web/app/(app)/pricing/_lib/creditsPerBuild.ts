/**
 * A typical build: ~200k tokens in, ~20k out across its internal AI turns.
 * 1 credit = $0.001 at the model's retail rate. At the Codebase Auto card
 * this is CREDITS_PER_AUTO_BUILD (~140), the number every "about N builds"
 * figure on /pricing derives from.
 */
export const TYPICAL_BUILD = { inputTokens: 200_000, outputTokens: 20_000 };

export type RetailRates = { retailInputPerMtok: number; retailOutputPerMtok: number };

/** Credits a typical build costs at the given retail rates, or null when the model has no rate yet. */
export function creditsPerBuild(rates: RetailRates | undefined): number | null {
  if (!rates) return null;
  const dollars = (TYPICAL_BUILD.inputTokens / 1_000_000) * rates.retailInputPerMtok
    + (TYPICAL_BUILD.outputTokens / 1_000_000) * rates.retailOutputPerMtok;
  return Math.max(1, Math.ceil(Math.round(dollars * 1_000_000) / 1000));
}
