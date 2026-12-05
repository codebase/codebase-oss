/**
 * Wallet session as a first-class credential.
 *
 * The Base builder authenticates by wallet (SIWE → HMAC-signed
 * codebase-session cookie). getWalletSessionUser verifies that cookie, and
 * getSessionExternalId now accepts it alongside the NextAuth cookie so a
 * wallet user can own and open projects through requireAuthOrSession. These
 * tests pin the trust boundary: only a validly-signed, non-expired token
 * yields an identity.
 */
import { describe, it, expect, beforeAll } from 'vitest';
// @ts-ignore — JS module without type declarations
import { getWalletSessionUser, __testUtils } from '../routes/auth.js';
// @ts-ignore
import { getSessionExternalId as oauthGetSessionExternalId } from '../routes/oauth.js';

beforeAll(() => {
  // createSessionToken/getSessionSecret need a secret present.
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-wallet-secret-1234567890';
});

function reqWithCookie(cookie?: string) {
  return { headers: cookie ? { cookie } : {} } as any;
}

describe('getWalletSessionUser', () => {
  it('returns the identity for a validly-signed token', () => {
    const token = __testUtils.createSessionToken('user-abc', '0xWALLET');
    const user = getWalletSessionUser(reqWithCookie(`codebase-session=${token}`));
    expect(user).toEqual({ userId: 'user-abc', walletAddress: '0xWALLET' });
  });

  it('rejects a tampered token', () => {
    const token = __testUtils.createSessionToken('user-abc', '0xWALLET');
    const tampered = token.slice(0, -2) + (token.endsWith('a') ? 'bb' : 'aa');
    expect(getWalletSessionUser(reqWithCookie(`codebase-session=${tampered}`))).toBeNull();
  });

  it('returns null when no cookie is present', () => {
    expect(getWalletSessionUser(reqWithCookie())).toBeNull();
    expect(getWalletSessionUser(reqWithCookie('other=1'))).toBeNull();
  });

  it('coexists with other cookies', () => {
    const token = __testUtils.createSessionToken('user-xyz', '0xABC');
    const user = getWalletSessionUser(reqWithCookie(`foo=bar; codebase-session=${token}; baz=qux`));
    expect(user?.userId).toBe('user-xyz');
  });
});

describe('getSessionExternalId accepts the wallet cookie', () => {
  it('resolves a wallet-only session to its userId', async () => {
    const token = __testUtils.createSessionToken('wallet-user-1', '0xDEF');
    const externalId = await oauthGetSessionExternalId(reqWithCookie(`codebase-session=${token}`));
    expect(externalId).toBe('wallet-user-1');
  });

  it('returns null for no recognized session', async () => {
    expect(await oauthGetSessionExternalId(reqWithCookie())).toBeNull();
    expect(await oauthGetSessionExternalId(reqWithCookie('codebase-session=garbage'))).toBeNull();
  });
});
