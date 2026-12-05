import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { createRateLimitIdentityResolver, resolveRateLimitIdentity } from '../middleware/requestIdentity.js';
// @ts-expect-error — plain JS module
import { createJWT } from '../routes/oauth.js';
// @ts-expect-error — plain JS module
import { createSessionToken } from '../lib/walletSession.js';

async function run(mw: (req: unknown, res: unknown, next: () => void) => Promise<void>, headers: Record<string, string>) {
  const req: { headers: Record<string, string>; rateLimitIdentity?: { sub: string } } = { headers };
  const next = vi.fn();
  await mw(req, {}, next);
  expect(next).toHaveBeenCalledTimes(1);
  return req.rateLimitIdentity;
}

describe('resolveRateLimitIdentity (pre-auth bucketing)', () => {
  it('labels a request carrying a valid bearer JWT with its subject', async () => {
    const token = createJWT({ sub: 'user-jwt', scopes: ['inference'] }, 600);
    expect(await run(resolveRateLimitIdentity, { authorization: `Bearer ${token}` })).toEqual({ sub: 'user-jwt' });
  });

  it('labels a wallet session cookie holder', async () => {
    const cookie = `codebase-session=${encodeURIComponent(createSessionToken('user-wallet', '0xabc'))}`;
    expect(await run(resolveRateLimitIdentity, { cookie })).toEqual({ sub: 'user-wallet' });
  });

  it('leaves forged, expired or missing credentials anonymous', async () => {
    const expired = createJWT({ sub: 'user-old' }, -10);
    const forged = `${createJWT({ sub: 'user-x' }, 600).slice(0, -4)}AAAA`;
    for (const headers of [
      { authorization: `Bearer ${expired}` },
      { authorization: `Bearer ${forged}` },
      { authorization: 'Bearer not-a-jwt' },
      { 'x-api-key': 'cb_live_whatever' },
      { cookie: 'codebase-session=tampered' },
      {},
    ]) {
      expect(await run(resolveRateLimitIdentity, headers), JSON.stringify(headers)).toBeUndefined();
    }
  });

  it('never throws past the limiter when a verifier fails', async () => {
    const mw = createRateLimitIdentityResolver({
      verifyToken: () => { throw new Error('boom'); },
      sessionIdentity: async () => { throw new Error('boom'); },
    });
    expect(await run(mw, { authorization: 'Bearer x.y.z' })).toBeUndefined();
    expect(await run(mw, { cookie: 'a=b' })).toBeUndefined();
  });
});
