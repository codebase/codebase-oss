/**
 * Backend environment — validated at import time.
 *
 * 12-factor §III: config in environment, validated at startup, not at first
 * request. A missing or malformed required variable crashes the process here
 * with a single aggregated error instead of a 500 response weeks later.
 *
 * Mirror of `web/lib/env.ts` for the Node/Express backend. Frontend env vars
 * (NEXT_PUBLIC_*) are validated separately on the Next.js side; this module
 * covers everything the backend reads.
 *
 * Usage:
 *   import { env, requireEnv } from '../lib/env.js';
 *   const port = env.PORT;                          // typed default
 *   const stripe = requireEnv('STRIPE_SECRET_KEY'); // throw if absent
 *
 * Conventions:
 *   - Numbers (timeouts, ports, limits) are coerced from strings.
 *   - Booleans accept 'true'/'false'/'1'/'0'/'yes'/'no'/'on'/'off' (any case).
 *   - Anything platform-level (HOME, PATH, USER, LANG) is read directly at
 *     the call site — those aren't app config.
 *
 * Loading order: `.env.local` (one level up from backend root) is loaded
 * here so any module that imports this file sees a populated process.env,
 * regardless of where in the import graph it sits. ESM evaluates static
 * imports before top-level statements, so deferring dotenv.config() to
 * server.js would race with transitive consumers of this module.
 */
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

// Load shared web config first, then let backend-specific config override it.
// Provider credentials belong to the backend; a stale duplicate in the web
// env must not shadow a freshly rotated backend value.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env.local'), quiet: true });
dotenv.config({ path: path.resolve(__dirname, '../.env.local'), quiet: true, override: true });
dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });
// Root-owned production runtime settings take precedence over a release tree.
dotenv.config({ path: '/etc/codebase/runtime.env', quiet: true, override: true });

// ── Helpers ───────────────────────────────────────────────────────────

/** Optional string. */
const optStr = z.string().min(1).optional();

/**
 * Boolean coerced from any of the common truthy/falsy string forms used
 * across the codebase ('true'/'false', '1'/'0', 'yes'/'no', 'on'/'off').
 * Any other non-empty value parses as `undefined` so callers can apply
 * their own default rather than silently defaulting to false.
 */
const boolish = z
  .union([
    z.string().transform((v, ctx) => {
      const s = v.trim().toLowerCase();
      if (s === '') return undefined;
      if (['true', '1', 'yes', 'on'].includes(s)) return true;
      if (['false', '0', 'no', 'off'].includes(s)) return false;
      ctx.addIssue({ code: 'custom', message: `expected boolean-like string, got "${v}"` });
      return z.NEVER;
    }),
    z.boolean(),
    z.undefined(),
  ])
  .optional();

/** Positive integer coerced from string. */
const intNum = z.coerce.number().int().nonnegative().optional();

// ── Schema ────────────────────────────────────────────────────────────
//
// Required-at-boot is intentionally minimal. Anything tied to a specific
// flow (Stripe, Cloudflare, an LLM provider) is optional here and
// asserted at the call site via `requireEnv()` — that way the backend boots
// in dev without every key configured, but a misconfigured production
// deploy still fails fast the moment the missing flow is exercised.

