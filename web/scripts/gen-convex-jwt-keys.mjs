#!/usr/bin/env node
/**
 * Generate the RS256 keypair for the Convex auth JWT bridge (B0).
 *
 * Next.js mints short-lived user JWTs (sub = externalId) signed with the
 * private key; the self-hosted Convex backend validates them against the
 * public JWKS declared in web/convex/auth.config.ts. This makes
 * `ctx.auth.getUserIdentity()` the real trust root instead of a
 * client-supplied `userId` argument.
 *
 * Usage:
 *   node scripts/gen-convex-jwt-keys.mjs           # print env lines
 *   node scripts/gen-convex-jwt-keys.mjs >> .env.local
 *
 * Then set CONVEX_AUTH_JWKS (the printed data: URI) in the Convex deployment
 * env as well, so the backend can verify signatures. The public JWKS is not
 * secret; the private key must never leave the Next.js runtime env.
 */
import { generateKeyPairSync, createPublicKey, randomUUID } from 'node:crypto';

const issuer = process.env.CONVEX_AUTH_ISSUER || 'https://codebase.design';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const kid = randomUUID();

const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
jwk.use = 'sig';
jwk.alg = 'RS256';
jwk.kid = kid;
const jwksDataUri =
  'data:application/json;base64,' +
  Buffer.from(JSON.stringify({ keys: [jwk] })).toString('base64');

const privOneLine = pkcs8.replace(/\n/g, '\\n');

process.stdout.write(
  [
    '',
    '# ─── Convex auth JWT bridge (generated) ───',
    `CONVEX_AUTH_ISSUER=${issuer}`,
    'CONVEX_AUTH_AUDIENCE=convex',
    `CONVEX_AUTH_JWT_KID=${kid}`,
    `CONVEX_AUTH_JWT_PRIVATE_KEY="${privOneLine}"`,
    `CONVEX_AUTH_JWKS=${jwksDataUri}`,
    '',
  ].join('\n') + '\n',
);
