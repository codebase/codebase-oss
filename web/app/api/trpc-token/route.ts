import { NextResponse } from 'next/server';
import { createHmac } from 'crypto';
import { auth } from '@/lib/auth';

const TTL_SEC = 60 * 60;

function getSecret(): string {
  const secret = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET, NEXTAUTH_SECRET, or AUTH_SECRET must be set in production');
  }
  // Must match the dev fallback in web/backend/routes/oauth.js so HS256 signatures verify.
  return 'codebase-oauth-secret-change-me';
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function signJWT(sub: string): { token: string; expiresAt: number } {
  const secret = getSecret();
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const exp = now + TTL_SEC;
  // Match verified cookie sessions in requireAuthOrSession. Browser requests
  // prefer this bearer token, so identity alone cannot satisfy scope guards.
  const body = base64url(JSON.stringify({
    sub, iat: now, exp,
    client_id: 'session',
    scopes: ['inference', 'projects', 'credits'],
  }));
  const signature = base64url(
    createHmac('sha256', secret).update(`${header}.${body}`).digest(),
  );
  return { token: `${header}.${body}.${signature}`, expiresAt: exp * 1000 };
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json(
      { token: null, expiresAt: 0 },
      { headers: { 'cache-control': 'no-store' } },
    );
  }
  const { token, expiresAt } = signJWT(session.user.id);
  return NextResponse.json({ token, expiresAt }, { headers: { 'cache-control': 'no-store' } });
}
