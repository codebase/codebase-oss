import { NextResponse } from 'next/server';
import { getPublicJwks } from '@/lib/convexAuthToken';

/**
 * Public JWKS for the Convex auth JWT bridge (B0). Non-secret — this is the
 * verification key for tokens minted at /api/convex-token. Convex normally
 * reads the JWKS from its own env (CONVEX_AUTH_JWKS), but exposing it here gives
 * a single source of truth for key rotation and lets the Convex deployment be
 * pointed at this URL instead of an embedded data: URI.
 */
export async function GET() {
  const jwks = getPublicJwks();
  if (!jwks) {
    return NextResponse.json(
      { keys: [] },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  }
  return NextResponse.json(jwks, {
    headers: { 'cache-control': 'public, max-age=300' },
  });
}
