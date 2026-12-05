/**
 * Test helper for the Convex auth identity migration (B0–B8).
 *
 * Functions now derive the caller from `ctx.auth.getUserIdentity()` instead of
 * a client-supplied `callerExternalId` / `userId` argument. In convex-test that
 * identity is set with `t.withIdentity({ subject })`. `asUser(t, externalId)`
 * returns a client bound to that identity so a test call runs *as* that user —
 * exactly what the JWT bridge does in production (sub = externalId).
 */
export const TEST_ISSUER = 'https://codebase.design';

export function asUser(t: any, externalId: string) {
  return t.withIdentity({ subject: externalId, issuer: TEST_ISSUER });
}
