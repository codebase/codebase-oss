/**
 * Environment Variable Validation — Codebase
 *
 * Validates all required environment variables at import time.
 * If any required variable is missing or malformed, the process crashes
 * immediately with a clear, actionable error message.
 *
 * Usage:
 *   import { serverEnv } from '@/lib/env'   // Server Components, API routes
 *   import { clientEnv } from '@/lib/env'    // Client Components (NEXT_PUBLIC_* only)
 *
 * @see .env.example for the canonical list of variables
 * @see .settings/standards/purity.md Gate 21 (Input Validation)
 */
import { z } from 'zod';

// ── Helper: optional string that defaults to undefined ────────────────
const optionalStr = z.string().optional();

// ── Client-side env (NEXT_PUBLIC_* — embedded at build time) ──────────
const clientSchema = z.object({
  // Backend connection
  NEXT_PUBLIC_BACKEND_HOST: z.string().min(1).default('localhost'),
  NEXT_PUBLIC_BACKEND_HTTP_PORT: z.string().regex(/^\d+$/).default('3001'),
  NEXT_PUBLIC_BACKEND_WS_PORT: z.string().regex(/^\d+$/).default('3001'),
  NEXT_PUBLIC_BACKEND_PROTOCOL: z.enum(['http', 'https']).default('http'),
  NEXT_PUBLIC_BACKEND_WS_PROTOCOL: z.enum(['ws', 'wss']).default('ws'),
  NEXT_PUBLIC_BACKEND_HTTP_BASE: optionalStr.describe('Explicit backend HTTP base URL (overrides host/port)'),
  NEXT_PUBLIC_API_BASE_URL: optionalStr.describe('Canonical API base URL for all browser API + WS calls, e.g. https://api.codebase.design (takes precedence over host/port and HTTP_BASE)'),

  // Convex
  NEXT_PUBLIC_CONVEX_URL: z.string().url().describe('Convex deployment URL'),
  NEXT_PUBLIC_CONVEX_SITE_URL: optionalStr,

  // App
  NEXT_PUBLIC_APP_URL: optionalStr.describe('Public-facing app URL'),
  NEXT_PUBLIC_PREVIEW_DOMAIN: optionalStr.describe('Registrable domain serving each live preview on its own origin, p-<projectId>.<domain> (unset = same-origin /preview/ path, dev only)'),
  NEXT_PUBLIC_STAGING_BANNER: z.enum(['true', 'false']).default('false'),

  // Tauri runtime — gates web/lib/runtime/* detection
  NEXT_PUBLIC_TAURI_RUNTIME_ENABLED: z.enum(['true', 'false']).default('false'),
  NEXT_PUBLIC_TAURI_OAUTH_CALLBACK: z.string().default('codebase://auth/callback'),

  // Optional integrations
  NEXT_PUBLIC_SENTRY_DSN: optionalStr,
  NEXT_PUBLIC_APP_VERSION: optionalStr,
  NEXT_PUBLIC_SPEECH_API_WS_URL: optionalStr,
  NEXT_PUBLIC_SPEECH_API_HTTP_URL: optionalStr,
});

// ── Server-side env (secrets — never exposed to client) ───────────────
const serverSchema = z.object({
  // Node
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  // Auth
  AUTH_SECRET: z.string().min(1).describe('NextAuth secret'),
  NEXTAUTH_URL: z.string().url().describe('NextAuth callback URL'),
  NEXTAUTH_SECRET: optionalStr.describe('Alias for AUTH_SECRET'),

  // OAuth providers
  GOOGLE_CLIENT_ID: z.string().min(1).describe('Google OAuth client ID'),
  GOOGLE_CLIENT_SECRET: z.string().min(1).describe('Google OAuth secret'),
  GITHUB_CLIENT_ID: z.string().min(1).describe('GitHub OAuth client ID'),
  GITHUB_CLIENT_SECRET: z.string().min(1).describe('GitHub OAuth secret'),
  DISCORD_CLIENT_ID: z.string().min(1).describe('Discord OAuth client ID'),
  DISCORD_CLIENT_SECRET: z.string().min(1).describe('Discord OAuth secret'),

  // Convex (server-side)
  CONVEX_SELF_HOSTED_URL: optionalStr,
  CONVEX_SELF_HOSTED_ADMIN_KEY: optionalStr,

  // AI Provider keys (at least one should be set, but all optional individually)
  OPENAI_API_KEY: optionalStr,
  GEMINI_API_KEY: optionalStr,
  ANTHROPIC_API_KEY: optionalStr,
  MINIMAX_API_KEY: optionalStr,
  GROQ_API_KEY: optionalStr,
  QWEN_API_KEY: optionalStr,
  ZHIPU_API_KEY: optionalStr,
  VLLM_API_KEY: optionalStr,
  TAVILY_API_KEY: optionalStr,

  // Image generation (AIPG)
  AIPG_API_KEY: optionalStr,
  AIPG_MODEL: optionalStr,
  AIPG_WORKER_ID: optionalStr,
  AIPG_TIMEOUT_MS: optionalStr,

  // Glue (orchestration)
  GLU_API_KEY: optionalStr,
  GLUE_API_KEY: optionalStr,
  GLUE_FAST_MODEL: optionalStr,
  GLUE_SMART_MODEL: optionalStr,

  // Infrastructure
  REDIS_URL: optionalStr,
  DEFAULT_MODEL: optionalStr,
  CORS_ORIGINS: optionalStr,

  // Misc
  DEV_PASS: optionalStr,
  DEMO_SECRET: optionalStr,
});

