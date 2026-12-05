import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPairSync, createPublicKey, createVerify, randomUUID } from 'crypto';

// Fresh module state per test (the signing key is cached on first use).
async function freshModule() {
  return import('./convexAuthToken?t=' + randomUUID());
}

function setKeyEnv() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const kid = randomUUID();
  process.env.CONVEX_AUTH_JWT_PRIVATE_KEY = pem.trim().replace(/\n/g, '\\n');
  process.env.CONVEX_AUTH_JWT_KID = kid;
  process.env.CONVEX_AUTH_ISSUER = 'https://test.codebase.design';
  process.env.CONVEX_AUTH_AUDIENCE = 'convex';
  return { kid };
}

function decodeSegment(seg: string) {
  return JSON.parse(Buffer.from(seg, 'base64url').toString('utf8'));
}

describe('convex auth token bridge', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    delete process.env.CONVEX_AUTH_JWT_PRIVATE_KEY;
    delete process.env.CONVEX_AUTH_JWT_KID;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it('reports unconfigured when no key is present', async () => {
    const mod = await freshModule();
    expect(mod.isConvexAuthConfigured()).toBe(false);
    expect(() => mod.mintConvexToken('user@example.com')).toThrow(/not configured/);
    expect(mod.getPublicJwks()).toBeNull();
  });

  it('mints a token whose signature verifies against the published JWKS', async () => {
    const { kid } = setKeyEnv();
    const mod = await freshModule();

    const { token, expiresAt } = mod.mintConvexToken('user@example.com', 1_000_000);
    const [headerB64, payloadB64, sigB64] = token.split('.');

    const header = decodeSegment(headerB64);
    const payload = decodeSegment(payloadB64);
    expect(header).toMatchObject({ alg: 'RS256', typ: 'JWT', kid });
    expect(payload).toMatchObject({
      iss: 'https://test.codebase.design',
      aud: 'convex',
      sub: 'user@example.com',
      iat: 1_000_000,
      exp: 1_000_000 + 3600,
    });
    expect(expiresAt).toBe((1_000_000 + 3600) * 1000);

    // Reconstruct the public key from the JWKS and verify the signature —
    // this is exactly what Convex's customJwt provider does.
    const jwks = mod.getPublicJwks();
    expect(jwks?.keys[0]).toMatchObject({ kty: 'RSA', use: 'sig', alg: 'RS256', kid });
    const publicKey = createPublicKey({ key: jwks!.keys[0], format: 'jwk' } as Parameters<typeof createPublicKey>[0]);
    const ok = createVerify('RSA-SHA256')
      .update(`${headerB64}.${payloadB64}`)
      .verify(publicKey, Buffer.from(sigB64, 'base64url'));
    expect(ok).toBe(true);
  });

  it('rejects a tampered payload', async () => {
    setKeyEnv();
    const mod = await freshModule();
    const { token } = mod.mintConvexToken('user@example.com');
    const [headerB64, , sigB64] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ iss: 'https://test.codebase.design', aud: 'convex', sub: 'attacker@evil.com' }),
    ).toString('base64url');

    const jwks = mod.getPublicJwks();
    const publicKey = createPublicKey({ key: jwks!.keys[0], format: 'jwk' } as Parameters<typeof createPublicKey>[0]);
    const ok = createVerify('RSA-SHA256')
      .update(`${headerB64}.${forged}`)
      .verify(publicKey, Buffer.from(sigB64, 'base64url'));
    expect(ok).toBe(false);
  });
});
