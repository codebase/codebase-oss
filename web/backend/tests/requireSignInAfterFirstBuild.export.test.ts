/**
 * The dev-only anonymous export bypass.
 *
 * Scaffold work needs to download the generated ZIP and read what the model
 * actually produced, but on dev every tester is anonymous and gets a 401 after
 * their first build. The bypass exists for exactly that — which makes it a
 * paywall hole if it is even slightly wider than intended, so the important
 * assertions here are the negative ones: production ignores it, and it never
 * opens any action other than download.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isPostFirstBuild: vi.fn(async () => true), // anonymous user is past their free build
  isProd: false,
  flagValue: false,
}));

vi.mock('../services/freeTurnService.js', () => ({
  isPostFirstBuild: mocks.isPostFirstBuild,
}));
vi.mock('../lib/env.js', () => ({
  get isProd() { return mocks.isProd; },
  flag: (name: string) => (name === 'ALLOW_ANONYMOUS_EXPORT' ? mocks.flagValue : false),
}));

import { requireSignInAfterFirstBuild } from '../middleware/requireSignInAfterFirstBuild.js';
import { ANON_COOKIE_NAME, createAnonCookieValue } from '../lib/anonymousCookie.js';

function run(action: string) {
  const req: any = {
    headers: { cookie: `${ANON_COOKIE_NAME}=${createAnonCookieValue('cookieAAAAAAAAAAAAAAAA')}` },
    body: {},
    query: {},
    params: {},
    ip: '1.2.3.4',
  };
  const res: any = {
    statusCode: 0,
    payload: null,
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.payload = body; return this; },
  };
  const next = vi.fn();
  return requireSignInAfterFirstBuild({ action })(req, res, next).then(() => ({ res, next }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isProd = false;
  mocks.flagValue = false;
  mocks.isPostFirstBuild.mockResolvedValue(true);
  delete process.env.FEATURE_FIRST_BUILD_FREE;
});

describe('anonymous export bypass', () => {
  it('still 401s an anonymous download when the flag is off', async () => {
    const { res, next } = await run('download');
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it('lets an anonymous download through on dev when the flag is on', async () => {
    mocks.flagValue = true;
    const { next } = await run('download');
    expect(next).toHaveBeenCalled();
  });

  it('IGNORES the flag in production', async () => {
    mocks.flagValue = true;
    mocks.isProd = true;
    const { res, next } = await run('download');
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it('never widens beyond download, even on dev with the flag on', async () => {
    mocks.flagValue = true;
    for (const action of ['deploy', 'publish', 'continue']) {
      const { res, next } = await run(action);
      expect(next, action).not.toHaveBeenCalled();
      expect(res.statusCode, action).toBe(401);
    }
  });

  it('lets an anonymous browser through before its free build is spent', async () => {
    mocks.isPostFirstBuild.mockResolvedValue(false);
    const { next } = await run('download');
    expect(next).toHaveBeenCalled();
  });
});
