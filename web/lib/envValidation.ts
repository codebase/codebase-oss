/**
 * Boot-time environment validation (B13).
 *
 * The previous zod schema in lib/env.ts was imported nowhere, so the app booted
 * half-configured and only failed at the first user interaction. This runs from
 * instrumentation.ts at server startup and fails LOUD in production when a
 * genuinely-critical variable is missing, so a misconfigured deploy never serves
 * traffic. Recommended-but-optional integrations only warn.
 *
 * Kept deliberately narrow and reality-matching: OAuth providers are configured
 * conditionally (buildConfiguredOAuthProviders), so none is individually
 * required — but at least one sign-in path must exist.
 */

type Check = { key: string; present: boolean; hint: string };

function has(name: string): boolean {
  const v = process.env[name];
  return typeof v === 'string' && v.trim().length > 0;
}

export type EnvValidationResult = {
  ok: boolean;
  missingCritical: Check[];
  missingRecommended: Check[];
};

export function evaluateServerEnv(): EnvValidationResult {
  // CRITICAL — the core product cannot function without these.
  const critical: Check[] = [
    {
      key: 'AUTH_SECRET',
      present: has('AUTH_SECRET') || has('NEXTAUTH_SECRET'),
      hint: 'NextAuth session signing secret (AUTH_SECRET or NEXTAUTH_SECRET).',
    },
    {
      key: 'NEXT_PUBLIC_CONVEX_URL',
      present: has('NEXT_PUBLIC_CONVEX_URL'),
      hint: 'Convex deployment URL — the workspace/builder reads it on the client.',
    },
    {
      key: 'NEXTAUTH_URL',
      present: has('NEXTAUTH_URL') || has('AUTH_URL') || has('NEXT_PUBLIC_APP_URL'),
      hint: 'Canonical app URL for OAuth callbacks (NEXTAUTH_URL/AUTH_URL/NEXT_PUBLIC_APP_URL).',
    },
  ];

  // A sign-in path must exist: at least one OAuth provider OR wallet.
  const hasOAuth =
    (has('GOOGLE_CLIENT_ID') && has('GOOGLE_CLIENT_SECRET')) ||
    (has('GITHUB_CLIENT_ID') && has('GITHUB_CLIENT_SECRET')) ||
    (has('DISCORD_CLIENT_ID') && has('DISCORD_CLIENT_SECRET'));
  const hasWallet = has('NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID') || has('BASE_RPC_URL');
  critical.push({
    key: 'SIGN_IN_METHOD',
    present: hasOAuth || hasWallet,
    hint: 'No login method configured — set an OAuth provider pair or wallet login.',
  });

  // RECOMMENDED — degraded but bootable without these.
  const recommended: Check[] = [
    {
      key: 'CONVEX_SELF_HOSTED_ADMIN_KEY',
      present: has('CONVEX_SELF_HOSTED_ADMIN_KEY'),
      hint: 'Server→Convex admin key; user provisioning and backend writes no-op without it.',
    },
    {
      key: 'CONVEX_AUTH_JWT_PRIVATE_KEY',
      present: has('CONVEX_AUTH_JWT_PRIVATE_KEY'),
      hint: 'Convex auth bridge signing key; without it browser Convex calls stay anonymous and owner-scoped reads fail closed.',
    },
    {
      key: 'STRIPE_SECRET_KEY',
      present: has('STRIPE_SECRET_KEY'),
      hint: 'Billing/checkout is disabled without Stripe configured.',
    },
    {
      key: 'NEXT_PUBLIC_SENTRY_DSN',
      present: has('NEXT_PUBLIC_SENTRY_DSN') || has('SENTRY_DSN'),
      hint: 'Error monitoring is off without a Sentry DSN.',
    },
  ];

  const missingCritical = critical.filter((c) => !c.present);
  const missingRecommended = recommended.filter((c) => !c.present);
  return { ok: missingCritical.length === 0, missingCritical, missingRecommended };
}

/**
 * Run at server startup. Throws in production when a critical var is missing
 * (fail-loud boot); only warns in development/test and for recommended vars.
 */
export function validateServerEnv(
  isProduction = process.env.NODE_ENV === 'production',
): EnvValidationResult {
  const result = evaluateServerEnv();

  if (result.missingRecommended.length) {
    console.warn(
      '[env] recommended variables not set:\n' +
        result.missingRecommended.map((c) => `  - ${c.key}: ${c.hint}`).join('\n'),
    );
  }

  if (result.missingCritical.length) {
    const lines = result.missingCritical.map((c) => `  - ${c.key}: ${c.hint}`).join('\n');
    const msg = `[env] missing required environment variables:\n${lines}`;
    if (isProduction) {
      // Fail loud — refuse to serve a half-configured production deploy.
      throw new Error(msg);
    }
    console.warn(`${msg}\n[env] continuing in non-production despite missing required vars.`);
  }

  return result;
}
