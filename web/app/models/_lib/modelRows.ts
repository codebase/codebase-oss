import type { ModelUsagePayload, ModelUsageRow } from '@/lib/modelUsage';

const n = (value: number) => value.toLocaleString('en-US');

export type CostCell = {
  /** "3–43 credits" for a measured model, "about 180 credits" for an estimate, or null. */
  range: string | null;
  /** "median 15" for a measured model. */
  median: string | null;
  /** "measured from 163 builds" or "estimated, no builds yet". */
  basis: string;
  estimated: boolean;
};

/** Credits per typical build: the measured middle half, or the flagged estimate. */
export function costCell(row: Pick<ModelUsageRow, 'measured' | 'estimate' | 'retail'>): CostCell {
  if (row.measured) {
    const m = row.measured;
    return {
      range: `${n(m.p25)}–${n(m.p75)} credits`,
      median: `median ${n(m.median)}`,
      basis: `measured from ${n(m.builds)} ${m.builds === 1 ? 'build' : 'builds'}`,
      estimated: false,
    };
  }
  if (row.estimate) {
    return { range: `about ${n(row.estimate.median)} credits`, median: null, basis: 'estimated, no builds yet', estimated: true };
  }
  return { range: null, median: null, basis: row.retail ? 'not measured yet' : 'no rate published yet', estimated: false };
}

/** "1×", "3×", "0.44×" against Codebase Auto's retail output rate. */
export function relativeLabel(relativeRate: number | null): string {
  if (relativeRate === null || !Number.isFinite(relativeRate)) return '—';
  const rounded = Math.round(relativeRate * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2).replace(/0+$/, '')}×`;
}

/** Retail "$0.50 in / $2.00 out per Mtok". */
export function retailLabel(retail: ModelUsageRow['retail']): string {
  if (!retail) return '—';
  return `$${retail.inputPerMtok.toFixed(2)} in / $${retail.outputPerMtok.toFixed(2)} out`;
}

/** Whole Auto builds a credit balance covers at the measured median, rounded down. */
export function autoBuildsFor(credits: number, median: number | null | undefined): number | null {
  if (!(median && median > 0) || !(credits >= 0)) return null;
  return Math.floor(credits / median);
}

/** The x402 sentence's numbers: "$1 → 200 credits → about 13 Auto builds". */
export function x402Builds(payload: Pick<ModelUsagePayload, 'x402' | 'auto'>): { priceUsd: number; credits: number; builds: number } | null {
  if (!payload.x402) return null;
  const builds = autoBuildsFor(payload.x402.credits, payload.auto.measured?.median);
  if (builds === null) return null;
  return { priceUsd: payload.x402.priceUsd, credits: payload.x402.credits, builds };
}

/** Curated rows in registry order, Codebase Auto first. */
export function orderedRows(payload: ModelUsagePayload): ModelUsageRow[] {
  const auto = payload.models.filter((m) => m.id === payload.auto.id);
  const rest = payload.models.filter((m) => m.id !== payload.auto.id);
  return [...auto, ...rest];
}
