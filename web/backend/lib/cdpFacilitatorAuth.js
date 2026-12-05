/**
 * Coinbase Developer Platform auth for the x402 facilitator, without
 * @coinbase/cdp-sdk (it drags in the Solana stack, whose peers conflict with
 * this package's TypeScript). CDP authenticates each facilitator call with a
 * short-lived JWT signed by the API key secret: ES256 for PEM EC keys,
 * EdDSA for base64 Ed25519 keys (64 bytes: seed + public key). Claims are
 * `sub` = key id, `iss` = "cdp", `uris` = ["<METHOD> <host><path>"], valid
 * for 120 s, with a random `nonce` in the protected header. This mirrors
 * the SDK's generateJwt; the facilitator rejects anything else.
 */
import { randomBytes } from 'node:crypto';
import { SignJWT, importJWK, importPKCS8 } from 'jose';
import { HTTPFacilitatorClient } from '@x402/core/server';

export const CDP_FACILITATOR_URL = 'https://api.cdp.coinbase.com/platform/v2/x402';
const JWT_TTL_SECONDS = 120;

function isEd25519Secret(secret) {
  try { return Buffer.from(secret, 'base64').length === 64; } catch { return false; }
}

/**
 * @param {{ apiKeyId: string, apiKeySecret: string, method: string, host: string, path: string, now?: number }} opts
 * @returns {Promise<string>} compact JWS
 */
export async function generateCdpJwt({ apiKeyId, apiKeySecret, method, host, path, now = Math.floor(Date.now() / 1000) }) {
  if (!apiKeyId) throw new Error('CDP API key id is required');
  if (!apiKeySecret) throw new Error('CDP API key secret is required');
  const claims = { sub: apiKeyId, iss: 'cdp', uris: [`${method} ${host}${path}`] };
  const nonce = randomBytes(16).toString('hex');
  const header = { kid: apiKeyId, typ: 'JWT', nonce };

  let key;
  let alg;
  if (isEd25519Secret(apiKeySecret)) {
    const decoded = Buffer.from(apiKeySecret, 'base64');
    key = await importJWK({ kty: 'OKP', crv: 'Ed25519', d: decoded.subarray(0, 32).toString('base64url'), x: decoded.subarray(32).toString('base64url') }, 'EdDSA');
    alg = 'EdDSA';
  } else {
    try {
      key = await importPKCS8(apiKeySecret, 'ES256');
    } catch (err) {
      throw new Error(`CDP API key secret must be a PEM EC private key or a base64 Ed25519 key: ${err.message}`);
    }
    alg = 'ES256';
  }
  return new SignJWT(claims)
    .setProtectedHeader({ ...header, alg })
    .setIssuedAt(now)
    .setNotBefore(now)
    .setExpirationTime(now + JWT_TTL_SECONDS)
    .sign(key);
}

/** The per-endpoint auth headers the x402 facilitator client asks for. */
export function cdpAuthHeaders({ apiKeyId, apiKeySecret, baseUrl = CDP_FACILITATOR_URL }) {
  const url = new URL(baseUrl);
  const basePath = url.pathname.replace(/\/$/, '');
  const forEndpoint = async (path, method) => ({
    Authorization: `Bearer ${await generateCdpJwt({ apiKeyId, apiKeySecret, method, host: url.host, path })}`,
    'Correlation-Context': 'sdkLanguage=typescript,source=codebase',
  });
  return async () => {
    const [verify, settle, supported] = await Promise.all([
      forEndpoint(`${basePath}/verify`, 'POST'),
      forEndpoint(`${basePath}/settle`, 'POST'),
      forEndpoint(`${basePath}/supported`, 'GET'),
    ]);
    return { verify, settle, supported };
  };
}

/** A facilitator client for Base mainnet through CDP. */
export function createCdpFacilitatorClient({ apiKeyId, apiKeySecret, baseUrl = CDP_FACILITATOR_URL }) {
  return new HTTPFacilitatorClient({ url: baseUrl, createAuthHeaders: cdpAuthHeaders({ apiKeyId, apiKeySecret, baseUrl }) });
}
