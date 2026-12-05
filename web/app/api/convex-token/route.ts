import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import {
  mintConvexToken,
  isConvexAuthConfigured,
} from '@/lib/convexAuthToken';
import { DEV_BYPASS_EXTERNAL_ID, isDevSettingsBypassEnabled } from '@/lib/devSettingsBypass';
import { ensureDevBypassOperator } from '@/lib/devBypassOperator';

/**
 * Convex auth JWT bridge (B0). The browser Convex client calls this via
 * ConvexProviderWithAuth's `fetchAccessToken`. Returns a short-lived RS256 JWT
 * (sub = the signed-in user's externalId) that Convex validates against the
 * customJwt provider in web/convex/auth.config.ts.
 *
 * - No session  -> { token: null } so the client stays anonymous (reads return
 *   public/empty data, owner-scoped functions fail closed).
 * - No session + dev bypass -> a token for the synthetic dev operator, so
 *   role-gated surfaces (/admin) answer without a real sign-in. Gated on
 *   NODE_ENV === 'development', so a production build can never take this path.
 * - Misconfigured signing key in production -> 500 (fail loud; the whole point
 *   of the bridge is that identity is enforced).
 */
export async function GET() {
  const session = await auth();
  let subject = session?.user?.id;

  if (!subject && isDevSettingsBypassEnabled()) {
    await ensureDevBypassOperator();
    subject = DEV_BYPASS_EXTERNAL_ID;
  }

  if (!subject) {
    return NextResponse.json(
      { token: null, expiresAt: 0 },
      { headers: { 'cache-control': 'no-store' } },
    );
  }

  if (!isConvexAuthConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'convex_auth_unconfigured' },
        { status: 500, headers: { 'cache-control': 'no-store' } },
      );
    }
    // Dev without a key: stay anonymous rather than crash the app.
    return NextResponse.json(
      { token: null, expiresAt: 0 },
      { headers: { 'cache-control': 'no-store' } },
    );
  }

  const { token, expiresAt } = mintConvexToken(subject);
  return NextResponse.json(
    { token, expiresAt },
    { headers: { 'cache-control': 'no-store' } },
  );
}
