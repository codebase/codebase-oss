/**
 * Provider Registry — Single source of truth for all AI providers.
 *
 * Each provider defines: display info, connection config, env var names, and models.
 * The agent client (providers.js) reads from this registry instead of maintaining
 * its own separate config.
 *
 * Env var naming convention: {PROVIDER}_API_KEY, {PROVIDER}_BASE_URL
 * Legacy env vars (OPENAI_API_KEY for Z.AI, etc.) are supported as fallbacks.
 */

import { createStreamOptions } from '../agent/streamOptions.js';
import { isProviderUnavailable, UNAVAILABLE_REASON_LABEL } from './providerAvailability.js';

const ENABLE_INHOUSE_QWEN = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.CODEBASE_ENABLE_INHOUSE_QWEN || '').trim().toLowerCase(),
);
const ENABLE_D4F_THINKING = !['0', 'false', 'no', 'off'].includes(
  String(process.env.CODEBASE_D4F_ENABLE_THINKING ?? 'true').trim().toLowerCase(),
);
const ENABLE_OPENROUTER = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.CODEBASE_ENABLE_OPENROUTER || '').trim().toLowerCase(),
) && Boolean(process.env.OPENROUTER_API_KEY?.trim());

// Price ceilings, not the cheapest advertised endpoint. Accounting includes
// the Standard credit-purchase fee; cache savings remain upside until metered.
function openRouterModel(id, name, input, output, contextWindow) {
  return {
    id, name, description: `${name} via OpenRouter.`, contextWindow, costTier: 'medium',
    inputCostPerMTok: input * 1.055, outputCostPerMTok: output * 1.055,
    cachedInputCostPerMTok: input * 1.055,
    providerCostMultiplier: 1.055,
    defaultParams: {
      provider: {
        require_parameters: true, data_collection: 'deny', zdr: true,
        max_price: { prompt: input, completion: output },
      },
    },
  };
}

// Keep these aligned with the vLLM runtime. The agent reserves the output cap
// before every turn, so advertising a larger context window than the server has
// causes requests near the limit to fail before generation begins.
export const INHOUSE_QWEN_CONTEXT_WINDOW = 262144;
export const INHOUSE_QWEN_MAX_OUTPUT_TOKENS = 32768;

// Alibaba's US deployment and International deployment have different rates.
export function qwenFlashRates(baseUrl = process.env.QWEN_BASE_URL || '') {
  let hostname = '';
  try { hostname = new URL(baseUrl).hostname; } catch { /* Match the International default. */ }
  const us = hostname === 'dashscope-us.aliyuncs.com';
  return us
    ? { inputCostPerMTok: 0.113, cachedInputCostPerMTok: 0.014, outputCostPerMTok: 0.382 }
    : { inputCostPerMTok: 0.15, cachedInputCostPerMTok: 0.016, outputCostPerMTok: 0.47 };
}

