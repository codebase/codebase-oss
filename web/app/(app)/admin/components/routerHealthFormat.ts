export type InputCohort = {
  total: number;
  ok: number;
  disagreements: number;
};

export const ROUTER_WINDOW_REFRESH_MS = 60_000;

export function routerWindowRefreshKey(now = Date.now()): number {
  return Math.floor(now / ROUTER_WINDOW_REFRESH_MS) * ROUTER_WINDOW_REFRESH_MS;
}

export function formatInputCohortDetail(
  cohort: InputCohort,
  authoritative: boolean,
): string {
  if (!authoritative) return `${cohort.total} sampled - rates hidden`;
  if (!cohort.total) return "No receipts";
  const availability = cohort.ok / cohort.total;
  const formatted = `${(availability * 100).toFixed(availability >= 0.995 ? 2 : 1)}%`;
  return `${formatted} available - ${cohort.disagreements} disagreement${cohort.disagreements === 1 ? "" : "s"}`;
}

export function formatCountMap(values: Record<string, number>): string {
  const entries = Object.entries(values)
    .filter(([label, count]) => label.length > 0 && Number.isInteger(count) && count > 0)
    .sort(([left], [right]) => left.localeCompare(right));
  return entries.length
    ? entries.map(([label, count]) => `${label} ${count}`).join(" · ")
    : "unmeasured";
}

export const formatRoutingReasons = formatCountMap;

export function formatModelQa(
  passed: number,
  failed: number,
  authoritative = true,
): string {
  const measured = Math.max(0, passed) + Math.max(0, failed);
  if (!authoritative) {
    return measured
      ? `${Math.max(0, passed)} pass · ${Math.max(0, failed)} fail sampled`
      : "unmeasured sample";
  }
  return measured ? `${Math.max(0, passed)}/${measured} pass` : "unmeasured";
}

export function formatModelLatency(
  value: number | null,
  authoritative = true,
): string {
  if (!authoritative) return "partial sample";
  if (value === null) return "unmeasured";
  if (value < 1000) return `${Math.round(value)}ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(1)}s`;
  return `${(value / 60_000).toFixed(1)}m`;
}
