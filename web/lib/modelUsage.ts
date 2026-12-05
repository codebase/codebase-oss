/**
 * Measured credits per build, as published by GET /api/v1/models/usage.
 *
 * The /models and /pricing pages read this at request time so every build
 * cost they show is computed from the billing ledger. A null result means
 * the backend was unreachable; callers render a link to /models instead of
 * a number.
 */
import { getBackendHttpBase } from '@/lib/backend';

export const MODEL_USAGE_PATH = '/api/v1/models/usage';

export type MeasuredBuildCost = {
  builds: number;
  median: number;
  p25: number;
  p75: number;
  p90: number;
  max: number;
};

export type ModelUsageRow = {
  id: string;
  name: string;
  provider: string;
  providerName: string;
  description: string;
  costTier: string | null;
  available: boolean;
  retail: { inputPerMtok: number; outputPerMtok: number; tier: string } | null;
  relativeRate: number | null;
  measured: MeasuredBuildCost | null;
  estimate: { median: number; estimated: true; basis: string } | null;
};

export type ModelUsagePayload = {
  generatedAt: number;
  windowDays: number | null;
  creditsPerDollar: number;
  auto: { id: string; name: string; measured: MeasuredBuildCost | null };
  x402: { priceUsd: number; credits: number } | null;
  models: ModelUsageRow[];
};

/** What the pricing page needs from the payload: Auto's measured cost and the window. */
export type AutoBuildStats = MeasuredBuildCost & { windowDays: number };

export function autoBuildStats(payload: ModelUsagePayload | null): AutoBuildStats | null {
  const measured = payload?.auto?.measured;
  if (!measured || !(measured.builds >= 1) || !(measured.median > 0)) return null;
  return { ...measured, windowDays: payload?.windowDays ?? 90 };
}

function isPayload(value: unknown): value is ModelUsagePayload {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return Array.isArray(v.models) && typeof v.auto === 'object' && v.auto !== null;
}

/** Fetches the live payload, uncached; null when the backend cannot answer. */
export async function fetchModelUsage({
  fetchImpl = fetch,
  base = getBackendHttpBase(),
}: { fetchImpl?: typeof fetch; base?: string } = {}): Promise<ModelUsagePayload | null> {
  try {
    const res = await fetchImpl(`${base}${MODEL_USAGE_PATH}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isPayload(body) ? body : null;
  } catch {
    return null;
  }
}
