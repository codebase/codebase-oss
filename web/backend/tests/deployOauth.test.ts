/**
 * Deploy OAuth callbacks — unit tests (Q-8).
 *
 * Mocks Convex + logger and drives the Express router via an ephemeral
 * listen-on-:0 pattern matching oauthRoutes.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import http from 'node:http';
import { randomBytes, createHmac } from 'node:crypto';

// Set state-signing secret before importing the route so signState/
// verifyState close over the same value mkState() uses below.
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'unit-test-state-secret';

// ─── Mock setup ──────────────────────────────────────────────────────

const mockConvexMutation = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  internal: {
    deploy: {
      upsertConnection: 'deploy.upsertConnection',
    },
  },
}));

// Vitest's module runner resolves computed dynamic imports (array.join('/'))
// relative to an incorrect base when the source file URL uses the file://
// scheme. The join in deployOauth.js upsertConnection() resolves at runtime
// to the absolute path '/convex/_generated/api.js' (root-relative) rather
// than the correct web/convex/_generated/api.js. Register the mock at that
// path so convexMutation receives the function reference it expects.
vi.mock('/convex/_generated/api.js', () => ({
  internal: {
    deploy: {
      upsertConnection: 'deploy.upsertConnection',
    },
  },
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({
    info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(),
  }),
}));

// The callback now re-verifies that the session cookie's external id
// matches the signed state's userId. Stub the resolver so the tests
// drive that gate without needing a real NextAuth JWE token.
const mockSessionUser = vi.fn();
vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  getSessionExternalId: (...args: any[]) => mockSessionUser(...args),
}));

// ─── SUT ─────────────────────────────────────────────────────────────
import deployOauthRouter from '../routes/deployOauth.js';
import { decrypt } from '../lib/tokenCrypto.js';

const KEY = randomBytes(32).toString('base64');

function mkApp() {
  const app = express();
  app.use(deployOauthRouter);
  return app;
}

// Uses node:http directly so the test harness does not share the globally
// stubbed fetch that the route uses for provider calls.
function rawGet(app: express.Express, urlPath: string): Promise<{ status: number; location: string | null; body: string }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      const req = http.get({ host: '127.0.0.1', port: addr.port, path: urlPath }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          server.close();
          resolve({
            status: res.statusCode ?? 0,
            location: (res.headers.location as string) ?? null,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      });
      req.on('error', (err) => { server.close(); reject(err); });
    });
  });
}

beforeEach(() => {
  process.env.DEPLOY_ENCRYPTION_KEY = KEY;
  process.env.VERCEL_CLIENT_ID = 'test-vercel-id';
  process.env.VERCEL_CLIENT_SECRET = 'test-vercel-secret';
  process.env.NETLIFY_CLIENT_ID = 'test-netlify-id';
  process.env.NETLIFY_CLIENT_SECRET = 'test-netlify-secret';
  process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
  mockConvexMutation.mockReset();
  mockConvexMutation.mockResolvedValue('stub-id');
  // Default: session matches the state userId used by mkState('u1').
  mockSessionUser.mockReset();
  mockSessionUser.mockResolvedValue('u1');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function mkState(userId = 'u1') {
  const payload = Buffer.from(JSON.stringify({ userId, ts: Date.now() })).toString('base64url');
  const mac = createHmac('sha256', process.env.SESSION_SECRET as string).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

// ─── /start ──────────────────────────────────────────────────────────

describe('GET /api/oauth/:provider/start', () => {
  it('redirects to Vercel authorize URL with state + client_id', async () => {
    const { status, location } = await rawGet(mkApp(), '/api/oauth/vercel/start?userId=u1');
    expect(status).toBe(302);
    expect(location).toBeTruthy();
    const loc = new URL(location!);
    expect(loc.origin).toBe('https://vercel.com');
    expect(loc.pathname).toBe('/oauth/authorize');
    expect(loc.searchParams.get('client_id')).toBe('test-vercel-id');
    expect(loc.searchParams.get('response_type')).toBe('code');
    expect(loc.searchParams.get('state')).toBeTruthy();
  });

  it('redirects to Netlify authorize URL for netlify provider', async () => {
    const { status, location } = await rawGet(mkApp(), '/api/oauth/netlify/start?userId=u2');
    expect(status).toBe(302);
    const loc = new URL(location!);
    expect(loc.origin).toBe('https://app.netlify.com');
    expect(loc.pathname).toBe('/authorize');
  });

  it('rejects unknown provider', async () => {
    const { status } = await rawGet(mkApp(), '/api/oauth/bogus/start?userId=u1');
    expect(status).toBe(404);
  });

  it('requires a signed-in session to start', async () => {
    mockSessionUser.mockResolvedValue(null);
    const { status, location } = await rawGet(mkApp(), '/api/oauth/vercel/start?userId=u1');
    expect(status).toBe(401);
    expect(location).toBeNull();
  });

  it('binds state to the session user, never the userId query (login CSRF)', async () => {
    // Attacker signed in as themselves names the victim in the query.
    mockSessionUser.mockResolvedValue('attacker');
    const { status, location } = await rawGet(mkApp(), '/api/oauth/vercel/start?userId=victim');
    expect(status).toBe(302);
    const state = new URL(location!).searchParams.get('state')!;
    const payload = JSON.parse(Buffer.from(state.slice(0, state.lastIndexOf('.')), 'base64url').toString('utf8'));
    expect(payload.userId).toBe('attacker');
  });

  it('starts without a userId query, from the session alone', async () => {
    const { status } = await rawGet(mkApp(), '/api/oauth/vercel/start');
    expect(status).toBe(302);
  });

  it('503s when provider is not configured', async () => {
    delete process.env.VERCEL_CLIENT_ID;
    const { status } = await rawGet(mkApp(), '/api/oauth/vercel/start?userId=u1');
    expect(status).toBe(503);
  });
});

// ─── /callback ───────────────────────────────────────────────────────

describe('GET /api/oauth/:provider/callback', () => {
  it('exchanges code, encrypts token, upserts connection, redirects to workspace', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: 'tok_123', team_id: 'team_abc' }),
    }));

    const { status, location } = await rawGet(
      mkApp(),
      `/api/oauth/vercel/callback?code=c1&state=${mkState()}`,
    );

    expect(status).toBe(302);
    expect(location).toContain('deploy=vercel-connected');
    expect(mockConvexMutation).toHaveBeenCalledOnce();
    const [, args] = mockConvexMutation.mock.calls[0];
    expect(args.userId).toBe('u1');
    expect(args.provider).toBe('vercel');
    expect(args.accessToken.split(':').length).toBe(3);
    expect(args.teamId).toBe('team_abc');
  });

  it('returns the user to the project they started from (B1)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: 'tok_123', team_id: 'team_abc' }),
    }));
    const start = await rawGet(mkApp(), '/api/oauth/vercel/start?userId=u1&returnTo=%2Fworkspace%2Fabc-123');
    const state = new URL(start.location!).searchParams.get('state')!;
    const { location } = await rawGet(mkApp(), `/api/oauth/vercel/callback?code=c1&state=${state}`);
    expect(new URL(location!).pathname + new URL(location!).search).toBe('/workspace/abc-123?deploy=vercel-connected');
  });

  it('ignores a return path that is not a workspace on this origin', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: 'tok_123', team_id: 'team_abc' }),
    }));
    for (const bad of ['https://evil.example/x', '//evil.example', '/settings/billing', '/workspace/../admin']) {
      const start = await rawGet(mkApp(), `/api/oauth/vercel/start?userId=u1&returnTo=${encodeURIComponent(bad)}`);
      const state = new URL(start.location!).searchParams.get('state')!;
      const { location } = await rawGet(mkApp(), `/api/oauth/vercel/callback?code=c1&state=${state}`);
      expect(new URL(location!).pathname + new URL(location!).search).toBe('/workspace?deploy=vercel-connected');
    }
  });

  it('redirects with oauth-denied when the user denied consent', async () => {
    const { status, location } = await rawGet(
      mkApp(),
      `/api/oauth/vercel/callback?error=access_denied&state=${mkState()}`,
    );
    expect(status).toBe(302);
    expect(location).toContain('deploy=oauth-denied');
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('redirects with oauth-failed when the provider 500s', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 500, text: async () => 'boom',
    }));
    const { status, location } = await rawGet(
      mkApp(),
      `/api/oauth/vercel/callback?code=c1&state=${mkState()}`,
    );
    expect(status).toBe(302);
    expect(location).toContain('deploy=oauth-failed');
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('redirects with oauth-failed when provider returns no access_token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    const { status, location } = await rawGet(
      mkApp(),
      `/api/oauth/vercel/callback?code=c1&state=${mkState()}`,
    );
    expect(status).toBe(302);
    expect(location).toContain('deploy=oauth-failed');
  });

  it('rejects malformed state', async () => {
    const { status } = await rawGet(mkApp(), '/api/oauth/vercel/callback?code=c1&state=$$$');
    expect(status).toBe(400);
  });

  it('persists netlify with expiresAt when the provider returns expires_in', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: 'n_tok', expires_in: 3600 }),
    }));
    const { status, location } = await rawGet(
      mkApp(),
      `/api/oauth/netlify/callback?code=n_code&state=${mkState()}`,
    );
    expect(status).toBe(302);
    expect(location).toContain('deploy=netlify-connected');
    const [, args] = mockConvexMutation.mock.calls[0];
    expect(args.provider).toBe('netlify');
    expect(args.expiresAt).toBeGreaterThan(Date.now());
  });

  it('encrypted token round-trips through tokenCrypto', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: 'the-real-token' }),
    }));
    await rawGet(mkApp(), `/api/oauth/vercel/callback?code=c1&state=${mkState()}`);
    const [, args] = mockConvexMutation.mock.calls[0];
    expect(decrypt(args.accessToken)).toBe('the-real-token');
  });
});
