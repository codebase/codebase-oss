import { beforeEach, describe, expect, it, vi } from 'vitest';

const isPostFirstBuildMock = vi.hoisted(() => vi.fn());

vi.mock('../services/freeTurnService.js', () => ({
  isPostFirstBuild: (...args: unknown[]) => isPostFirstBuildMock(...args),
}));

// @ts-expect-error JS module without types
import { requireSignInAfterFirstBuild } from '../middleware/requireSignInAfterFirstBuild.js';
// @ts-expect-error JS module without types
import { anonymousBuildIdentifier } from '../lib/anonymousBuildIdentity.js';
// @ts-expect-error JS module without types
import { ANON_COOKIE_NAME, createAnonCookieValue } from '../lib/anonymousCookie.js';

const COOKIE_ID = 'cookieAAAAAAAAAAAAAAAA';
const anonCookieHeader = { cookie: `${ANON_COOKIE_NAME}=${createAnonCookieValue(COOKIE_ID)}` };

function runMiddleware(req: any) {
  const next = vi.fn();
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  return Promise.resolve(requireSignInAfterFirstBuild({ action: 'publish' })(req, res, next))
    .then(() => ({ res, next }));
}

beforeEach(() => {
  vi.unstubAllEnvs();
  isPostFirstBuildMock.mockReset();
});

describe('requireSignInAfterFirstBuild', () => {
  it('blocks anonymous post-first-build gated actions with auth_required', async () => {
    isPostFirstBuildMock.mockResolvedValue(true);

    const { res, next } = await runMiddleware({
      headers: anonCookieHeader,
      body: { userId: 'anon_123' },
      ip: '127.0.0.1',
    });

    expect(isPostFirstBuildMock).toHaveBeenCalledWith(anonymousBuildIdentifier(COOKIE_ID));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({
      success: false,
      errorType: 'auth_required',
    });
  });

  it('keys on the signed cookie, so a rotated anon id cannot look like a new visitor', async () => {
    isPostFirstBuildMock.mockResolvedValue(true);
    for (const userId of ['anon_1', 'anon_2', 'anon_3']) {
      const { res } = await runMiddleware({ headers: anonCookieHeader, body: { userId }, ip: '127.0.0.1' });
      expect(res.statusCode).toBe(401);
    }
    expect(new Set(isPostFirstBuildMock.mock.calls.map((c) => c[0]))).toEqual(new Set([anonymousBuildIdentifier(COOKIE_ID)]));
  });

  it('asks an anonymous caller with no valid cookie to sign in', async () => {
    for (const headers of [{}, { cookie: `${ANON_COOKIE_NAME}=forged.value.here` }]) {
      const { res, next } = await runMiddleware({ headers, body: { userId: 'anon_123' }, ip: '127.0.0.1' });
      expect(res.statusCode).toBe(401);
      expect(next).not.toHaveBeenCalled();
    }
    expect(isPostFirstBuildMock).not.toHaveBeenCalled();
  });

  it('allows signed-in callers without consulting first-build state', async () => {
    const { res, next } = await runMiddleware({
      body: { userId: 'user_123' },
      ip: '127.0.0.1',
    });

    expect(isPostFirstBuildMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(next).toHaveBeenCalled();
  });

  it('uses the verified auth principal for routes without a userId field', async () => {
    isPostFirstBuildMock.mockResolvedValue(true);

    const { res, next } = await runMiddleware({
      auth: { sub: 'owner@example.com', scopes: ['projects'] },
      body: {},
      query: {},
      params: { projectId: 'project-123' },
      ip: '127.0.0.1',
    });

    expect(isPostFirstBuildMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(next).toHaveBeenCalled();
  });

  it('does not let an anonymous request field override an authenticated principal', async () => {
    isPostFirstBuildMock.mockResolvedValue(true);

    const { next } = await runMiddleware({
      auth: { sub: 'owner@example.com', scopes: ['projects'] },
      body: { userId: 'anon_spoofed' },
      ip: '127.0.0.1',
    });

    expect(isPostFirstBuildMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it('can be bypassed during rollout', async () => {
    vi.stubEnv('FEATURE_FIRST_BUILD_FREE', 'false');

    const { next } = await runMiddleware({
      body: { userId: 'anon_123' },
      ip: '127.0.0.1',
    });

    expect(isPostFirstBuildMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });
});
