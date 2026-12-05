import { describe, expect, it } from "vitest";
import { isDeepSeekOffPeak, resolveScheduledPricing } from "../pricingRates";

const flash = {
  pricingMode: "deepseek-v4-utc-peak-offpeak-v1",
  inputCostPerMtok: 0.44,
  cachedInputCostPerMtok: 0.014,
  outputCostPerMtok: 1.32,
  offPeakInputCostPerMtok: 0.22,
  offPeakCachedInputCostPerMtok: 0.007,
  offPeakOutputCostPerMtok: 0.66,
};

describe("DeepSeek V4 scheduled wholesale pricing", () => {
  it("keeps peak rates inside both UTC windows", () => {
    for (const hour of [1, 3, 6, 9]) {
      const at = Date.UTC(2026, 7, 21, hour, 30);
      expect(isDeepSeekOffPeak(at)).toBe(false);
      expect(resolveScheduledPricing(flash, at)).toMatchObject({
        inputCostPerMtok: 0.44,
        cachedInputCostPerMtok: 0.014,
        outputCostPerMtok: 1.32,
      });
    }
  });

  it("uses half-price rates outside peak windows", () => {
    const at = Date.UTC(2026, 7, 21, 4, 30);
    expect(isDeepSeekOffPeak(at)).toBe(true);
    expect(resolveScheduledPricing(flash, at)).toMatchObject({
      inputCostPerMtok: 0.22,
      cachedInputCostPerMtok: 0.007,
      outputCostPerMtok: 0.66,
    });
  });

  it("uses off-peak all weekend in Beijing after the published effective time", () => {
    const sundayBeijingPeakHour = Date.UTC(2026, 7, 23, 2, 0);
    expect(isDeepSeekOffPeak(sundayBeijingPeakHour)).toBe(true);
  });

  it("fails conservatively to peak for an invalid timestamp", () => {
    expect(isDeepSeekOffPeak(Number.NaN)).toBe(false);
    expect(resolveScheduledPricing(flash, Number.NaN).inputCostPerMtok).toBe(0.44);
  });
});
