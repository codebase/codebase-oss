/**
 * Local dev bypass — lets a developer exercise auth-gated surfaces without a
 * real sign-in. Both conditions are build-time constants inlined by Next, so a
 * production bundle can never turn this on at runtime.
 */
export function isDevSettingsBypassEnabled(): boolean {
  return process.env.NODE_ENV === 'development'
    && process.env.NEXT_PUBLIC_DEV_SETTINGS_BYPASS === 'true';
}

/**
 * Synthetic externalId the bypass authenticates as. /api/convex-token mints a
 * Convex JWT with this `sub` (dev only), and the matching users row carries an
 * admin role so role-gated Convex functions answer instead of failing closed.
 */
export const DEV_BYPASS_EXTERNAL_ID = 'dev-bypass';
