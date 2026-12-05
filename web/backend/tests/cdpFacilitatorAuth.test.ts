/**
 * CDP facilitator auth without the SDK: the JWT must carry exactly what the
 * facilitator checks (key id as sub/kid, iss cdp, the request URI, a 120 s
 * window, a nonce) and be signed with the key type the secret implies.
 */
import { describe, expect, it } from 'vitest';
import { exportPKCS8, exportJWK, generateKeyPair, jwtVerify, decodeProtectedHeader } from 'jose';
// @ts-ignore — plain JS module
import { cdpAuthHeaders, generateCdpJwt } from '../lib/cdpFacilitatorAuth.js';

describe('generateCdpJwt', () => {
  it('signs ES256 for a PEM EC key with the CDP claim shape', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
    const pem = await exportPKCS8(privateKey);
    const now = 1_800_000_000;
    const jwt = await generateCdpJwt({ apiKeyId: 'organizations/o/apiKeys/k', apiKeySecret: pem, method: 'POST', host: 'api.cdp.coinbase.com', path: '/platform/v2/x402/settle', now });
    const header = decodeProtectedHeader(jwt);
    expect(header).toMatchObject({ alg: 'ES256', typ: 'JWT', kid: 'organizations/o/apiKeys/k' });
    expect(String(header.nonce)).toMatch(/^[0-9a-f]{32}$/);
    const { payload } = await jwtVerify(jwt, publicKey, { currentDate: new Date(now * 1000 + 1000) });
    expect(payload).toEqual({
      sub: 'organizations/o/apiKeys/k', iss: 'cdp', uris: ['POST api.cdp.coinbase.com/platform/v2/x402/settle'],
      iat: now, nbf: now, exp: now + 120,
    });
  });

  it('signs EdDSA for a base64 Ed25519 seed+public secret', async () => {
    const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
    const jwk = await exportJWK(privateKey);
    const secret = Buffer.concat([Buffer.from(jwk.d!, 'base64url'), Buffer.from(jwk.x!, 'base64url')]).toString('base64');
    const jwt = await generateCdpJwt({ apiKeyId: 'k2', apiKeySecret: secret, method: 'GET', host: 'api.cdp.coinbase.com', path: '/platform/v2/x402/supported' });
    expect(decodeProtectedHeader(jwt)).toMatchObject({ alg: 'EdDSA', kid: 'k2' });
    const { payload } = await jwtVerify(jwt, publicKey);
    expect(payload.uris).toEqual(['GET api.cdp.coinbase.com/platform/v2/x402/supported']);
    expect(Number(payload.exp) - Number(payload.nbf)).toBe(120);
  });

  it('rejects secrets that are neither', async () => {
    await expect(generateCdpJwt({ apiKeyId: 'k', apiKeySecret: 'nope', method: 'POST', host: 'h', path: '/p' })).rejects.toThrow(/PEM EC private key or a base64 Ed25519 key/);
    await expect(generateCdpJwt({ apiKeyId: '', apiKeySecret: 'x', method: 'POST', host: 'h', path: '/p' })).rejects.toThrow(/key id/);
  });
});

describe('cdpAuthHeaders', () => {
  it('produces a bearer per facilitator endpoint bound to that endpoint', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
    const headers = await cdpAuthHeaders({ apiKeyId: 'k', apiKeySecret: await exportPKCS8(privateKey) })();
    for (const [name, method, path] of [['verify', 'POST', '/platform/v2/x402/verify'], ['settle', 'POST', '/platform/v2/x402/settle'], ['supported', 'GET', '/platform/v2/x402/supported']] as const) {
      const token = headers[name]!.Authorization.replace(/^Bearer /, '');
      const { payload } = await jwtVerify(token, publicKey);
      expect(payload.uris).toEqual([`${method} api.cdp.coinbase.com${path}`]);
      expect(headers[name]!['Correlation-Context']).toContain('source=codebase');
    }
    // Every call mints fresh tokens (fresh nonce, fresh window).
    const again = await cdpAuthHeaders({ apiKeyId: 'k', apiKeySecret: await exportPKCS8(privateKey) })();
    expect(again.verify!.Authorization).not.toBe(headers.verify!.Authorization);
  });
});
