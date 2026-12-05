/**
 * Convex Model Pricing — pricing data for credit calculations.
 *
 * Replaces: PG model_pricing table + 5-minute cache in creditService.js.
 * Convex reactive queries eliminate the need for manual cache expiry.
 */
import { query, internalMutation } from "./_generated/server";
import { v } from "convex/values";

const DEEPSEEK_PRICING_URL = "https://api-docs.deepseek.com/quick_start/pricing/";
const ALIBABA_PRICING_URL = "https://www.alibabacloud.com/help/en/model-studio/model-pricing";
const PRICING_CHECKED_AT = Date.UTC(2026, 7, 22);
const OCTOBER_AUDIT_AT = Date.UTC(2026, 9, 5);

// ─── Seed model pricing data ────────────────────────────────────────
export const seed = internalMutation({
  args: {
    qwenFlashDeployment: v.optional(v.union(v.literal("us"), v.literal("international"))),
    modelIds: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    // Explicit at seed time: Convex does not inherit the backend endpoint env.
    const qwenFlash = args.qwenFlashDeployment === "us"
      ? { inputCostPerMtok: 0.113, cachedInputCostPerMtok: 0.014, outputCostPerMtok: 0.382 }
      : { inputCostPerMtok: 0.15, cachedInputCostPerMtok: 0.016, outputCostPerMtok: 0.47 };
    // Pricing kept in sync with backend/providers/registry.js. Rows for
    // retired model IDs are left in place intentionally — billing lookups
    // by old modelId on archived usageLog rows still need to resolve.
    // `remove` below is available when a real delete is needed.
    const models = [
      // In-house Auto now serves Qwen Flash Next through the stable d4f ID.
      // These are nominal accounting rates, not measured GPU cost-of-goods.
      // Hardware, power, hosting and utilization must be costed separately.
      { modelId: "d4f",                      provider: "codebase",  inputCostPerMtok: 0.025, outputCostPerMtok: 0.10,  isCheap: true,  isFree: false },
      { modelId: "q27fp8",                   provider: "codebase",  inputCostPerMtok: 0.025, outputCostPerMtok: 0.10,  isCheap: true,  isFree: false },
      // OpenRouter endpoint ceilings plus the Standard 5.5% purchase fee.
      // Do not mix these namespaced IDs with cheaper in-house accounting.
      { modelId: "z-ai/glm-5.3", provider: "openrouter", inputCostPerMtok: 1.40 * 1.055, cachedInputCostPerMtok: 1.40 * 1.055, outputCostPerMtok: 4.40 * 1.055, pricingSourceUrl: "https://openrouter.ai/z-ai/glm-5.3", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      { modelId: "deepseek/deepseek-v4-pro-0813", provider: "openrouter", inputCostPerMtok: 1.32 * 1.055, cachedInputCostPerMtok: 1.32 * 1.055, outputCostPerMtok: 3.96 * 1.055, pricingSourceUrl: "https://openrouter.ai/deepseek/deepseek-v4-pro-0813", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      { modelId: "qwen/qwen3.8-2.4t-a95b", provider: "openrouter", inputCostPerMtok: 2.00 * 1.055, cachedInputCostPerMtok: 2.00 * 1.055, outputCostPerMtok: 6.00 * 1.055, pricingSourceUrl: "https://openrouter.ai/qwen/qwen3.8-2.4t-a95b", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      { modelId: "deepseek/deepseek-v4.1-flash", provider: "openrouter", inputCostPerMtok: 0.30 * 1.055, cachedInputCostPerMtok: 0.30 * 1.055, outputCostPerMtok: 1.20 * 1.055, pricingSourceUrl: "https://openrouter.ai/deepseek/deepseek-v4.1-flash", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: true, isFree: false },
      { modelId: "minimax/minimax-m3", provider: "openrouter", inputCostPerMtok: 0.30 * 1.055, cachedInputCostPerMtok: 0.30 * 1.055, outputCostPerMtok: 1.20 * 1.055, pricingSourceUrl: "https://openrouter.ai/minimax/minimax-m3", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: true, isFree: false },
      { modelId: "moonshotai/kimi-k3", provider: "openrouter", inputCostPerMtok: 3.00 * 1.055, cachedInputCostPerMtok: 3.00 * 1.055, outputCostPerMtok: 15.00 * 1.055, pricingSourceUrl: "https://openrouter.ai/moonshotai/kimi-k3", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      { modelId: "xiaomi/mimo-v2.6-pro", provider: "openrouter", inputCostPerMtok: 0.435 * 1.055, cachedInputCostPerMtok: 0.435 * 1.055, outputCostPerMtok: 0.87 * 1.055, pricingSourceUrl: "https://openrouter.ai/xiaomi/mimo-v2.6-pro", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: true, isFree: false },
      { modelId: "minimax-m2.7",             provider: "codebase",  inputCostPerMtok: 0.30,  outputCostPerMtok: 1.20,  isCheap: true,  isFree: false },
      // Open weight — cheap
      { modelId: "MiniMax-M3",              provider: "minimax",   inputCostPerMtok: 0.30,  cachedInputCostPerMtok: 0.06, outputCostPerMtok: 1.20,  isCheap: false, isFree: false },
      { modelId: "MiniMax-M2.7-highspeed",   provider: "minimax",   inputCostPerMtok: 0.60,  cachedInputCostPerMtok: 0.06, outputCostPerMtok: 2.40,  isCheap: false, isFree: false },
      { modelId: "MiniMax-M2.5-highspeed",   provider: "minimax",   inputCostPerMtok: 0.60,  cachedInputCostPerMtok: 0.03, outputCostPerMtok: 2.40,  isCheap: false, isFree: false },
      { modelId: "qwen3.8-flash", provider: "qwen", ...qwenFlash, pricingSourceUrl: "https://www.alibabacloud.com/help/en/model-studio/qwen3-8-flash", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: true, isFree: false },
      // Qwen 3.6 + Qwen 3 pricing from alibabacloud.com/help/en/model-
      // studio/model-pricing (audited 2026-08-22). Alibaba prices these
      // models by the input-token count of each request. This flat table
      // stores the documented first/typical tier; exact long-context COGS
      // still requires per-request tier accounting (see the pricing audit).
      //   qwen3.6-flash International 0-256K: $0.25 / $1.50
      { modelId: "qwen3.6-flash", provider: "qwen", inputCostPerMtok: 0.25, outputCostPerMtok: 1.50, pricingTiers: [
        { upToInputTokens: 256_000, inputCostPerMtok: 0.25, outputCostPerMtok: 1.50 },
        { upToInputTokens: 1_000_000, inputCostPerMtok: 1.00, outputCostPerMtok: 4.00 },
      ], pricingSourceUrl: ALIBABA_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: true, isFree: false },
      //   qwen3.6-plus International 0-256K: $0.50 / $3.00
      { modelId: "qwen3.6-plus", provider: "qwen", inputCostPerMtok: 0.50, outputCostPerMtok: 3.00, pricingTiers: [
        { upToInputTokens: 256_000, inputCostPerMtok: 0.50, outputCostPerMtok: 3.00 },
        { upToInputTokens: 1_000_000, inputCostPerMtok: 2.00, outputCostPerMtok: 6.00 },
      ], pricingSourceUrl: ALIBABA_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: true, isFree: false },
      { modelId: "qwen3.6-27b", provider: "qwen", inputCostPerMtok: 0.60, outputCostPerMtok: 3.60, pricingTiers: [
        { upToInputTokens: 256_000, inputCostPerMtok: 0.60, outputCostPerMtok: 3.60 },
      ], pricingSourceUrl: ALIBABA_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: true, isFree: false },
      { modelId: "qwen3.6-35b-a3b", provider: "qwen", inputCostPerMtok: 0.375, outputCostPerMtok: 2.25, pricingTiers: [
        { upToInputTokens: 256_000, inputCostPerMtok: 0.375, outputCostPerMtok: 2.25 },
      ], pricingSourceUrl: ALIBABA_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: true, isFree: false },
      { modelId: "qwen3-coder-next", provider: "qwen", inputCostPerMtok: 0.30, outputCostPerMtok: 1.50, pricingTiers: [
        { upToInputTokens: 32_000, inputCostPerMtok: 0.30, outputCostPerMtok: 1.50 },
        { upToInputTokens: 128_000, inputCostPerMtok: 0.50, outputCostPerMtok: 2.50 },
        { upToInputTokens: 256_000, inputCostPerMtok: 0.80, outputCostPerMtok: 4.00 },
      ], pricingSourceUrl: ALIBABA_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: false, isFree: false },
      //   qwen3-coder-plus International 0-32K: $1 / $5;
      //   qwen3-coder-480b International 0-32K: $1.50 / $7.50.
      //   Both are tiered upward for larger turns and are region-specific.
      { modelId: "qwen3-coder-plus", provider: "qwen", inputCostPerMtok: 1.00, outputCostPerMtok: 5.00, pricingTiers: [
        { upToInputTokens: 32_000, inputCostPerMtok: 1.00, outputCostPerMtok: 5.00 },
        { upToInputTokens: 128_000, inputCostPerMtok: 1.80, outputCostPerMtok: 9.00 },
        { upToInputTokens: 256_000, inputCostPerMtok: 3.00, outputCostPerMtok: 15.00 },
        { upToInputTokens: 1_000_000, inputCostPerMtok: 6.00, outputCostPerMtok: 60.00 },
      ], pricingSourceUrl: ALIBABA_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: false, isFree: false },
      { modelId: "qwen3-coder-480b-a35b-instruct", provider: "qwen", inputCostPerMtok: 1.50, outputCostPerMtok: 7.50, pricingTiers: [
        { upToInputTokens: 32_000, inputCostPerMtok: 1.50, outputCostPerMtok: 7.50 },
        { upToInputTokens: 128_000, inputCostPerMtok: 2.70, outputCostPerMtok: 13.50 },
        { upToInputTokens: 200_000, inputCostPerMtok: 4.50, outputCostPerMtok: 22.50 },
      ], pricingSourceUrl: ALIBABA_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: false, isFree: false },
      //   qwen3-max-preview 32K-128K : $2.40 / $12.00
      { modelId: "qwen3.6-max-preview", provider: "qwen", inputCostPerMtok: 1.30, outputCostPerMtok: 7.80, pricingTiers: [
        { upToInputTokens: 128_000, inputCostPerMtok: 1.30, outputCostPerMtok: 7.80 },
        { upToInputTokens: 256_000, inputCostPerMtok: 2.00, outputCostPerMtok: 12.00 },
      ], pricingSourceUrl: ALIBABA_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: false, isFree: false },
      // Zhipu GLM
      { modelId: "glm-5.3", provider: "zhipu", inputCostPerMtok: 1.40, cachedInputCostPerMtok: 0.26, outputCostPerMtok: 4.40, pricingSourceUrl: "https://docs.z.ai/guides/overview/pricing", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      { modelId: "glm-5.2",                  provider: "zhipu",     inputCostPerMtok: 1.40,  cachedInputCostPerMtok: 0.26, outputCostPerMtok: 4.40,  isCheap: false, isFree: false },
      { modelId: "glm-5.1",                  provider: "zhipu",     inputCostPerMtok: 1.40,  cachedInputCostPerMtok: 0.26, outputCostPerMtok: 4.40,  isCheap: false, isFree: false },
      { modelId: "glm-5-turbo",              provider: "zhipu",     inputCostPerMtok: 1.20,  cachedInputCostPerMtok: 0.24, outputCostPerMtok: 4.00,  isCheap: false, isFree: false },
      // Corporate — expensive. Hidden providers retain current rows so they
      // are ready for billing once their production accounts pass a probe.
      // OpenAI direct standard short-context rates, audited 2026-08-22.
      // Luna requests above 272K input tokens use the documented long-
      // context multiplier and remain a known limitation of this flat table.
      { modelId: "gpt-5.6-luna",             provider: "openai",    inputCostPerMtok: 0.20,  cachedInputCostPerMtok: 0.02,  outputCostPerMtok: 1.20,  isCheap: false, isFree: false },
      { modelId: "gpt-5.2-codex",            provider: "openai",    inputCostPerMtok: 1.75,  cachedInputCostPerMtok: 0.175, outputCostPerMtok: 14.00, isCheap: false, isFree: false },
      { modelId: "claude-haiku-4-5-20251001", provider: "anthropic", inputCostPerMtok: 1.00, outputCostPerMtok: 5.00,  isCheap: false, isFree: false },
      { modelId: "claude-sonnet-4-6",        provider: "anthropic", inputCostPerMtok: 3.00,  outputCostPerMtok: 15.00, isCheap: false, isFree: false },
      { modelId: "claude-opus-4-6",          provider: "anthropic", inputCostPerMtok: 5.00,  outputCostPerMtok: 25.00, isCheap: false, isFree: false },
      { modelId: "claude-opus-4-7",          provider: "anthropic", inputCostPerMtok: 5.00,  outputCostPerMtok: 25.00, isCheap: false, isFree: false },
      { modelId: "claude-opus-4-8",          provider: "anthropic", inputCostPerMtok: 5.00,  outputCostPerMtok: 25.00, isCheap: false, isFree: false },
      // Current standard rates; account remains hidden pending funding.
      { modelId: "claude-sonnet-5", provider: "anthropic", inputCostPerMtok: 2.00, cachedInputCostPerMtok: 0.20, outputCostPerMtok: 10.00, pricingSourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      { modelId: "claude-sonnet-5-5", provider: "anthropic", inputCostPerMtok: 2.00, cachedInputCostPerMtok: 0.20, outputCostPerMtok: 10.00, pricingSourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      { modelId: "claude-opus-5-5", provider: "anthropic", inputCostPerMtok: 4.00, cachedInputCostPerMtok: 0.20, outputCostPerMtok: 20.00, pricingSourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      { modelId: "claude-fable-5-1", provider: "anthropic", inputCostPerMtok: 10.00, cachedInputCostPerMtok: 0.25, outputCostPerMtok: 50.00, pricingSourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: false, isFree: false },
      // Gemini
      { modelId: "gemini-3.5-flash",        provider: "google",    inputCostPerMtok: 1.50,  cachedInputCostPerMtok: 0.15,  outputCostPerMtok: 9.00,  isCheap: false, isFree: false },
      { modelId: "gemini-3.1-flash-lite",   provider: "google",    inputCostPerMtok: 0.25,  cachedInputCostPerMtok: 0.025, outputCostPerMtok: 1.50,  isCheap: true,  isFree: false },
      { modelId: "gemini-3.1-flash-lite-preview", provider: "google", inputCostPerMtok: 0.10, outputCostPerMtok: 0.40, isCheap: true,  isFree: false },
      { modelId: "gemini-3.1-pro-preview",   provider: "google",    inputCostPerMtok: 2.00,  cachedInputCostPerMtok: 0.20, outputCostPerMtok: 12.00, isCheap: false, isFree: false },
      // Official DeepSeek, Moonshot Kimi, Xiaomi MiMo, and Fireworks fallback
      // rows. Hidden models/providers still need rows because fallbacks and
      // archived usage logs can bill against their exact model IDs.
      // Primary columns are the peak rates. Off-peak is half price. Peak is
      // 01:00-04:00 and 06:00-10:00 UTC; after 2026-08-23 Beijing time,
      // weekends are entirely off-peak. The schedule identifier is explicit
      // so billing/analytics cannot mistake these for flat rates.
      { modelId: "deepseek-flash", provider: "deepseek", inputCostPerMtok: 0.30, cachedInputCostPerMtok: 0.006, outputCostPerMtok: 1.20, pricingMode: "deepseek-v4-utc-peak-offpeak-v1", offPeakInputCostPerMtok: 0.15, offPeakCachedInputCostPerMtok: 0.003, offPeakOutputCostPerMtok: 0.60, pricingSourceUrl: DEEPSEEK_PRICING_URL, pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: true, isFree: false },
      // The provider now serves this legacy alias with the same V4.1 model.
      { modelId: "deepseek-v4-flash", provider: "deepseek", inputCostPerMtok: 0.30, cachedInputCostPerMtok: 0.006, outputCostPerMtok: 1.20, pricingMode: "deepseek-v4-utc-peak-offpeak-v1", offPeakInputCostPerMtok: 0.15, offPeakCachedInputCostPerMtok: 0.003, offPeakOutputCostPerMtok: 0.60, pricingSourceUrl: DEEPSEEK_PRICING_URL, pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: true, isFree: false },
      { modelId: "deepseek-v4-pro", provider: "deepseek", inputCostPerMtok: 1.32, cachedInputCostPerMtok: 0.044, outputCostPerMtok: 3.96, pricingMode: "deepseek-v4-utc-peak-offpeak-v1", offPeakInputCostPerMtok: 0.66, offPeakCachedInputCostPerMtok: 0.022, offPeakOutputCostPerMtok: 1.98, pricingSourceUrl: DEEPSEEK_PRICING_URL, pricingCheckedAt: PRICING_CHECKED_AT, isCheap: false, isFree: false },
      { modelId: "kimi-k3",                  provider: "moonshot",  inputCostPerMtok: 3.00,  cachedInputCostPerMtok: 0.30, outputCostPerMtok: 15.00, isCheap: false, isFree: false },
      { modelId: "kimi-k2.7-code",           provider: "moonshot",  inputCostPerMtok: 0.95,  outputCostPerMtok: 4.00,  isCheap: false, isFree: false },
      { modelId: "kimi-k2.7-code-highspeed", provider: "moonshot",  inputCostPerMtok: 1.90,  outputCostPerMtok: 8.00,  isCheap: false, isFree: false },
      { modelId: "kimi-k2.6",                provider: "moonshot",  inputCostPerMtok: 0.95,  outputCostPerMtok: 4.00,  isCheap: false, isFree: false },
      { modelId: "mimo-v2.6-pro", provider: "xiaomi", inputCostPerMtok: 0.435, cachedInputCostPerMtok: 0.0036, outputCostPerMtok: 0.87, pricingSourceUrl: "https://mimo.mi.com/docs/pricing", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: true, isFree: false },
      { modelId: "mimo-v2.5-pro",            provider: "xiaomi",    inputCostPerMtok: 0.435, cachedInputCostPerMtok: 0.0036, outputCostPerMtok: 0.87,  isCheap: true,  isFree: false },
      { modelId: "mimo-v2.5",                provider: "xiaomi",    inputCostPerMtok: 0.14,  cachedInputCostPerMtok: 0.0028, outputCostPerMtok: 0.28,  isCheap: true,  isFree: false },
      { modelId: "accounts/fireworks/models/deepseek-v4p1-flash", provider: "fireworks", inputCostPerMtok: 0.30, cachedInputCostPerMtok: 0.006, outputCostPerMtok: 1.20, pricingSourceUrl: "https://fireworks.ai/models/deepseek-ai/deepseek-v4p1-flash", pricingCheckedAt: OCTOBER_AUDIT_AT, isCheap: true, isFree: false },
      { modelId: "accounts/fireworks/models/deepseek-v4-flash", provider: "fireworks", inputCostPerMtok: 0.14, cachedInputCostPerMtok: 0.03, outputCostPerMtok: 0.28, isCheap: true,  isFree: false },
      { modelId: "accounts/fireworks/models/deepseek-v4-pro",   provider: "fireworks", inputCostPerMtok: 1.74, cachedInputCostPerMtok: 0.145, outputCostPerMtok: 3.48, isCheap: false, isFree: false },
      { modelId: "accounts/fireworks/models/gpt-oss-120b",      provider: "fireworks", inputCostPerMtok: 0.15, cachedInputCostPerMtok: 0.015, outputCostPerMtok: 0.60, isCheap: true,  isFree: false },
      { modelId: "accounts/fireworks/models/kimi-k2p6",         provider: "fireworks", inputCostPerMtok: 0.95, cachedInputCostPerMtok: 0.16, outputCostPerMtok: 4.00, isCheap: false, isFree: false },
      { modelId: "accounts/fireworks/models/glm-5p1",           provider: "fireworks", inputCostPerMtok: 1.40, cachedInputCostPerMtok: 0.26, outputCostPerMtok: 4.40, isCheap: false, isFree: false },
      { modelId: "accounts/fireworks/models/glm-5p2",           provider: "fireworks", inputCostPerMtok: 1.40, cachedInputCostPerMtok: 0.14, outputCostPerMtok: 4.40, isCheap: false, isFree: false },
      // Glue layer (internal, not user-facing)
      { modelId: "openai/gpt-oss-120b",      provider: "groq",      inputCostPerMtok: 0.15,  cachedInputCostPerMtok: 0.075, outputCostPerMtok: 0.60, isCheap: true,  isFree: false },
      // Cerebras — actual wholesale per cerebras.ai/pricing (2026-04).
      // Qwen3 235B placeholder mirrors GLM tier until confirmed upstream.
      { modelId: "llama3.1-8b",              provider: "cerebras",  inputCostPerMtok: 0.10,  outputCostPerMtok: 0.10,  isCheap: true,  isFree: false },
      { modelId: "gpt-oss-120b",             provider: "cerebras",  inputCostPerMtok: 0.35,  outputCostPerMtok: 0.75,  isCheap: true,  isFree: false },
      { modelId: "zai-glm-4.7",              provider: "cerebras",  inputCostPerMtok: 2.25,  outputCostPerMtok: 2.75,  isCheap: false, isFree: false },
      // qwen-3-235b-a22b-instruct-2507 was removed from the Cerebras
      // picker 2026-04-23 after shell-thrash builds. Row intentionally
      // left out; if archived usageLog references appear, reseed will
      // not restore them. Revisit after real end-to-end validation.
    ];

    const selectedIds = args.modelIds && new Set(args.modelIds);
    if (selectedIds && [...selectedIds].some((id) => !models.some((model) => model.modelId === id))) {
      throw new Error("Unknown model in scoped pricing seed");
    }
    const selected = selectedIds ? models.filter((model) => selectedIds.has(model.modelId)) : models;
    const now = Date.now();
    for (const model of selected) {
      const existing = await ctx.db
        .query("modelPricing")
        .withIndex("by_modelId", (q) => q.eq("modelId", model.modelId))
        .unique();

      if (existing) {
        await ctx.db.patch(existing._id, { ...model, updatedAt: now });
      } else {
        await ctx.db.insert("modelPricing", { ...model, updatedAt: now });
      }
    }

    return { seeded: selected.length };
  },
});

// ─── Remove a model by modelId ──────────────────────────────────────
export const remove = internalMutation({
  args: { modelId: v.string() },
  handler: async (ctx, args) => {
    const model = await ctx.db
      .query("modelPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();
    if (model) await ctx.db.delete(model._id);
  },
});

// ─── Get pricing for a specific model ───────────────────────────────
export const get = query({
  args: { modelId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("modelPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();
  },
});

// ─── List all model pricing ─────────────────────────────────────────
export const list = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("modelPricing").collect();
  },
});

// ─── Upsert a single model's pricing ───────────────────────────────
export const upsert = internalMutation({
  args: {
    modelId: v.string(),
    provider: v.string(),
    inputCostPerMtok: v.float64(),
    cachedInputCostPerMtok: v.optional(v.float64()),
    outputCostPerMtok: v.float64(),
    pricingMode: v.optional(v.string()),
    offPeakInputCostPerMtok: v.optional(v.float64()),
    offPeakCachedInputCostPerMtok: v.optional(v.float64()),
    offPeakOutputCostPerMtok: v.optional(v.float64()),
    pricingTiers: v.optional(v.array(v.object({
      upToInputTokens: v.number(),
      inputCostPerMtok: v.float64(),
      cachedInputCostPerMtok: v.optional(v.float64()),
      outputCostPerMtok: v.float64(),
    }))),
    pricingSourceUrl: v.optional(v.string()),
    pricingCheckedAt: v.optional(v.number()),
    isCheap: v.boolean(),
    isFree: v.boolean(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("modelPricing")
      .withIndex("by_modelId", (q) => q.eq("modelId", args.modelId))
      .unique();

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { ...args, updatedAt: now });
      return existing._id;
    }

    return await ctx.db.insert("modelPricing", { ...args, updatedAt: now });
  },
});