const PROVIDERS = {
  // Codebase Auto is our in-house default. Listed first so it anchors the
  // top of the model picker for new users — see feature-workspace-
  // optimization.md § scaffold-selection and admin panel context.
  codebase: {
    name: 'Codebase',
    // Served by us: the tier whose prompt carries the scaffold conventions.
    inHouse: true,
    // Env vars match the CODEBASE_* prefix the operator actually sets in
    // .env.local; MINIMAX_INHOUSE_* kept as a legacy fallback so existing
    // deployments don't break.
    apiKeyEnv: 'CODEBASE_API_KEY',
    apiKeyFallbackEnv: 'MINIMAX_INHOUSE_API_KEY',
    baseUrlEnv: 'CODEBASE_ENDPOINT',
    baseUrlFallbackEnv: 'MINIMAX_INHOUSE_BASE_URL',
    defaultBaseUrl: 'https://minimax.codebase.design/v1',
    anthropicBaseUrl: 'https://minimax.codebase.design',
    protocol: process.env.CODEBASE_PROTOCOL || 'openai',
    authStyle: 'bearer',
    // Codebase Auto now serves Qwen Flash Next (qfn); d4f is the stable alias.
    // Served via vLLM on
    // the minimax.codebase.design tunnel. vLLM is OpenAI-native — the Anthropic
    // /v1/messages path 401s — so the protocol is OpenAI. Tool calls verified
    // clean on /chat/completions (finish_reason=tool_calls). Production can
    // disable extended reasoning per request without changing context size or
    // quantization; the server-wide default otherwise makes visual builds
    // spend many minutes reasoning before their first write. Known caveat: the
    // in-house
    // vLLM has historically truncated tool_call bytes on very long args (see
    // the .env note) — the official DeepSeek API is the escape hatch if that
    // resurfaces.
    defaultParams: {
      // 32k (not 16k) so a single large write_file's content arg rarely
      // exhausts the per-turn OUTPUT budget mid-call — that truncation showed
      // up as "Invalid JSON tool args" spirals and scaffold-only previews.
      // The agent loop escalates further (to 64k) and runs a
      // resume-in-smaller-pieces recovery if even this is overrun.
      max_tokens: 32768,
      chat_template_kwargs: { enable_thinking: ENABLE_D4F_THINKING },
      // Streaming re-enabled 2026-07-03: the vLLM tool-call parser now emits
      // clean JSON tool_calls mid-stream in `auto` mode — verified stream vs
      // non-stream A/B, valid JSON with full content past 19KB (well past the
      // old 13KB drop threshold). The historical byte-drop only reproduces
      // under FORCED tool_choice (raw DSML leaks), which builds never use
      // (supportsRequiredToolChoice:false downgrades required→auto). Keeping
      // streaming avoids the Cloudflare 524 that non-streaming big turns hit
      // (>100s origin buffering) and restores live narrator tokens.
      // The new reasoning dsv4 returns EMPTY tool_calls under
      // `tool_choice: "required"` (verified: required→[] / `stop`, while
      // `auto`→1 valid call, 3/3). Live builds stall on turn 0 with the
      // governor firing "stopped early" because the first turn forces
      // required. Downgrade required→auto for this provider (providers.js
      // honors the flag); the governor + zero-tool-turn watchdog still
      // prevent text-only stalls.
      supportsRequiredToolChoice: false,
    },
    models: [
      { id: 'd4f', name: 'Codebase Auto', description: 'In-house Qwen Flash Next - our smart-routed default.', contextWindow: 131072, costTier: 'cheap', inputCostPerMTok: 0.025, outputCostPerMTok: 0.10 },
    ],
  },

  // Sibling in-house provider — distinct env vars and base URL, but
  // shares the "Codebase" display name so it groups with Codebase Auto
  // in the picker. getAllModelsGrouped() coalesces groups by name.
  'codebase-qwen': {
    name: 'Codebase',
    hidden: true, // operator removed this separate picker option; retain session compatibility
    inHouse: true,
    apiKeyEnv: 'QWEN35B_INHOUSE_API_KEY',
    baseUrlEnv: 'QWEN35B_INHOUSE_BASE_URL',
    defaultBaseUrl: 'https://qwen27b.codebase.foundation/v1',
    // The vLLM Anthropic shim is healthy for small probes but crashes on
    // Codebase's full streaming tool schema. Its native OpenAI-compatible
    // endpoint handles the same tool calls reliably and substantially faster.
    protocol: 'openai',
    authStyle: 'bearer',
    // Qwen3.8's model card recommends temp 1.0/top_p .95/top_k 20 for
    // thinking mode. Medium effort keeps useful planning on agentic turns
    // without making the model's default xhigh deliberation our latency floor.
    // Preserve completed reasoning between tool turns; the provider boundary
    // forwards it only to this in-house Qwen endpoint.
    defaultParams: {
      max_tokens: INHOUSE_QWEN_MAX_OUTPUT_TOKENS,
      temperature: 1.0,
      top_p: 0.95,
      top_k: 20,
      min_p: 0,
      presence_penalty: 0,
      repetition_penalty: 1,
      reasoning_effort: 'medium',
      chat_template_kwargs: { enable_thinking: true, preserve_thinking: true },
      singleLeadingSystemMessage: true,
    },
    // Gate until prod's Qwen endpoint advertises the served model ID again.
    // On 2026-07-12 /models returned only "ultravox", making q27fp8 a
    // guaranteed 404 and forcing every selected turn through fallback.
    models: ENABLE_INHOUSE_QWEN
      ? [
          { id: 'q27fp8', name: 'Codebase Qwen 3.8', description: 'In-house Qwen 3.8 — fast and low-cost.', contextWindow: INHOUSE_QWEN_CONTEXT_WINDOW, costTier: 'cheap', inputCostPerMTok: 0.025, outputCostPerMTok: 0.10 },
        ]
      : [],
  },

  openrouter: {
    name: 'OpenRouter',
    hidden: !ENABLE_OPENROUTER,
    apiKeyEnv: 'OPENROUTER_API_KEY',
    baseUrlEnv: 'OPENROUTER_BASE_URL',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    protocol: 'openai',
    defaultParams: {
      max_tokens: 32768,
      reasoning: { effort: 'low' },
      // Most tested endpoints do not declare this optional parameter. Omit it
      // rather than relaxing require_parameters for tool calls.
      supportsParallelToolCalls: false,
    },
    models: [
      openRouterModel('z-ai/glm-5.3', 'GLM 5.3', 1.40, 4.40, 200000),
      { ...openRouterModel('deepseek/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash', 0.30, 1.20, 512000), hidden: true },
      { ...openRouterModel('deepseek/deepseek-v4-pro-0813', 'DeepSeek V4 Pro 0813', 1.32, 3.96, 512000), hidden: true },
      { ...openRouterModel('minimax/minimax-m3', 'MiniMax M3', 0.30, 1.20, 512000), hidden: true },
      { ...openRouterModel('moonshotai/kimi-k3', 'Kimi K3', 3.00, 15.00, 256000), hidden: true },
      { ...openRouterModel('xiaomi/mimo-v2.6-pro', 'MiMo V2.6 Pro', 0.435, 0.87, 256000), hidden: true },
      openRouterModel('qwen/qwen3.8-2.4t-a95b', 'Qwen 3.8 2.4T A95B', 2.00, 6.00, 512000),
    ],
  },

  // Fireworks — reliable, ZDR-default, hosts our exact models. Used as the
  // build fallback and (via the glue env) the glue provider. We speak its
  // Anthropic-native endpoint (/inference/v1/messages, x-api-key) so the
  // anthropicProvider's cache_control prompt-caching applies for free.
  fireworks: {
    name: 'Fireworks',
    hidden: true, // fallback + glue only — not user-selectable in the picker
    apiKeyEnv: 'FIREWORKS_API_KEY',
    baseUrlEnv: 'FIREWORKS_BASE_URL',
    defaultBaseUrl: 'https://api.fireworks.ai/inference/v1',
    anthropicBaseUrl: 'https://api.fireworks.ai/inference',
    protocol: 'anthropic',
    authStyle: 'x-api-key',
    defaultParams: { max_tokens: 32768 },
    // Pricing per Mtok (input / output) from fireworks.ai 2026 list.
    models: [
      // Serverless catalog and tool-call probe verified 2026-10-05.
      { id: 'accounts/fireworks/models/deepseek-v4p1-flash', name: 'DeepSeek V4.1 Flash (Fireworks)', description: 'Cloud fallback with tool calling.', contextWindow: 1040000, costTier: 'low', inputCostPerMTok: 0.30, cachedInputCostPerMTok: 0.006, outputCostPerMTok: 1.20 },
      { id: 'accounts/fireworks/models/deepseek-v4-flash', name: 'DeepSeek V4 Flash (Fireworks, retired)', description: 'Retained for historical sessions; use DeepSeek V4.1 Flash for new requests.', contextWindow: 163840, costTier: 'low', inputCostPerMTok: 0.14, cachedInputCostPerMTok: 0.03, outputCostPerMTok: 0.28, hidden: true },
      { id: 'accounts/fireworks/models/deepseek-v4-pro', name: 'DeepSeek V4 Pro (Fireworks, retired)', description: 'Retained for historical sessions; no longer available from this endpoint.', contextWindow: 1000000, costTier: 'medium', inputCostPerMTok: 1.74, cachedInputCostPerMTok: 0.145, outputCostPerMTok: 3.48, hidden: true },
      { id: 'accounts/fireworks/models/gpt-oss-120b', name: 'GPT-OSS 120B (Fireworks)', description: 'Smart glue tier — classification, routing, planning.', contextWindow: 131072, costTier: 'low', inputCostPerMTok: 0.15, cachedInputCostPerMTok: 0.015, outputCostPerMTok: 0.60 },
      { id: 'accounts/fireworks/models/kimi-k2p6', name: 'Kimi K2.6 (Fireworks)', description: 'Top-intelligence model; premium build option.', contextWindow: 256000, costTier: 'medium', inputCostPerMTok: 0.95, cachedInputCostPerMTok: 0.16, outputCostPerMTok: 4.00 },
      { id: 'accounts/fireworks/models/glm-5p1', name: 'GLM 5.1 (Fireworks)', description: 'GLM flagship via Fireworks (not Cerebras).', contextWindow: 200000, costTier: 'medium', inputCostPerMTok: 1.40, cachedInputCostPerMTok: 0.26, outputCostPerMTok: 4.40 },
      { id: 'accounts/fireworks/models/glm-5p2', name: 'GLM 5.2 (Fireworks)', description: 'Newer GLM flagship via Fireworks for fallback/glue experiments.', contextWindow: 200000, costTier: 'medium', inputCostPerMTok: 1.40, cachedInputCostPerMTok: 0.14, outputCostPerMTok: 4.40 },
    ],
  },

  cerebras: {
    name: 'Cerebras',
    hidden: true, // not user-selectable in the picker
    apiKeyEnv: 'CEREBRAS_API_KEY',
    baseUrlEnv: 'CEREBRAS_BASE_URL',
    defaultBaseUrl: 'https://api.cerebras.ai/v1',
    protocol: 'openai',
    defaultParams: {},
    // Wholesale rates from cerebras.ai/pricing (2026-04); keep in sync with
    // convex/modelPricing.ts seed, which is the billing source of truth.
    models: [
      // ZAI GLM 4.7 sampler recs from Z.AI docs / model card
      // (https://z.ai/blog/glm-4.7): temp 0.6, top_p 0.95.
      { id: 'zai-glm-4.7', name: 'ZAI GLM 4.7', description: 'Genius-tier model on Cerebras', contextWindow: 131072, costTier: 'medium', inputCostPerMTok: 2.25, outputCostPerMTok: 2.75, defaultParams: { temperature: 0.6, top_p: 0.95 } },
      // GPT-OSS-120B's HF model card doesn't pin a sampler recommendation.
      // Cerebras' default reasoning posture works well; leave samplers
      // unset and let server defaults pick.
      { id: 'gpt-oss-120b', name: 'GPT-OSS 120B', description: 'Smart-tier 120B on Cerebras', contextWindow: 131072, costTier: 'cheap', inputCostPerMTok: 0.35, outputCostPerMTok: 0.75 },
      // Llama 3.1 chat-tuned recs from the Meta model card
      // (https://huggingface.co/meta-llama/Meta-Llama-3.1-8B-Instruct):
      // temp 0.6, top_p 0.9 for chat; lower temp for deterministic code.
      // Agentic coding uses the chat values.
      { id: 'llama3.1-8b', name: 'Llama 3.1 8B', description: 'Fast inference on Cerebras', contextWindow: 131072, costTier: 'cheap', inputCostPerMTok: 0.10, outputCostPerMTok: 0.10, defaultParams: { temperature: 0.6, top_p: 0.9 } },
      // Cerebras-hosted Qwen 3 235B was pulled 2026-04-23: builds with
      // it fell into shell-debug thrash against a misconfigured env and
      // never recovered. Protocol-layer tool calls were fine (probe
      // passed), but we haven't validated streaming / multi-turn
      // behavior end-to-end yet. Re-add after a real build completes
      // cleanly on a healthy scaffold.
    ],
  },

  minimax: {
    name: 'MiniMax',
    hidden: false,
    apiKeyEnv: 'MINIMAX_API_KEY',
    baseUrlEnv: 'MINIMAX_BASE_URL',
    defaultBaseUrl: 'https://api.minimax.io/v1',
    anthropicBaseUrl: 'https://api.minimax.io/anthropic',
    protocol: process.env.MINIMAX_PROTOCOL || 'anthropic',
    // MiniMax M2 family sampler recs from the model card on HuggingFace
    // (https://huggingface.co/MiniMaxAI/MiniMax-M2): temp 1.0, top_p 0.95.
    // Same settings as the in-house codebase provider — both serve the
    // same model family.
    defaultParams: {
      temperature: 1.0,
      top_p: 0.95,
      max_tokens: 16384,
    },
    // Only the `-highspeed` variants ship to users. The non-highspeed
    // endpoints were too slow for our build workflow (30–50 tps) and
    // added latency without matching the highspeed variants on quality.
    models: [
      // Billing currently aggregates tokens across turns, so keep requests
      // inside M3's base price tier until per-request tier billing exists.
      { id: 'MiniMax-M3', name: 'MiniMax M3', description: 'MiniMax coding model with a 512k app context limit.', contextWindow: 512000, costTier: 'medium', inputCostPerMTok: 0.30, cachedInputCostPerMTok: 0.06, outputCostPerMTok: 1.20 },
      { id: 'MiniMax-M2.7-highspeed', name: 'MiniMax 2.7 Fast', description: 'Previous fast MiniMax model — retained for stale sessions, hidden from the curated picker.', contextWindow: 204800, costTier: 'medium', inputCostPerMTok: 0.60, cachedInputCostPerMTok: 0.06, outputCostPerMTok: 2.40, hidden: true },
      { id: 'MiniMax-M2.5-highspeed', name: 'MiniMax 2.5 Fast', description: 'Legacy M2.5 highspeed — retained for stale sessions, hidden from the curated picker.', contextWindow: 204800, costTier: 'medium', inputCostPerMTok: 0.60, cachedInputCostPerMTok: 0.03, outputCostPerMTok: 2.40, hidden: true },
    ],
  },

  zhipu: {
    name: 'Z.AI (GLM)',
    hidden: true, // expired Coding Plan; require approved access + probe before exposing
    apiKeyEnv: 'ZHIPU_API_KEY',
    apiKeyFallbackEnv: 'OPENAI_API_KEY',     // legacy — used to be called OPENAI_API_KEY
    baseUrlEnv: 'ZHIPU_BASE_URL',
    baseUrlFallbackEnv: 'OPENAI_BASE_URL',   // legacy
    defaultBaseUrl: 'https://api.z.ai/api/coding/paas/v4',
    protocol: 'openai',
    // GLM 5.x defaults to extended thinking, which streams <think> tokens
    // for multiple minutes before committing to tool calls. In an agentic
    // build pipeline that's pure latency: the model hasn't decided which
    // file to write while we sit at 2 % on the orb. Disable it explicitly.
    // Z.ai ignores unknown params, so this is safe for older GLM endpoints.
    defaultParams: { thinking: { type: 'disabled' } },
    models: [
      // 5.3 rejects disabled thinking. Keep the override model-specific so
      // historical 5.2 sessions retain their existing request contract.
      { id: 'glm-5.3', name: 'GLM 5.3', description: 'GLM flagship for long-horizon coding agents.', contextWindow: 1000000, costTier: 'medium', inputCostPerMTok: 1.40, cachedInputCostPerMTok: 0.26, outputCostPerMTok: 4.40, defaultParams: { thinking: { type: 'enabled' }, reasoning_effort: 'low' } },
      { id: 'glm-5.2', name: 'GLM 5.2', description: 'Previous GLM flagship, retained for existing sessions.', contextWindow: 1000000, costTier: 'medium', inputCostPerMTok: 1.40, cachedInputCostPerMTok: 0.26, outputCostPerMTok: 4.40, hidden: true },
      { id: 'glm-5.1', name: 'GLM 5.1', description: 'Previous GLM flagship — retained for stale sessions, hidden from the curated picker.', contextWindow: 128000, costTier: 'medium', inputCostPerMTok: 1.40, cachedInputCostPerMTok: 0.26, outputCostPerMTok: 4.40, hidden: true },
      { id: 'glm-5-turbo', name: 'GLM 5 Turbo', description: 'Legacy fast GLM 5 variant — retained for stale sessions, hidden from the curated picker.', contextWindow: 128000, costTier: 'medium', inputCostPerMTok: 1.20, cachedInputCostPerMTok: 0.24, outputCostPerMTok: 4.00, hidden: true },
    ],
  },

  qwen: {
    name: 'Qwen',
    // OpenRouter currently has no ZDR Qwen Flash endpoint. Use the audited official
    // endpoint rather than silently weakening the OpenRouter privacy policy.
    hidden: false,
    apiKeyEnv: 'QWEN_API_KEY',
    baseUrlEnv: 'QWEN_BASE_URL',
    defaultBaseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai',
    // Qwen3 family sampler recs from the Qwen3 model card
    // (https://huggingface.co/Qwen/Qwen3-32B): temp 0.7, top_p 0.8,
    // top_k 20. DashScope honors these via the OpenAI-compat path.
    defaultParams: { temperature: 0.7, top_p: 0.8, top_k: 20 },
    // Qwen 3.6 line (re-enabled 2026-04-23 after confirming the
    // DashScope-intl key is valid). Rates from alibabacloud.com/help/en/
    // model-studio/model-pricing (international deployment). Alibaba
    // publishes tiered, region-specific pricing. The flat registry entries
    // use the documented first/typical request tier and are not exact for
    // longer turns; see docs/audits/2026-07-27-provider-pricing-availability.md.
    // The default uses International; production currently overrides to US.
    // max-preview / 27b / coder-next remain pricing-only historical rows.
    models: [
      { id: 'qwen3.8-flash', name: 'Qwen 3.8 Flash', description: 'Cloud Qwen via the official Alibaba endpoint.', contextWindow: 1000000, costTier: 'cheap', ...qwenFlashRates() },
      { id: 'qwen3-coder-plus', name: 'Qwen3 Coder Plus', description: 'Qwen coding-agent flagship with 1M context and strong tool use.', contextWindow: 1048576, costTier: 'expensive', inputCostPerMTok: 1.00, outputCostPerMTok: 5.00, pricingTiers: [
        { upToInputTokens: 32000, inputCostPerMTok: 1.00, outputCostPerMTok: 5.00 },
        { upToInputTokens: 128000, inputCostPerMTok: 1.80, outputCostPerMTok: 9.00 },
        { upToInputTokens: 256000, inputCostPerMTok: 3.00, outputCostPerMTok: 15.00 },
        { upToInputTokens: 1000000, inputCostPerMTok: 6.00, outputCostPerMTok: 60.00 },
      ], hidden: true },
      { id: 'qwen3-coder-480b-a35b-instruct', name: 'Qwen3 Coder 480B', description: 'Open Qwen coder MoE for agentic coding and repository-scale edits.', contextWindow: 200000, costTier: 'medium', inputCostPerMTok: 1.50, outputCostPerMTok: 7.50, pricingTiers: [
        { upToInputTokens: 32000, inputCostPerMTok: 1.50, outputCostPerMTok: 7.50 },
        { upToInputTokens: 128000, inputCostPerMTok: 2.70, outputCostPerMTok: 13.50 },
        { upToInputTokens: 200000, inputCostPerMTok: 4.50, outputCostPerMTok: 22.50 },
      ], hidden: true },
      { id: 'qwen3.6-plus', name: 'Qwen 3.6 Plus', description: 'Legacy balanced Qwen 3.6 — retained for stale sessions, hidden from the curated picker.', contextWindow: 131072, costTier: 'cheap', inputCostPerMTok: 0.50, outputCostPerMTok: 3.00, pricingTiers: [
        { upToInputTokens: 256000, inputCostPerMTok: 0.50, outputCostPerMTok: 3.00 },
        { upToInputTokens: 1000000, inputCostPerMTok: 2.00, outputCostPerMTok: 6.00 },
      ], hidden: true },
      { id: 'qwen3.6-35b-a3b', name: 'Qwen 3.6 35B A3B', description: 'Legacy efficient Qwen 3.6 — retained for stale sessions, hidden from the curated picker.', contextWindow: 131072, costTier: 'cheap', inputCostPerMTok: 0.375, outputCostPerMTok: 2.25, hidden: true },
      { id: 'qwen3.6-flash', name: 'Qwen 3.6 Flash', description: 'Legacy fast Qwen 3.6 — retained for stale sessions, hidden from the curated picker.', contextWindow: 131072, costTier: 'cheap', inputCostPerMTok: 0.25, outputCostPerMTok: 1.50, pricingTiers: [
        { upToInputTokens: 256000, inputCostPerMTok: 0.25, outputCostPerMTok: 1.50 },
        { upToInputTokens: 1000000, inputCostPerMTok: 1.00, outputCostPerMTok: 4.00 },
      ], hidden: true },
    ],
  },

  anthropic: {
    name: 'Anthropic',
    hidden: true, // prod returned low-credit errors on 2026-07-12; unhide after funding + probe
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    baseUrlEnv: 'ANTHROPIC_BASE_URL',
    defaultBaseUrl: 'https://api.anthropic.com',
    protocol: 'anthropic',
    defaultParams: { max_tokens: 16384 },
    // Current catalog from the live /v1/models endpoint. The provider stays
    // hidden until the production account is funded and re-probed.
    models: [
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', description: 'Current Claude coding workhorse; account funding required.', contextWindow: 1000000, costTier: 'expensive', inputCostPerMTok: 2.00, cachedInputCostPerMTok: 0.20, outputCostPerMTok: 10.00 },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', description: 'Current Opus model; account funding and tool-call validation required.', contextWindow: 1000000, costTier: 'expensive', inputCostPerMTok: 4.00, cachedInputCostPerMTok: 0.20, outputCostPerMTok: 20.00 },
      { id: 'claude-fable-5-1', name: 'Claude Fable 5.1', description: 'Long-horizon reasoning model; account funding and tool-call validation required.', contextWindow: 1000000, costTier: 'expensive', inputCostPerMTok: 10.00, cachedInputCostPerMTok: 0.25, outputCostPerMTok: 50.00 },
      { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', description: 'Previous Claude workhorse, retained for existing sessions.', contextWindow: 1000000, costTier: 'expensive', inputCostPerMTok: 2.00, cachedInputCostPerMTok: 0.20, outputCostPerMTok: 10.00, hidden: true },
      { id: 'claude-opus-4-8', name: 'Claude Opus 4.8', description: 'Previous Opus model, retained for existing sessions.', contextWindow: 1000000, costTier: 'expensive', inputCostPerMTok: 5.00, outputCostPerMTok: 25.00, hidden: true },
      { id: 'claude-opus-4-7', name: 'Claude Opus 4.7', description: 'Previous Claude flagship — retained for stale sessions.', contextWindow: 1000000, costTier: 'expensive', inputCostPerMTok: 5.00, outputCostPerMTok: 25.00, hidden: true },
      { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', description: 'Previous Claude workhorse — retained for stale sessions.', contextWindow: 1000000, costTier: 'expensive', inputCostPerMTok: 3.00, outputCostPerMTok: 15.00, hidden: true },
      { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5', description: 'Fast + cheap Claude tier', contextWindow: 200000, costTier: 'cheap', inputCostPerMTok: 1.00, outputCostPerMTok: 5.00 },
    ],
  },

  // Official DeepSeek API, accessed via their Anthropic-compatible
  // endpoint. Used because our in-house vLLM (codebase / d4f) drops
  // tool_call argument bytes on long calls — model itself is fine, the
  // serving stack is the problem. Direct probes confirmed the same
  // `deepseek-v4-flash` returns clean 30KB+ tool_use blocks here.
  // Paid (not free like the in-house version) — keep as a fallback or
  // premium option until the in-house stack is fixed.
  deepseek: {
    name: 'DeepSeek',
    hidden: false, // funded official endpoint; OpenRouter is a same-model backup
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    baseUrlEnv: 'DEEPSEEK_BASE_URL',
    defaultBaseUrl: 'https://api.deepseek.com/anthropic',
    protocol: 'anthropic',
    // Anthropic-compatible auth uses x-api-key, not Authorization: Bearer.
    // anthropicProvider.js defaults to that header already.
    defaultParams: { max_tokens: 24000 },
    models: [
      { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', description: 'Current official DeepSeek Flash model.', contextWindow: 1000000, costTier: 'cheap', inputCostPerMTok: 0.30, cachedInputCostPerMTok: 0.006, outputCostPerMTok: 1.20, pricingMode: 'deepseek-v4-utc-peak-offpeak-v1', offPeakInputCostPerMTok: 0.15, offPeakCachedInputCostPerMTok: 0.003, offPeakOutputCostPerMTok: 0.60 },
      { id: 'deepseek-v4-flash', name: 'DeepSeek Flash (legacy alias)', description: 'Compatibility alias now served by DeepSeek V4.1 Flash.', contextWindow: 1000000, costTier: 'cheap', inputCostPerMTok: 0.30, cachedInputCostPerMTok: 0.006, outputCostPerMTok: 1.20, pricingMode: 'deepseek-v4-utc-peak-offpeak-v1', offPeakInputCostPerMTok: 0.15, offPeakCachedInputCostPerMTok: 0.003, offPeakOutputCostPerMTok: 0.60, hidden: true },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro 0813', description: 'Official DeepSeek Pro 0813.', contextWindow: 1000000, costTier: 'medium', inputCostPerMTok: 1.32, cachedInputCostPerMTok: 0.044, outputCostPerMTok: 3.96, pricingMode: 'deepseek-v4-utc-peak-offpeak-v1', offPeakInputCostPerMTok: 0.66, offPeakCachedInputCostPerMTok: 0.022, offPeakOutputCostPerMTok: 1.98 },
    ],
  },

  moonshot: {
    name: 'Kimi',
    hidden: false,
    apiKeyEnv: 'MOONSHOT_API_KEY',
    baseUrlEnv: 'MOONSHOT_BASE_URL',
    defaultBaseUrl: 'https://api.moonshot.ai/v1',
    protocol: 'openai',
    // Legacy Kimi coding models use temperature 1. Kimi K3 overrides these
    // settings below: its tool-calling path requires temperature 0.6 when
    // thinking is disabled.
    defaultParams: {
      max_tokens: 32768,
      temperature: 1,
    },
    // Moonshot publishes cache-hit and cache-miss input rates. Use cache-miss
    // as the headline input cost for billing safety; cache hits are upside.
    models: [
      {
        id: 'kimi-k3',
        name: 'Kimi K3',
        description: 'Current Kimi coding flagship with 1M context, multimodal input, and dynamic tools.',
        contextWindow: 1048576,
        costTier: 'expensive',
        inputCostPerMTok: 3.00,
        cachedInputCostPerMTok: 0.30,
        outputCostPerMTok: 15.00,
        defaultParams: {
          temperature: 0.6,
          thinking: { type: 'disabled' },
        },
      },
      { id: 'kimi-k2.7-code', name: 'Kimi K2.7 Code', description: 'Previous Kimi coding model — retained for stale sessions and fallbacks.', contextWindow: 262144, costTier: 'medium', inputCostPerMTok: 0.95, outputCostPerMTok: 4.00, hidden: true },
      { id: 'kimi-k2.7-code-highspeed', name: 'Kimi K2.7 Code Fast', description: 'Previous high-speed Kimi model — retained for stale sessions.', contextWindow: 262144, costTier: 'expensive', inputCostPerMTok: 1.90, outputCostPerMTok: 8.00, hidden: true },
      { id: 'kimi-k2.6', name: 'Kimi K2.6', description: 'Previous Kimi K2 flagship — retained for stale sessions, hidden from the curated picker.', contextWindow: 262144, costTier: 'medium', inputCostPerMTok: 0.95, outputCostPerMTok: 4.00, hidden: true },
    ],
  },

  groq: {
    name: 'Groq',
    hidden: true, // kept for glue layer, not shown in model picker
    apiKeyEnv: 'GROQ_API_KEY',
    apiKeyFallbackEnv: 'GLUE_API_KEY',
    baseUrlEnv: 'GROQ_BASE_URL',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    protocol: 'openai',
    defaultParams: {
      max_completion_tokens: 65536,
      include_reasoning: false,
    },
    models: [
      { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B', description: 'OSS 120B on Groq', contextWindow: 131072, costTier: 'cheap', inputCostPerMTok: 0.15, cachedInputCostPerMTok: 0.075, outputCostPerMTok: 0.60 },
    ],
  },

  openai: {
    name: 'OpenAI',
    hidden: true, // no production key; re-enable only after an agent build probe
    apiKeyEnv: 'OPENAI_DIRECT_API_KEY',
    baseUrlEnv: 'OPENAI_DIRECT_BASE_URL',
    defaultBaseUrl: 'https://api.openai.com/v1',
    protocol: 'openai',
    defaultParams: {},
    models: [
      { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', description: 'Current cost-efficient GPT-5.6 coding model.', contextWindow: 1050000, costTier: 'expensive', inputCostPerMTok: 0.20, cachedInputCostPerMTok: 0.02, outputCostPerMTok: 1.20 },
      { id: 'gpt-5.2-codex', name: 'GPT-5.2 Codex', description: 'Previous Codex model — retained for stale sessions.', contextWindow: 400000, costTier: 'expensive', inputCostPerMTok: 1.75, cachedInputCostPerMTok: 0.175, outputCostPerMTok: 14.00, hidden: true },
    ],
  },

  xiaomi: {
    name: 'Xiaomi (MiMo)',
    hidden: false,
    apiKeyEnv: 'XIAOMI_API_KEY',
    baseUrlEnv: 'XIAOMI_BASE_URL',
    defaultBaseUrl: 'https://api.xiaomimimo.com/v1',
    protocol: 'openai',
    defaultParams: {},
    models: [
      { id: 'mimo-v2.6-pro', name: 'MiMo V2.6 Pro', description: 'Xiaomi coding and reasoning flagship.', contextWindow: 1000000, costTier: 'mid', inputCostPerMTok: 0.435, cachedInputCostPerMTok: 0.0036, outputCostPerMTok: 0.87 },
      { id: 'mimo-v2.5-pro', name: 'MiMo V2.5 Pro', description: 'Previous MiMo model; provider retirement is October 21, 2026.', contextWindow: 131072, costTier: 'mid', inputCostPerMTok: 0.435, cachedInputCostPerMTok: 0.0036, outputCostPerMTok: 0.87, hidden: true },
      { id: 'mimo-v2.5', name: 'MiMo V2.5', description: 'Lower-tier MiMo V2.5 — retained for stale sessions, hidden from the curated picker.', contextWindow: 131072, costTier: 'cheap', inputCostPerMTok: 0.14, cachedInputCostPerMTok: 0.0028, outputCostPerMTok: 0.28, hidden: true },
    ],
  },

  google: {
    name: 'Google (Gemini)',
    hidden: true, // prod key returned invalid_api_key on 2026-07-12; unhide after fixing
    apiKeyEnv: 'GEMINI_API_KEY',
    baseUrlEnv: 'GOOGLE_BASE_URL',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    protocol: 'openai',
    defaultParams: {},
    // Current stable coding model. The provider stays hidden until the
    // production key is replaced and a full tool-call build passes.
    models: [
      { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', description: 'Stable agentic and coding model with 1M context.', contextWindow: 1048576, costTier: 'medium', inputCostPerMTok: 1.50, cachedInputCostPerMTok: 0.15, outputCostPerMTok: 9.00 },
      // Google prices Gemini 3.1 Pro by request size: $2/$12 per MTok at
      // <=200K input tokens and $4/$18 above 200K. This flat entry is the
      // lower standard tier; exact long-context COGS needs per-turn tiers.
      { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro', description: 'Gemini 3.1 flagship preview', contextWindow: 1000000, costTier: 'expensive', inputCostPerMTok: 2.00, cachedInputCostPerMTok: 0.20, outputCostPerMTok: 12.00 },
      // Vision sidecar only (image captioning / build-from-screenshot). Too
      // weak for code generation — dogfooding showed truncated/broken JS and
      // stuck loops — so hidden from the user build/chat picker. Vision calls
      // it directly by id (agent/vision.js), not through this list.
      { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite', description: 'Stable low-cost Gemini model.', contextWindow: 1048576, costTier: 'cheap', inputCostPerMTok: 0.25, cachedInputCostPerMTok: 0.025, outputCostPerMTok: 1.50, hidden: true },
      { id: 'gemini-3.1-flash-lite-preview', name: 'Gemini 3.1 Flash Lite Preview', description: 'Retired preview retained for stale sessions.', contextWindow: 1000000, costTier: 'cheap', inputCostPerMTok: 0.10, outputCostPerMTok: 0.40, hidden: true },
    ],
  },

};

/** Default model — Codebase Auto (Qwen Flash Next via stable d4f alias).
 *  Official DeepSeek remains hidden from the curated picker; provider
 *  billing/auth failures intentionally do not fall back because masking them
 *  can burn paid fallback spend and hide operational issues. A valid env model
 *  still wins for A/B testing, but a retired/stale ID must not turn into the
 *  synthetic "unknown" provider and strand every new build. */
const SAFE_DEFAULT_MODEL = 'd4f';

export function resolveConfiguredDefaultModel(configuredModel) {
  const configured = String(configuredModel || '').trim();
  if (!configured) return SAFE_DEFAULT_MODEL;

  const exists = Object.values(PROVIDERS).some((provider) =>
    provider.models.some((model) => model.id === configured),
  );
  return exists ? configured : SAFE_DEFAULT_MODEL;
}

const CONFIGURED_DEFAULT_MODEL = process.env.DEFAULT_MODEL || process.env.OPENAI_MODEL;
const DEFAULT_MODEL = resolveConfiguredDefaultModel(CONFIGURED_DEFAULT_MODEL);
if (CONFIGURED_DEFAULT_MODEL && DEFAULT_MODEL !== CONFIGURED_DEFAULT_MODEL) {
  console.warn(
    `[ProviderRegistry] Ignoring unknown DEFAULT_MODEL "${CONFIGURED_DEFAULT_MODEL}"; using "${DEFAULT_MODEL}"`,
  );
}

/**
 * Fallback chains — if a provider fails with a transient error, try the next one.
 * Maps provider ID → array of fallback provider IDs + model overrides.
 * Only kicks in for 502/503/504/timeout errors, not auth or validation failures.
 */
const PROVIDER_FALLBACKS = {
  deepseek: [
    { provider: 'minimax', model: 'MiniMax-M3' },
  ],
  // In-house primary -> current Fireworks Flash, then the existing Kimi route.
  // Both old Fireworks V4 IDs returned 404 in the 2026-10-05 live audit.
  // The separate codebase-qwen endpoint is still unhealthy (HTTP 502).
  codebase: [
    { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' },
    { provider: 'fireworks', model: 'accounts/fireworks/models/deepseek-v4p1-flash' },
    { provider: 'moonshot', model: 'kimi-k3' },
  ],
  'codebase-qwen': [
    { provider: 'codebase', model: 'd4f' },
    { provider: 'fireworks', model: 'accounts/fireworks/models/deepseek-v4p1-flash' },
  ],
  openrouter: [
    { provider: 'fireworks', model: 'accounts/fireworks/models/deepseek-v4p1-flash' },
  ],
  minimax: [
    { provider: 'fireworks', model: 'accounts/fireworks/models/deepseek-v4p1-flash' },
  ],
  qwen: [
    { provider: 'minimax', model: 'MiniMax-M3' },
    { provider: 'fireworks', model: 'accounts/fireworks/models/deepseek-v4p1-flash' },
  ],
  zhipu: [
    { provider: 'minimax', model: 'MiniMax-M3' },
  ],
  anthropic: [
    { provider: 'minimax', model: 'MiniMax-M3' },
  ],
  openai: [
    { provider: 'minimax', model: 'MiniMax-M3' },
  ],
  cerebras: [
    { provider: 'minimax', model: 'MiniMax-M3' },
    { provider: 'fireworks', model: 'accounts/fireworks/models/deepseek-v4p1-flash' },
  ],
};

export { PROVIDER_FALLBACKS };

// Curated explicit selections retain model identity across provider failures.
// Auto keeps its separately declared cross-model recovery policy.
const MODEL_FALLBACKS = {
  'deepseek-flash': [{ provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' }],
  'deepseek-v4-flash': [{ provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' }],
  'deepseek-v4-pro': [{ provider: 'openrouter', model: 'deepseek/deepseek-v4-pro-0813' }],
  'MiniMax-M3': [{ provider: 'openrouter', model: 'minimax/minimax-m3' }],
  'kimi-k3': [{ provider: 'openrouter', model: 'moonshotai/kimi-k3' }],
  'mimo-v2.6-pro': [{ provider: 'openrouter', model: 'xiaomi/mimo-v2.6-pro' }],
  // OpenRouter cannot currently serve Flash under our ZDR policy.
  'qwen3.8-flash': [],
};

export function getProviderFallbacks(providerId, modelId) {
  if (providerId === 'openrouter') {
    const direct = {
      'deepseek/deepseek-v4.1-flash': { provider: 'deepseek', model: 'deepseek-flash' },
      'deepseek/deepseek-v4-pro-0813': { provider: 'deepseek', model: 'deepseek-v4-pro' },
      'minimax/minimax-m3': { provider: 'minimax', model: 'MiniMax-M3' },
      'moonshotai/kimi-k3': { provider: 'moonshot', model: 'kimi-k3' },
      'xiaomi/mimo-v2.6-pro': { provider: 'xiaomi', model: 'mimo-v2.6-pro' },
    }[modelId];
    return direct ? [direct] : [];
  }
  const known = PROVIDERS[providerId]?.models.some((model) => model.id === modelId);
  return known && Object.hasOwn(MODEL_FALLBACKS, modelId)
    ? MODEL_FALLBACKS[modelId]
    : PROVIDER_FALLBACKS[providerId] || [];
}

/** Providers that need codex-proxy (no native Responses API support) */
const PROXY_PROVIDERS = new Set(['zhipu', 'google', 'unknown']);

/**
 * Check if a specific provider has its API key configured.
 */
function providerHasKey(providerId) {
  const provider = PROVIDERS[providerId];
  if (!provider) return false;
  return !!getProviderApiKey(providerId);
}

/**
 * Get the API key for a specific provider.
 * Checks the primary env var first, then the legacy fallback.
 */
function getProviderApiKey(providerId) {
  const provider = PROVIDERS[providerId];
  if (!provider) return null;
  const raw =
    process.env[provider.apiKeyEnv]
    || (provider.apiKeyFallbackEnv && process.env[provider.apiKeyFallbackEnv])
    || null;
  return typeof raw === 'string' ? raw.trim() : raw;
}

/**
 * Get the base URL for a specific provider.
 * Checks env var override first, then legacy fallback, then the default.
 * Values are trimmed so env files with trailing whitespace (common from
 * copy-paste) don't produce unparseable URLs.
 */
export function getProviderBaseUrl(providerId) {
  const provider = PROVIDERS[providerId];
  if (!provider) return null;
  const envOverride =
    process.env[provider.baseUrlEnv]
    || (provider.baseUrlFallbackEnv && process.env[provider.baseUrlFallbackEnv]);
  const raw =
    envOverride
    || provider.defaultBaseUrl;
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim().replace(/\/+$/, '');

  // Operators often set provider endpoints to the host root
  // (for example https://minimax.codebase.design) while the OpenAI-
  // compatible API actually lives under the path in defaultBaseUrl
  // (for example /v1). Preserve explicit paths, but inherit the canonical
  // default path when the env override is only a bare origin.
  if (envOverride && provider.defaultBaseUrl) {
    try {
      const url = new URL(trimmed);
      const defaultUrl = new URL(provider.defaultBaseUrl);
      const path = url.pathname.replace(/\/+$/, '');
      const defaultPath = defaultUrl.pathname.replace(/\/+$/, '');
      if ((!path || path === '') && defaultPath && defaultPath !== '/') {
        url.pathname = defaultPath;
        return url.toString().replace(/\/+$/, '');
      }
    } catch {
      // Non-URL values fall through unchanged so local/proxy setups can
      // surface their real configuration error at the request boundary.
    }
  }

  return trimmed;
}

export function getProviderAnthropicBaseUrl(providerId) {
  const provider = PROVIDERS[providerId];
  if (!provider) return null;
  const raw = provider.anthropicBaseUrlEnv
    ? process.env[provider.anthropicBaseUrlEnv] || provider.anthropicBaseUrl
    : provider.anthropicBaseUrl;
  return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : raw || null;
}

/**
 * Get the full endpoint config for a provider (used by the agent client).
 * This is the single source of truth — providers.js reads from here.
 *
 * If `modelId` is supplied, per-model `defaultParams` overrides are
 * merged on top of provider-level `defaultParams`. Caller params at
 * the request boundary win over both. The merge is shallow — sampler
 * objects (e.g. `thinking: { type: 'disabled' }`) are replaced
 * wholesale rather than deep-merged.
 *
 * @param {string} providerId
 * @param {string} [modelId] - Optional; pulls per-model defaultParams when set.
 */
export function getProviderEndpoint(providerId, modelId) {
  const provider = PROVIDERS[providerId];
  if (!provider) return null;
  const providerParams = provider.defaultParams || {};
  let modelParams = {};
  let modelStreamOpts = null;
  if (modelId) {
    const model = provider.models?.find((m) => m.id === modelId);
    if (model?.defaultParams) {
      modelParams = model.defaultParams;
    }
    modelStreamOpts = model?.streamOptions || null;
  }
  return {
    providerId,
    providerName: provider.name,
    baseUrl: getProviderBaseUrl(providerId),
    anthropicBaseUrl: getProviderAnthropicBaseUrl(providerId),
    apiKey: getProviderApiKey(providerId),
    protocol: provider.protocol || 'openai',
    authStyle: provider.authStyle || null,
    anthropicParamAllowlist: provider.anthropicParamAllowlist || null,
    defaultParams: { ...providerParams, ...modelParams },
    // Unified per-request stream config — see agent/streamOptions.js.
    // Pulls provider-level + model-level overrides. Hot-path callers
    // can pass this directly to fetch via AbortSignal.timeout(.timeoutMs).
    streamOptions: createStreamOptions({
      ...(provider.streamOptions || {}),
      ...(modelStreamOpts || {}),
    }),
  };
}

/**
 * Get all models across all providers.
 * A provider's models are marked available if its API key env var is set.
 * When includeUnavailable is false (default), only returns models with keys configured.
 */
export function getAllModels({ includeUnavailable = false, includeHidden = false } = {}) {
  const models = [];

  for (const [providerId, provider] of Object.entries(PROVIDERS)) {
    if (provider.hidden && !includeHidden) continue;
    // A configured provider whose account just failed (expired plan, no
    // credit) is listed as unavailable until its breaker cools down, so the
    // picker stops offering a model that would silently run on a fallback.
    const temporarilyUnavailable = providerHasKey(providerId) && isProviderUnavailable(providerId);
    const available = providerHasKey(providerId) && !temporarilyUnavailable;

    if (!available && !includeUnavailable) continue;

    for (const model of provider.models) {
      if (model.hidden && !includeHidden) continue; // per-model hide (e.g. vision-only)
      models.push({
        id: model.id,
        name: model.name,
        provider: providerId,
        providerName: provider.name,
        available,
        ...(temporarilyUnavailable ? { unavailableReason: UNAVAILABLE_REASON_LABEL } : {}),
        description: model.description,
        costTier: model.costTier ?? null,
      });
    }
  }

  return models;
}

/**
 * Get all models grouped by provider for Mantine <Select> grouped data format.
 * Only includes providers with API keys configured.
 * Returns: [{ group: 'Z.AI (GLM)', items: [{ value: 'glm-4.7', label: 'GLM 4.7' }, ...] }, ...]
 */
export function getAllModelsGrouped() {
  // Coalesce by display name — sibling providers (codebase + codebase-qwen)
  // share `name: 'Codebase'` and Mantine's grouped Select de-dupes group
  // headers, so two separate entries with the same `group` collapse and
  // drop one provider's models silently. Merge their items here instead.
  const byGroup = new Map();

  for (const [providerId, provider] of Object.entries(PROVIDERS)) {
    if (provider.hidden) continue;
    if (!providerHasKey(providerId)) continue;
    const temporarilyUnavailable = isProviderUnavailable(providerId);

    const items = provider.models
      .filter((model) => !model.hidden)
      .map((model) => ({
        value: model.id,
        label: model.name,
        ...(temporarilyUnavailable
          ? { disabled: true, unavailableReason: UNAVAILABLE_REASON_LABEL }
          : {}),
      }));
    if (items.length === 0) continue;

    const existing = byGroup.get(provider.name);
    if (existing) existing.items.push(...items);
    else byGroup.set(provider.name, { group: provider.name, items });
  }

  return Array.from(byGroup.values());
}

/**
 * Resolve a model ID to its provider config.
 * Returns { provider, providerConfig, model } — falls back to DEFAULT_MODEL
 * when the requested ID is unknown or on a disabled provider, so stale
 * session / localStorage selections from previously-registered models
 * can't crash the agent loop with "Unknown provider: unknown". Only
 * returns null if the DEFAULT_MODEL itself is missing — which would be
 * a genuine registry misconfiguration worth surfacing.
 */
/**
 * Is this model served by an in-house provider (Codebase Auto / Codebase
 * Qwen)? The system prompt gives those models the scaffold's conventions;
 * third-party models get the invariants only. Unknown or missing ids are
 * not in-house.
 * @param {unknown} modelId
 */
export function isInHouseModel(modelId) {
  if (typeof modelId !== 'string' || !modelId) return false;
  for (const provider of Object.values(PROVIDERS)) {
    if (provider.models.some((m) => m.id === modelId)) return Boolean(provider.inHouse);
  }
  return false;
}

export function resolveModel(modelId) {
  for (const [providerId, provider] of Object.entries(PROVIDERS)) {
    const model = provider.models.find((m) => m.id === modelId);
    if (model) {
      // If the provider is disabled (e.g. bad key), redirect to DEFAULT_MODEL
      // so stale user/session selections don't keep failing.
      if (provider.disabled && modelId !== DEFAULT_MODEL) {
        const fallback = resolveModel(DEFAULT_MODEL);
        if (fallback) return fallback;
      }
      return {
        provider: providerId,
        providerConfig: {
          name: provider.name,
          baseUrl: getProviderBaseUrl(providerId),
          apiKey: getProviderApiKey(providerId),
        },
        // Protocol drives downstream decisions like cache-cost
        // disambiguation: Anthropic returns input_tokens as fresh-only,
        // OpenAI returns prompt_tokens as total. Surfaced here so
        // callers don't have to re-walk the registry.
        protocol: provider.protocol || 'openai',
        model,
      };
    }
  }

  // Model not found (was removed from registry, or never existed). Rather
  // than return null — which downstream resolves as provider:'unknown' and
  // crashes the agent loop — transparently fall back to DEFAULT_MODEL. The
  // recursion guard on modelId !== DEFAULT_MODEL prevents an infinite loop
  // if the default itself somehow isn't registered.
  if (modelId !== DEFAULT_MODEL) {
    const fallback = resolveModel(DEFAULT_MODEL);
    if (fallback) return fallback;
  }
  return null;
}

/**
 * Get provider config by provider ID.
 */
export function getProvider(providerId) {
  const provider = PROVIDERS[providerId];
  if (!provider) return null;

  return {
    ...provider,
    available: providerHasKey(providerId),
    apiKey: getProviderApiKey(providerId),
  };
}

/**
 * List all registered providers with availability status.
 */
export function listProviders() {
  return Object.entries(PROVIDERS)
    .filter(([, provider]) => !provider.hidden) // hidden providers (glue/fallback only) aren't user-facing
    .map(([id, provider]) => ({
      id,
      name: provider.name,
      available: providerHasKey(id),
      modelCount: provider.models.length,
    }));
}

// True only if a model can legitimately be picked by a user: it resolves AND
// its provider isn't hidden. Hidden providers (Fireworks, Cerebras) exist for
// glue/fallback only — a client must never be able to select them directly and
// route paid cloud spend while the in-house model is up.
export function isModelUserSelectable(modelId) {
  const resolved = resolveModel(modelId);
  if (!resolved) return false;
  const provider = PROVIDERS[resolved.provider];
  return !!provider && !provider.hidden;
}

/**
 * Get the context window size for a model.
 * Returns the model's contextWindow or 128000 as default.
 */
export function getContextWindow(modelId) {
  if (!modelId) return 128000;
  for (const [, provider] of Object.entries(PROVIDERS)) {
    const model = provider.models.find((m) => m.id === modelId);
    if (model) return model.contextWindow || 128000;
  }
  return 128000;
}

/**
 * Universal fallback output cap when an endpoint omits `max_tokens`. The
 * agent loop's escalation ladder (ESCALATED_MAX_TOKENS) raises it per-call
 * when a turn truncates, so this only governs the unspecified-endpoint case.
 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 16384;

/**
 * Single source of truth for a request's output cap. Replaces the three
 * disagreeing sources (Anthropic adapter `|| 16384`, registry per-model
 * literals, OpenAI path's implicit defaultParams spread) so a model whose
 * endpoint forgets `max_tokens` can't silently fall back to a low cap and
 * reintroduce the mid-tool-call truncation the 32768 bump fixed.
 *
 * Precedence: explicit per-call override (loop escalation) > endpoint's
 * configured `max_tokens` > DEFAULT_MAX_OUTPUT_TOKENS.
 *
 * @param {object} endpoint - Resolved provider endpoint (has defaultParams)
 * @param {string} [modelId] - Reserved for future per-model ceilings
 * @param {number} [override] - Per-call cap (e.g. ESCALATED_MAX_TOKENS)
 * @returns {number} positive integer output-token cap
 */
export function resolveMaxOutputTokens(endpoint, modelId, override) {
  if (typeof override === 'number' && override > 0) return override;
  const configured = endpoint?.defaultParams?.max_tokens;
  if (typeof configured === 'number' && configured > 0) return configured;
  return DEFAULT_MAX_OUTPUT_TOKENS;
}

export { PROVIDERS, DEFAULT_MODEL, PROXY_PROVIDERS, getProviderApiKey };