const schema = z.object({
  // ── Core runtime ──────────────────────────────────────────────────
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  HOST: z.string().default('0.0.0.0'),
  PUBLIC_BACKEND_HOST: optStr,
  API_BASE_URL: optStr,
  APP_VERSION: optStr,
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  LOG_FORMAT: z.enum(['json', 'text']).default('json'),
  PROMETHEUS_ADMIN_URL: optStr,
  GRAFANA_ADMIN_URL: optStr,

  // ── Backing services ──────────────────────────────────────────────
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  BUILD_QUEUE_NAME: z.string().regex(/^[A-Za-z0-9_-]+$/).default('builds'),
  CONVEX_URL: optStr,
  CONVEX_SELF_HOSTED_URL: optStr,
  CONVEX_SELF_HOSTED_ADMIN_KEY: optStr,
  NEXT_PUBLIC_CONVEX_URL: optStr,
  NEXT_PUBLIC_APP_URL: optStr,

  // ── Auth / secrets ────────────────────────────────────────────────
  CODEBASE_PASSWORD: optStr,
  DEV_PASS: optStr,
  QA_TOKEN: optStr,
  SHARE_TOKEN_SECRET: optStr,
  DEPLOY_ENCRYPTION_KEY: optStr,

  // ── Storage (S3/Garage) ───────────────────────────────────────────
  S3_ENDPOINT: optStr,
  S3_REGION: optStr,
  S3_BUCKET: optStr,
  S3_ACCESS_KEY: optStr,
  S3_SECRET_KEY: optStr,

  // ── CDN (separate S3 + Cloudflare) ────────────────────────────────
  CDN_S3_ENDPOINT: optStr,
  CDN_S3_REGION: optStr,
  CDN_S3_BUCKET: optStr,
  CDN_S3_ACCESS_KEY: optStr,
  CDN_S3_SECRET_KEY: optStr,
  CDN_PUBLIC_URL: optStr,
  CDN_ORIGIN_HOST: optStr,
  CDN_ORIGIN_A_RECORDS: optStr,
  CLOUDFLARE_API_TOKEN: optStr,
  CLOUDFLARE_ZONE_ID: optStr,
  CLOUDFLARE_ZONE_DOMAIN: optStr,
  PUBLISHED_SITES_ENABLED: boolish,
  PUBLISHED_SITES_DOMAIN: optStr,
  // Registrable domain that serves live previews, one subdomain per project
  // (p-<projectId>.<PREVIEW_DOMAIN>). Unset keeps the legacy same-origin
  // /preview/:projectId path, which is only safe for local development.
  PREVIEW_DOMAIN: optStr,
  PREVIEW_TOKEN_SECRET: optStr,
  CODEBASE_BASE_BUILDER_CODE: optStr,

  // ── Stripe ────────────────────────────────────────────────────────
  STRIPE_SECRET_KEY: optStr,
  STRIPE_WEBHOOK_SECRET: optStr,
  STRIPE_PRICE_STARTER: optStr,
  STRIPE_PRICE_BUILDER: optStr,
  STRIPE_PRICE_PRO: optStr,
  STRIPE_PRICE_STARTER_MONTHLY: optStr,
  STRIPE_PRICE_STARTER_ANNUAL: optStr,
  STRIPE_PRICE_BUILDER_MONTHLY: optStr,
  STRIPE_PRICE_BUILDER_ANNUAL: optStr,
  STRIPE_PRICE_PRO_MONTHLY: optStr,
  STRIPE_PRICE_PRO_ANNUAL: optStr,
  STRIPE_PRICE_TEAMS_MONTHLY: optStr,
  STRIPE_PRICE_TEAMS_ANNUAL: optStr,
  // One-time credit top-up packs (mode=payment). Credit amounts live in
  // stripeService CREDIT_PACKS; these are the matching Stripe price ids.
  STRIPE_PRICE_TOPUP_SMALL: optStr,
  STRIPE_PRICE_TOPUP_MEDIUM: optStr,
  STRIPE_PRICE_TOPUP_LARGE: optStr,
  STRIPE_PRICE_TOPUP_STARTER_V2: optStr,
  STRIPE_PRICE_TOPUP_STANDARD_V2: optStr,
  STRIPE_PRICE_TOPUP_VALUE_V2: optStr,
  STRIPE_PRICE_TOPUP_PLUS_V2: optStr,
  STRIPE_PRICE_TOPUP_MAX_V2: optStr,

  // ── x402: the agent payment rail (middleware/x402Gate.js) ─────────
  // Off unless X402_ENABLED and X402_PAY_TO are set. One payment of
  // X402_PRICE_USD buys X402_CREDITS_PER_PAYMENT credits on a wallet-keyed
  // account and returns an API key. Base mainnet needs the CDP facilitator
  // (CDP_API_KEY_ID/SECRET); without CDP keys the public testnet facilitator
  // is used, which only settles on Base Sepolia.
  X402_ENABLED: boolish,
  X402_PAY_TO: optStr,
  X402_NETWORK: z.string().default('eip155:8453'),
  X402_PRICE_USD: z.string().default('$1.00'),
  X402_CREDITS_PER_PAYMENT: z.coerce.number().int().positive().default(200),
  X402_FACILITATOR_URL: optStr,
  CDP_API_KEY_ID: optStr,
  CDP_API_KEY_SECRET: optStr,

  // ── LLM providers ─────────────────────────────────────────────────
  OPENAI_API_KEY: optStr,
  OPENAI_MODEL: optStr,
  ZHIPU_API_KEY: optStr,
  OPENROUTER_API_KEY: optStr,
  OPENROUTER_BASE_URL: optStr,
  CODEBASE_ENABLE_OPENROUTER: boolish,
  GLUE_API_KEY: optStr,
  TAVILY_API_KEY: optStr,
  CODEX_PROXY_URL: optStr,
  DEFAULT_MODEL: optStr,
  TEST_MODEL: optStr,
  TEST_PROVIDER: optStr,
  DEBUG_PROMPTS: boolish,
  SEMANTIC_ROUTER_MODE: z.enum(['off', 'shadow', 'canary', 'active']).optional(),
  SEMANTIC_ROUTER_CANARY_PERCENT: z.coerce.number().min(0).max(100).default(0),
  SEMANTIC_ROUTER_URL: optStr,
  SEMANTIC_ROUTER_TIMEOUT_MS: z.coerce.number().int().positive().default(1_500),
  SEMANTIC_ROUTER_VERSION: optStr,
  SEMANTIC_ROUTER_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.5),
  // Legacy shadow names remain valid through the first production rollout.
  SEMANTIC_ROUTER_SHADOW_ENABLED: boolish,
  SEMANTIC_ROUTER_CONTROL_URL: optStr,
  SEMANTIC_ROUTER_SHADOW_TIMEOUT_MS: z.coerce.number().int().positive().default(1_500),

  // ── Image generation (AIPG) ───────────────────────────────────────
  AIPG_API_KEY: optStr, // legacy name; lib/gridImages.js prefers GRID_API_KEY

  // ── TrailBase ─────────────────────────────────────────────────────
  TRAILBASE_ENV: optStr,
  TRAILBASE_MODE: z.enum(['control', 'single']).optional(),
  TRAILBASE_HOST: optStr,
  TRAILBASE_CONTROL_BASE_URL: optStr,
  TRAILBASE_INTERNAL_PROXY_BASE_URL: optStr,
  TRAILBASE_PUBLIC_BASE_URL: optStr,
  TRAILBASE_PUBLIC_HOST: optStr,
  TRAILBASE_PUBLIC_PROTOCOL: z.enum(['http', 'https']).optional(),
  TRAILBASE_CONTROL_PORT: intNum,
  CONTROL_PLANE_SECRET: optStr,

  // ── Build / preview sandbox limits ────────────────────────────────
  BUILDER_IMAGE: optStr,
  MAX_CONCURRENT_BUILDS: z.coerce.number().int().positive().default(5),
  // In-house endpoints have different real serving capacity. Queue before the
  // build clock starts instead of admitting requests that can only time out.
  CODEBASE_PROVIDER_MAX_CONCURRENT_BUILDS: z.coerce.number().int().positive().default(1),
  CODEBASE_D4F_ENABLE_THINKING: boolish.default(true),
  QWEN_PROVIDER_MAX_CONCURRENT_BUILDS: z.coerce.number().int().positive().default(4),
  // Concurrent container previews. Unset = derived from a 16 GB preview
  // budget / SANDBOX_PREVIEW_MEMORY_LIMIT (8 at 2g), which with 5 x 2g builds
  // leaves ~5 GB of the 31 GB host for everything else. See lib/previewSlots.js.
  MAX_CONCURRENT_PREVIEWS: z.coerce.number().int().positive().optional(),
  BUILD_QUEUE_MAX_WAITING: z.coerce.number().int().positive().default(100),
  BUILD_QUEUE_MAX_PER_USER_ACTIVE: z.coerce.number().int().positive().default(1),
  BUILD_QUEUE_MAX_PER_USER_WAITING: z.coerce.number().int().positive().default(3),
  BUILD_QUEUE_ALERT_WAIT_SECONDS: z.coerce.number().int().positive().default(600),
  BUILD_QUEUE_ALERT_ACTIVE_RATIO: z.coerce.number().positive().default(1),
  BUILD_QUEUE_ALERT_FAILED_JOBS: z.coerce.number().int().nonnegative().default(5),
  BUILD_QUEUE_ALERT_WORKER_ERRORS: z.coerce.number().int().nonnegative().default(1),
  BUILD_QUEUE_ALERT_SMOKE_FAILURES: z.coerce.number().int().nonnegative().default(1),
  // Terminal-outcome failure-rate alert (lib/buildOutcomes.js). Builds that
  // fail inside runBuildTurn still complete as BullMQ jobs, so the queue's
  // failed-job count cannot see them.
  BUILD_OUTCOME_ALERT_WINDOW_BUILDS: z.coerce.number().int().positive().default(20),
  BUILD_OUTCOME_ALERT_WINDOW_MS: z.coerce.number().int().positive().default(30 * 60_000),
  BUILD_OUTCOME_ALERT_MIN_BUILDS: z.coerce.number().int().positive().default(5),
  BUILD_OUTCOME_ALERT_FAILURE_RATE: z.coerce.number().positive().max(1).default(0.5),
  MAX_REPAIR_ATTEMPTS: z.coerce.number().int().nonnegative().default(2),
  BUILD_COST_CAP_USD: z.coerce.number().nonnegative().optional(),
  // Spend allowed on a fallback provider within one build, counted from the switch.
  BUILD_FALLBACK_COST_CAP_USD: z.coerce.number().nonnegative().optional(),
  // One end-to-end ceiling for a build turn: model run, QA, and repair.
  BUILD_DEADLINE_MS: z.coerce.number().int().positive().default(20 * 60 * 1000),
  SANDBOX_ENABLED: boolish,
  SANDBOX_NETWORK: optStr,
  SANDBOX_BUILD_CPU_LIMIT: optStr,
  SANDBOX_BUILD_MEMORY_LIMIT: optStr,
  SANDBOX_BUILD_PIDS_LIMIT: intNum,
  SANDBOX_BUILD_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),
  SANDBOX_INSTALL_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),
  SANDBOX_BUILD_TMPFS_SIZE: optStr,
  SANDBOX_PREVIEW_CPU_LIMIT: optStr,
  SANDBOX_PREVIEW_MEMORY_LIMIT: optStr,
  SANDBOX_PREVIEW_PIDS_LIMIT: intNum,
  PREVIEW_DOCKER_NETWORK: optStr,
  // Stop a preview after 5 idle minutes; the workspace restarts it on demand
  // (ensurePreviewRunning), and a full pool evicts the LRU idle one sooner.
  PREVIEW_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(5 * 60_000),

  // ── Feature flags ─────────────────────────────────────────────────
  AFFILIATE_ENABLED: boolish,
  CHAT_CONTEXT_MANAGER_ENABLED: boolish,
  MESSAGE_COMPRESSION_ENABLED: boolish,
  WORKSPACE_SANITIZE_ENABLED: boolish,
  FEATURE_PROMPT_CACHE: boolish,
  FEATURE_FIRST_BUILD_FREE: boolish,
  FEATURE_PREVIEW_DEV_MODE: boolish,
  FEATURE_PREVIEW_RUNTIME_AUTOFIX: boolish,
  FEATURE_AI_BACKEND_TOOLS: boolish,
  AGENT_SHELL_SANDBOX: boolish,
  // Affirmative waiver for the boot-time isolation gate. Named for what it
  // costs, because the failure it covers is a production host running
  // model-generated bash directly. bd code-yk5s.
  ALLOW_UNSANDBOXED_AGENT_SHELL: boolish,

  // ── Observability ─────────────────────────────────────────────────
  SENTRY_DSN: optStr,
  // Operational alerts (queue, disk, billing). Boot logs an error and
  // reports to Sentry when unset in production — see server.js start().
  DISCORD_ALERTS_WEBHOOK_URL: optStr,
  // Weekly Discord digest (services/opsDigest.js). On by default whenever the
  // webhook is set; the cron line is minute/hour/weekday UTC, default Monday 09:00.
  OPS_DIGEST_ENABLED: boolish,
  OPS_DIGEST_CRON: optStr,

  // ── RTK (dev tooling — token-counter proxy) ───────────────────────
  RTK_BIN: optStr,
  RTK_WRAP_AGENT: boolish,
  RTK_MIN_BYTES: intNum,
  RTK_TIMEOUT_MS: intNum,
});