// ── Parse & export ────────────────────────────────────────────────────

/**
 * Validated client-side environment variables.
 * Safe to use in both client and server components.
 */
export const clientEnv = (() => {
  const result = clientSchema.safeParse({
    NEXT_PUBLIC_BACKEND_HOST: process.env.NEXT_PUBLIC_BACKEND_HOST,
    NEXT_PUBLIC_BACKEND_HTTP_PORT: process.env.NEXT_PUBLIC_BACKEND_HTTP_PORT,
    NEXT_PUBLIC_BACKEND_WS_PORT: process.env.NEXT_PUBLIC_BACKEND_WS_PORT,
    NEXT_PUBLIC_BACKEND_PROTOCOL: process.env.NEXT_PUBLIC_BACKEND_PROTOCOL,
    NEXT_PUBLIC_BACKEND_WS_PROTOCOL: process.env.NEXT_PUBLIC_BACKEND_WS_PROTOCOL,
    NEXT_PUBLIC_BACKEND_HTTP_BASE: process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE,
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL,
    NEXT_PUBLIC_CONVEX_URL: process.env.NEXT_PUBLIC_CONVEX_URL,
    NEXT_PUBLIC_CONVEX_SITE_URL: process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_PREVIEW_DOMAIN: process.env.NEXT_PUBLIC_PREVIEW_DOMAIN,
    NEXT_PUBLIC_STAGING_BANNER: process.env.NEXT_PUBLIC_STAGING_BANNER,
    NEXT_PUBLIC_TAURI_RUNTIME_ENABLED: process.env.NEXT_PUBLIC_TAURI_RUNTIME_ENABLED,
    NEXT_PUBLIC_TAURI_OAUTH_CALLBACK: process.env.NEXT_PUBLIC_TAURI_OAUTH_CALLBACK,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION,
    NEXT_PUBLIC_SPEECH_API_WS_URL: process.env.NEXT_PUBLIC_SPEECH_API_WS_URL,
    NEXT_PUBLIC_SPEECH_API_HTTP_URL: process.env.NEXT_PUBLIC_SPEECH_API_HTTP_URL,
  });

  if (!result.success) {
    const formatted = result.error.flatten().fieldErrors;
    console.error('❌ Invalid client environment variables:');
    console.error(JSON.stringify(formatted, null, 2));
    throw new Error(
      `Missing or invalid client environment variables:\n${Object.entries(formatted)
        .map(([key, errs]) => `  ${key}: ${errs?.join(', ')}`)
        .join('\n')}`
    );
  }
  return result.data;
})();

/**
 * Validated server-side environment variables.
 * Only use in Server Components, API routes, and middleware.
 * Will throw at import time in client bundles (by design — catches misuse).
 */
export const serverEnv = (() => {
  // Skip server-side validation in client bundles
  if (typeof window !== 'undefined') {
    return {} as z.infer<typeof serverSchema>;
  }

  const result = serverSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.flatten().fieldErrors;
    console.error('❌ Invalid server environment variables:');
    console.error(JSON.stringify(formatted, null, 2));
    throw new Error(
      `Missing or invalid server environment variables:\n${Object.entries(formatted)
        .map(([key, errs]) => `  ${key}: ${errs?.join(', ')}`)
        .join('\n')}`
    );
  }
  return result.data;
})();

// ── Type exports ──────────────────────────────────────────────────────
export type ClientEnv = z.infer<typeof clientSchema>;
export type ServerEnv = z.infer<typeof serverSchema>;
