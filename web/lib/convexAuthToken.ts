/**
 * Convex auth JWT bridge (B0) — server-side signing helpers.
 *
 * Mints short-lived RS256 JWTs whose `sub` is the user's externalId. The
 * self-hosted Convex backend validates them via the customJwt provider in
 * web/convex/auth.config.ts, so `ctx.auth.getUserIdentity().subject` becomes
 * the trusted caller identity inside every Convex function.
 *
 * Uses Node's built-in crypto (no extra dependency). The private key lives only
 * in this server runtime; the matching public JWKS is served from
 * /api/convex/jwks and embedded in the Convex deployment config.
 */
import { createSign, createPrivateKey, createPublicKey, type KeyObject } from 'crypto';

const TTL_SEC = 60 * 60; // 1h — short enough to bound a leaked token, long enough to avoid churn.

export class ConvexAuthNotConfiguredError extends Error {
  constructor() {
    super('Convex auth JWT bridge is not configured (CONVEX_AUTH_JWT_PRIVATE_KEY missing)');
    this.name = 'ConvexAuthNotConfiguredError';
  }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function readPrivateKeyPem(): string | null {
  const raw = process.env.CONVEX_AUTH_JWT_PRIVATE_KEY;
  if (!raw) return null;
  // Stored single-line in .env with escaped newlines; restore real newlines.
  return raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw;
}

let cachedPrivate: KeyObject | null = null;
function privateKeyObject(): KeyObject | null {
  if (cachedPrivate) return cachedPrivate;
  const pem = readPrivateKeyPem();
  if (!pem) return null;
  cachedPrivate = createPrivateKey(pem);
  return cachedPrivate;
}

export function isConvexAuthConfigured(): boolean {
  return Boolean(readPrivateKeyPem());
}

export function getIssuer(): string {
  return process.env.CONVEX_AUTH_ISSUER || 'https://codebase.design';
}

export function getAudience(): string {
  return process.env.CONVEX_AUTH_AUDIENCE || 'convex';
}

function getKid(): string | undefined {
  return process.env.CONVEX_AUTH_JWT_KID || undefined;
}

/**
 * Mint a Convex-verifiable JWT for `subject` (the user's externalId).
 * Throws ConvexAuthNotConfiguredError when no signing key is present so callers
 * can fail closed (prod) or degrade to anonymous (dev) explicitly.
 */
export function mintConvexToken(
  subject: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): { token: string; expiresAt: number } {
  const key = privateKeyObject();
  if (!key) throw new ConvexAuthNotConfiguredError();
  if (!subject) throw new Error('mintConvexToken: subject is required');

  const exp = nowSec + TTL_SEC;
  const header: Record<string, string> = { alg: 'RS256', typ: 'JWT' };
  const kid = getKid();
  if (kid) header.kid = kid;

  const payload = {
    iss: getIssuer(),
    aud: getAudience(),
    sub: subject,
    iat: nowSec,
    exp,
  };

  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = createSign('RSA-SHA256').update(signingInput).sign(key);
  return { token: `${signingInput}.${base64url(signature)}`, expiresAt: exp * 1000 };
}

/**
 * Public JWKS derived from the configured private key — served at
 * /api/convex/jwks and used as the Convex `jwks` source for key rotation.
 */
export function getPublicJwks(): { keys: Array<Record<string, unknown>> } | null {
  const key = privateKeyObject();
  if (!key) return null;
  const jwk = createPublicKey(key).export({ format: 'jwk' }) as Record<string, unknown>;
  jwk.use = 'sig';
  jwk.alg = 'RS256';
  const kid = getKid();
  if (kid) jwk.kid = kid;
  return { keys: [jwk] };
}