// ── Parse once at import ──────────────────────────────────────────────

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const errs = parsed.error.flatten().fieldErrors;
  const lines = Object.entries(errs).map(
    ([k, v]) => `  ${k}: ${(v ?? []).join(', ')}`,
  );
  // Print before throwing so PM2 captures the diagnostic even if the
  // throw is swallowed by an outer handler.
  console.error('❌ Invalid backend environment variables:');
  console.error(lines.join('\n'));
  throw new Error(
    `Backend env validation failed:\n${lines.join('\n')}\n` +
      `Add or correct these in .env (or your deploy environment).`,
  );
}

/**
 * Validated backend environment. Read this instead of `process.env.*` in
 * any module imported after server startup.
 *
 * @type {import('zod').infer<typeof schema>}
 */
export const env = parsed.data;

/**
 * Assert that an optional env var is configured for a flow that requires
 * it, returning the value. Throws with a context message if absent —
 * preferred over `if (!env.X) throw ...` because the error is uniform.
 *
 * @template {keyof typeof env} K
 * @param {K} key
 * @param {string} [context] Short note about *which feature* needs it.
 * @returns {string}
 */
export function requireEnv(key, context) {
  const v = env[key];
  if (v === undefined || v === null || v === '') {
    const suffix = context ? ` (${context})` : '';
    throw new Error(`Missing required environment variable: ${key}${suffix}`);
  }
  return /** @type {string} */ (v);
}

/** Convenience predicates used throughout the backend. */
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
export const isDev = env.NODE_ENV === 'development';

/**
 * Read a boolean-ish env var dynamically — for feature flags that are
 * intentionally hot-flippable (operators toggle without restart, tests
 * mutate `process.env` in beforeEach). The flag's *shape* is documented
 * by the schema above; this helper just reads the current value.
 *
 * Accepts the same strings as the schema's boolish parser. Returns
 * `defaultValue` if the var is unset or empty.
 *
 * @param {string} name
 * @param {boolean} defaultValue
 * @returns {boolean}
 */
export function flag(name, defaultValue = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || raw === '') return defaultValue;
  const s = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(s)) return true;
  if (['false', '0', 'no', 'off'].includes(s)) return false;
  return defaultValue;
}
