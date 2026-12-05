import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

describe("modelPricing", () => {
  it("scoped seeds preserve unrelated operator prices", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.upsert, { modelId: "custom", provider: "custom", inputCostPerMtok: 77, outputCostPerMtok: 88, isCheap: false, isFree: false });
    expect(await t.mutation(internal.modelPricing.seed, { modelIds: ["qwen3.8-flash"], qwenFlashDeployment: "us" })).toEqual({ seeded: 1 });
    expect((await t.query(api.modelPricing.list, {})).length).toBe(2);
    expect(await t.query(api.modelPricing.get, { modelId: "custom" })).toMatchObject({ inputCostPerMtok: 77 });
    expect(await t.query(api.modelPricing.get, { modelId: "qwen3.8-flash" })).toMatchObject({ inputCostPerMtok: 0.113, cachedInputCostPerMtok: 0.014 });
  });
  it("rejects unknown scoped IDs without partially updating pricing", async () => {
    const t = testAnon();
    await expect(t.mutation(internal.modelPricing.seed, { modelIds: ["qwen3.8-flash", "unknown"] })).rejects.toThrow("Unknown model");
    expect(await t.query(api.modelPricing.list, {})).toEqual([]);
  });
  it("seed creates all model pricing entries", async () => {
    const t = testAnon();
    const result = await t.mutation(internal.modelPricing.seed as any, {}) as any;
    expect(result.seeded).toBeGreaterThanOrEqual(14);
    const models = await t.query(api.modelPricing.list, {});
    expect(models.length).toBeGreaterThanOrEqual(14);
  });

  it("get retrieves pricing by modelId", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});
    const pricing = await t.query(api.modelPricing.get, { modelId: "claude-opus-4-6" });
    expect(pricing).toMatchObject({
      modelId: "claude-opus-4-6",
      provider: "anthropic",
      inputCostPerMtok: 5.0,
      isCheap: false,
    });
  });

  it("seeds Kimi K3 at the provider cache-miss rate", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});
    const pricing = await t.query(api.modelPricing.get, { modelId: "kimi-k3" });
    expect(pricing).toMatchObject({
      modelId: "kimi-k3",
      provider: "moonshot",
      inputCostPerMtok: 3.0,
      cachedInputCostPerMtok: 0.3,
      outputCostPerMtok: 15.0,
      isCheap: false,
    });
  });

  it("seeds official DeepSeek peak, off-peak, and schedule rates", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});

    const flash = await t.query(api.modelPricing.get, { modelId: "deepseek-flash" });
    expect(flash).toMatchObject({
      inputCostPerMtok: 0.30,
      cachedInputCostPerMtok: 0.006,
      outputCostPerMtok: 1.20,
      pricingMode: "deepseek-v4-utc-peak-offpeak-v1",
      offPeakInputCostPerMtok: 0.15,
      offPeakCachedInputCostPerMtok: 0.003,
      offPeakOutputCostPerMtok: 0.60,
    });

    const pro = await t.query(api.modelPricing.get, { modelId: "deepseek-v4-pro" });
    expect(pro).toMatchObject({
      inputCostPerMtok: 1.32,
      cachedInputCostPerMtok: 0.044,
      outputCostPerMtok: 3.96,
      pricingMode: "deepseek-v4-utc-peak-offpeak-v1",
      offPeakInputCostPerMtok: 0.66,
      offPeakCachedInputCostPerMtok: 0.022,
      offPeakOutputCostPerMtok: 1.98,
    });
  });

  it("seeds audited cloud rates instead of generic cache discounts", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});

    const cases = [
      ["accounts/fireworks/models/deepseek-v4p1-flash", 0.3, 0.006, 1.2],
      ["glm-5.3", 1.4, 0.26, 4.4],
      ["mimo-v2.6-pro", 0.435, 0.0036, 0.87],
      ["claude-sonnet-5-5", 2, 0.2, 10],
      ["claude-opus-5-5", 4, 0.2, 20],
      ["claude-fable-5-1", 10, 0.25, 50],
      ["MiniMax-M3", 0.3, 0.06, 1.2],
      ["glm-5.2", 1.4, 0.26, 4.4],
      ["accounts/fireworks/models/deepseek-v4-flash", 0.14, 0.03, 0.28],
      ["accounts/fireworks/models/gpt-oss-120b", 0.15, 0.015, 0.6],
      ["gemini-3.5-flash", 1.5, 0.15, 9],
      ["gemini-3.1-pro-preview", 2, 0.2, 12],
      ["mimo-v2.5-pro", 0.435, 0.0036, 0.87],
      ["mimo-v2.5", 0.14, 0.0028, 0.28],
      ["gpt-5.6-luna", 0.2, 0.02, 1.2],
      ["gpt-5.2-codex", 1.75, 0.175, 14],
    ] as const;

    for (const [modelId, input, cachedInput, output] of cases) {
      const pricing = await t.query(api.modelPricing.get, { modelId });
      expect(pricing).toMatchObject({
        inputCostPerMtok: input,
        cachedInputCostPerMtok: cachedInput,
        outputCostPerMtok: output,
      });
    }
  });

  it("keeps current and compatibility Flash aliases priced alike", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});
    for (const modelId of ["deepseek-flash", "deepseek-v4-flash"]) {
      expect(await t.query(api.modelPricing.get, { modelId })).toMatchObject({
        inputCostPerMtok: 0.30, cachedInputCostPerMtok: 0.006, outputCostPerMtok: 1.20,
        offPeakInputCostPerMtok: 0.15, offPeakCachedInputCostPerMtok: 0.003, offPeakOutputCostPerMtok: 0.60,
      });
    }
  });

  it("seeds explicit retail rates above wholesale for the new active model IDs", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});
    await t.mutation(internal.modelRetailPricing.seed as any, {});
    for (const modelId of ["deepseek-flash", "accounts/fireworks/models/deepseek-v4p1-flash", "glm-5.3", "mimo-v2.6-pro", "qwen3.8-flash", "qwen3-coder-480b-a35b-instruct"]) {
      const wholesale = await t.query(api.modelPricing.get, { modelId });
      const retail = await t.query(api.modelRetailPricing.get, { modelId });
      expect(retail!.retailInputPerMtok).toBeGreaterThanOrEqual(wholesale!.inputCostPerMtok * 1.5);
      expect(retail!.retailOutputPerMtok).toBeGreaterThanOrEqual(wholesale!.outputCostPerMtok * 1.5);
    }
  });

  it("seeds cloud Qwen 3.8 using the explicit endpoint deployment", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});
    expect(await t.query(api.modelPricing.get, { modelId: "qwen3.8-flash" })).toMatchObject({
      inputCostPerMtok: 0.15, cachedInputCostPerMtok: 0.016, outputCostPerMtok: 0.47,
    });
    await t.mutation(internal.modelPricing.seed as any, { qwenFlashDeployment: "us" });
    expect(await t.query(api.modelPricing.get, { modelId: "qwen3.8-flash" })).toMatchObject({
      inputCostPerMtok: 0.113, cachedInputCostPerMtok: 0.014, outputCostPerMtok: 0.382,
    });
  });

  it("keeps OpenRouter fees and price ceilings covered by separate retail rows", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});
    await t.mutation(internal.modelRetailPricing.seed as any, {});
    const cases = [
      ["z-ai/glm-5.3", 1.4, 4.4],
      ["deepseek/deepseek-v4.1-flash", 0.3, 1.2],
      ["minimax/minimax-m3", 0.3, 1.2],
      ["moonshotai/kimi-k3", 3, 15],
      ["xiaomi/mimo-v2.6-pro", 0.435, 0.87],
    ] as const;
    for (const [modelId, input, output] of cases) {
      const wholesale = await t.query(api.modelPricing.get, { modelId });
      const retail = await t.query(api.modelRetailPricing.get, { modelId });
      expect(wholesale!.provider).toBe("openrouter");
      expect(wholesale!.inputCostPerMtok).toBeCloseTo(input * 1.055);
      expect(wholesale!.cachedInputCostPerMtok).toBeCloseTo(input * 1.055);
      expect(wholesale!.outputCostPerMtok).toBeCloseTo(output * 1.055);
      expect(retail!.retailInputPerMtok).toBeGreaterThanOrEqual(wholesale!.inputCostPerMtok * 1.5);
      expect(retail!.retailOutputPerMtok).toBeGreaterThanOrEqual(wholesale!.outputCostPerMtok * 1.5);
    }
  });

  it("stores all International Qwen request-size tiers", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});

    const pricing = await t.query(api.modelPricing.get, {
      modelId: "qwen3-coder-480b-a35b-instruct",
    });
    expect(pricing).toMatchObject({
      provider: "qwen",
      inputCostPerMtok: 1.5,
      outputCostPerMtok: 7.5,
      pricingTiers: [
        { upToInputTokens: 32_000, inputCostPerMtok: 1.5, outputCostPerMtok: 7.5 },
        { upToInputTokens: 128_000, inputCostPerMtok: 2.7, outputCostPerMtok: 13.5 },
        { upToInputTokens: 200_000, inputCostPerMtok: 4.5, outputCostPerMtok: 22.5 },
      ],
    });

    const qwen27b = await t.query(api.modelPricing.get, { modelId: "qwen3.6-27b" });
    expect(qwen27b).toMatchObject({ inputCostPerMtok: 0.6, outputCostPerMtok: 3.6 });
  });

  it("seeds every user-selectable in-house model as metered and cheap", async () => {
    const t = testAnon();
    await t.mutation(internal.modelPricing.seed as any, {});

    for (const modelId of ["d4f", "q27fp8"]) {
      const pricing = await t.query(api.modelPricing.get, { modelId });
      expect(pricing).toMatchObject({
        modelId,
        provider: "codebase",
        isCheap: true,
        isFree: false,
      });
    }
  });

  it("upsert creates new entry", async () => {
    const t = testAnon();
    await t.mutation(api.modelPricing.upsert, {
      modelId: "test-model",
      provider: "test",
      inputCostPerMtok: 1.0,
      outputCostPerMtok: 2.0,
      isCheap: true,
      isFree: false,
    });
    const pricing = await t.query(api.modelPricing.get, { modelId: "test-model" });
    expect(pricing!.inputCostPerMtok).toBe(1.0);
  });

  it("upsert updates existing entry", async () => {
    const t = testAnon();
    await t.mutation(api.modelPricing.upsert, {
      modelId: "test-model",
      provider: "test",
      inputCostPerMtok: 1.0,
      outputCostPerMtok: 2.0,
      isCheap: true,
      isFree: false,
    });
    await t.mutation(api.modelPricing.upsert, {
      modelId: "test-model",
      provider: "test",
      inputCostPerMtok: 5.0,
      outputCostPerMtok: 10.0,
      isCheap: false,
      isFree: false,
    });
    const pricing = await t.query(api.modelPricing.get, { modelId: "test-model" });
    expect(pricing!.inputCostPerMtok).toBe(5.0);
    expect(pricing!.isCheap).toBe(false);
  });
});
