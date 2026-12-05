export const DEEPSEEK_V4_PRICING_MODE = "deepseek-v4-utc-peak-offpeak-v1";
const DEEPSEEK_WEEKEND_OFFPEAK_EFFECTIVE_AT = Date.UTC(2026, 7, 22, 16);

type PricingRow = {
  pricingMode?: string;
  inputCostPerMtok: number;
  cachedInputCostPerMtok?: number;
  outputCostPerMtok: number;
  offPeakInputCostPerMtok?: number;
  offPeakCachedInputCostPerMtok?: number;
  offPeakOutputCostPerMtok?: number;
};

export function isDeepSeekOffPeak(atMs: number): boolean {
  if (!Number.isFinite(atMs)) return false;
  if (atMs >= DEEPSEEK_WEEKEND_OFFPEAK_EFFECTIVE_AT) {
    const shanghaiDay = new Date(atMs + 8 * 60 * 60 * 1000).getUTCDay();
    if (shanghaiDay === 0 || shanghaiDay === 6) return true;
  }
  const hour = new Date(atMs).getUTCHours();
  return !((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
}

export function resolveScheduledPricing<T extends PricingRow>(pricing: T, atMs: number): T {
  if (pricing.pricingMode !== DEEPSEEK_V4_PRICING_MODE || !isDeepSeekOffPeak(atMs)) {
    return pricing;
  }
  return {
    ...pricing,
    inputCostPerMtok: pricing.offPeakInputCostPerMtok ?? pricing.inputCostPerMtok,
    cachedInputCostPerMtok:
      pricing.offPeakCachedInputCostPerMtok ?? pricing.cachedInputCostPerMtok,
    outputCostPerMtok: pricing.offPeakOutputCostPerMtok ?? pricing.outputCostPerMtok,
  };
}
