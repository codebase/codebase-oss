/**
 * OAuth for MCP connectors: dynamic client registration, the consent
 * endpoints behind /oauth/authorize, and the code/refresh exchange that
 * issues audience-bound tokens under a revocable, budgeted grant.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';

const store = vi.hoisted(() => ({
  clients: new Map<string, any>(),
  codes: new Map<string, any>(),
  tokens: new Map<string, any>(),
  keys: new Map<string, any>(),
  users: new Set<string>(['owner']),
  now: () => Date.now(),
}));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: () => void) => next(),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@auth/core/jwt', () => ({
  decode: vi.fn(async ({ token }: { token: string }) => (token === 'owner-session' ? { email: 'owner' } : null)),
}));

const fns = {
  'users.getByExternalIdInternal': ({ externalId }: any) => (store.users.has(externalId) ? { externalId } : null),
  'oauth.getClient': ({ clientId }: any) => store.clients.get(clientId) ?? null,
  'oauth.createClient': (args: any) => { store.clients.set(args.clientId, { ...args, createdAt: store.now() }); },
  'oauth.createCode': (args: any) => {
    store.codes.set(args.code, { ...args, expiresAt: store.now() + 60_000, used: false });
  },
  'oauth.consumeCode': ({ code, clientId }: any) => {
    const row = store.codes.get(code);
    if (!row || row.clientId !== clientId || row.used || row.expiresAt < store.now()) return null;
    row.used = true;
    return { ...row, resource: row.resource ?? null, budgetCredits: row.budgetCredits ?? null };
  },
  'oauth.createToken': (args: any) => { store.tokens.set(args.refreshToken, { ...args, revoked: false }); },
  // Mirrors convex oauth.consumeRefreshToken, reuse detection included.
  'oauth.consumeRefreshToken': ({ refreshToken, clientId }: any) => {
    const row = store.tokens.get(refreshToken);
    if (!row || row.clientId !== clientId) return null;
    if (row.rotatedAt && row.grantPrefix) {
      const grant = store.keys.get(row.grantPrefix);
      if (grant && !grant.revokedAt) grant.revokedAt = store.now();
      for (const other of store.tokens.values()) {
        if (other.grantPrefix === row.grantPrefix) other.revoked = true;
      }
      return { reused: true };
    }
    if (row.revoked) return null;
    row.revoked = true;
    row.rotatedAt = store.now();
    return { ...row, grantPrefix: row.grantPrefix ?? null, resource: row.resource ?? null };
  },
  'oauth.createDeviceCode': vi.fn(),
  'apiKeys.create': (args: any) => {
    if (store.keys.has(args.prefix)) throw new Error('Key prefix collision — retry');
    store.keys.set(args.prefix, { ...args, revokedAt: null, creditsSpent: 0 });
  },
  // Mirrors convex apiKeys.upsertConnectorGrant: one active grant per user + client.
  'apiKeys.upsertConnectorGrant': (args: any) => {
    const active = [...store.keys.values()].find((row) => (
      row.userId === args.userId && row.oauthClientId === args.oauthClientId && !row.revokedAt));
    if (active) {
      Object.assign(active, { name: args.name, scopes: args.scopes, budgetCredits: args.budgetCredits });
      return { prefix: active.prefix, reused: true };
    }
    if (store.keys.has(args.prefix)) throw new Error('Key prefix collision — retry');
    store.keys.set(args.prefix, { ...args, environment: 'live', revokedAt: null, creditsSpent: 0 });
    return { prefix: args.prefix, reused: false };
  },
  'apiKeys.getByPrefix': ({ prefix }: any) => store.keys.get(prefix) ?? null,
  'apiKeys.touch': () => undefined,
} as Record<string, (args: any) => any>;

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: async (fn: string, args: any) => fns[fn](args),
  convexMutation: async (fn: string, args: any) => fns[fn](args),
}));
const generated = {
  api: {},
  internal: {
    users: { getByExternalIdInternal: 'users.getByExternalIdInternal' },
    oauth: Object.fromEntries(['getClient', 'createClient', 'createCode', 'consumeCode', 'createToken',
      'consumeRefreshToken', 'createDeviceCode'].map((name) => [name, `oauth.${name}`])),
    apiKeys: {
      create: 'apiKeys.create', upsertConnectorGrant: 'apiKeys.upsertConnectorGrant',
      getByPrefix: 'apiKeys.getByPrefix', touch: 'apiKeys.touch',
    },
  },
};
vi.mock('../../convex/_generated/api.js', () => generated);
vi.mock('/convex/_generated/api.js', () => generated);

// @ts-expect-error — plain JS module
import mcpOauthRoutes from '../routes/mcpOauth.js';
// @ts-expect-error — plain JS module
import oauthRoutes, { verifySignedJWT } from '../routes/oauth.js';
// @ts-expect-error — plain JS module
import { requireApiKey } from '../middleware/apiKeyAuth.js';

const ORIGIN = 'https://codebase.design';
const RESOURCE = `${ORIGIN}/api/mcp`;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'v'.repeat(64);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const SESSION = { cookie: 'next-auth.session-token=owner-session' };

const app = express();
app.use(express.json());
app.use(mcpOauthRoutes);
app.use(oauthRoutes);
app.get('/api/v1/builds/probe', requireApiKey({ scopes: ['builds:write'] }), (req: any, res) => {
  res.json({ userId: req.userId, prefix: req.apiKey.prefix, budgetCredits: req.apiKey.budgetCredits });
});

let server: Server;
let base: string;
const saved: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const [k, v] of Object.entries({ NEXT_PUBLIC_APP_URL: ORIGIN, NEXTAUTH_SECRET: 'test-secret' })) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

beforeEach(() => {
  store.clients.clear();
  store.codes.clear();
  store.tokens.clear();
  store.keys.clear();
  store.now = () => Date.now();
  store.clients.set('codebase-cli', {
    clientId: 'codebase-cli', name: 'Codebase CLI', redirectUris: ['http://localhost'], scopes: ['projects', 'builds:write'],
  });
});

async function call(method: string, path: string, { body, headers = {}, form = false }: any = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}),
      ...headers,
    },
    body: body ? (form ? new URLSearchParams(body).toString() : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}

async function register(meta: Record<string, unknown> = {}) {
  return call('POST', '/api/oauth/register', {
    body: { client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', ...meta },
  });
}

function authorizeQuery(clientId: string, overrides: Record<string, string | undefined> = {}) {
  const params: Record<string, string | undefined> = {
    response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: CHALLENGE,
    code_challenge_method: 'S256', state: 'st-123', resource: RESOURCE, scope: 'builds:read builds:write',
    ...overrides,
  };
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][]);
  return `?${qs.toString()}`;
}

async function approve(clientId: string, opts: { budget?: number | null; overrides?: Record<string, string | undefined> } = {}) {
  const info = await call('GET', `/api/oauth/connect${authorizeQuery(clientId, opts.overrides)}`, { headers: SESSION });
  expect(info.status).toBe(200);
  const decision = await call('POST', '/api/oauth/connect', {
    headers: SESSION,
    body: { consent_token: info.body.consent_token, approve: true, budget_credits: opts.budget ?? null },
  });
  expect(decision.status).toBe(200);
  const url = new URL(decision.body.redirect_to);
  return { url, code: url.searchParams.get('code')! };
}

function exchange(clientId: string, code: string, overrides: Record<string, string> = {}) {
  return call('POST', '/api/oauth/token', {
    form: true,
    body: {
      grant_type: 'authorization_code', client_id: clientId, code, code_verifier: VERIFIER,
      redirect_uri: REDIRECT, resource: RESOURCE, ...overrides,
    },
  });
}

describe('dynamic client registration', () => {
  it('registers a public client limited to the agent scopes', async () => {
    const res = await register();
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.body).toMatchObject({
      client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      scope: 'projects:read builds:read builds:write',
    });
    expect(res.body.client_id).toMatch(/^mcp_[A-Za-z0-9_-]{16,}$/);
    expect(res.body.client_secret).toBeUndefined();
    expect(store.clients.get(res.body.client_id)).toMatchObject({
      dynamic: true, scopes: ['projects:read', 'builds:read', 'builds:write'],
    });
  });

  it('is reachable at the edge-stripped path too', async () => {
    const res = await call('POST', '/oauth/register', { body: { redirect_uris: ['http://127.0.0.1:33418/cb'] } });
    expect(res.status).toBe(201);
    expect(res.body.client_name).toBe('MCP client');
  });

  it.each([
    [{ redirect_uris: [] }, 'redirect_uris'],
    [{ redirect_uris: 'https://claude.ai/cb' }, 'redirect_uris'],
    [{ redirect_uris: ['http://claude.ai/cb'] }, 'https'],
    [{ redirect_uris: ['javascript:alert(1)'] }, 'https'],
    [{ redirect_uris: ['cursor://callback'] }, 'https'],
    [{ redirect_uris: ['https://claude.ai/cb#frag'] }, 'fragment'],
    [{ redirect_uris: ['https://user:pw@claude.ai/cb'] }, 'credentials'],
    [{ redirect_uris: ['not a url'] }, 'redirect_uris'],
    [{ token_endpoint_auth_method: 'client_secret_basic' }, 'token_endpoint_auth_method'],
    [{ grant_types: ['client_credentials'] }, 'grant_types'],
    [{ response_types: ['token'] }, 'response_types'],
    [{ scope: 'builds:write deploys:write' }, 'deploys:write'],
    [{ scope: 'admin:*' }, 'admin:*'],
    [{ client_name: 42 }, 'client_name'],
  ])('rejects invalid metadata %j', async (meta, mention) => {
    const res = await register(meta);
    expect(res.status).toBe(400);
    expect(['invalid_redirect_uri', 'invalid_client_metadata']).toContain(res.body.error);
    expect(res.body.error_description).toContain(mention);
    expect(store.clients.size).toBe(1);
  });

  it('accepts loopback http redirects for native clients', async () => {
    const res = await register({ redirect_uris: ['http://localhost:6274/oauth/callback', 'http://[::1]:5000/cb'] });
    expect(res.status).toBe(201);
  });

  it('strips control characters from the self-declared name', async () => {
    const res = await register({ client_name: 'Evil‮\n Corp' });
    expect(res.body.client_name).toBe('Evil Corp');
  });
});

describe('consent endpoints', () => {
  it('require a signed-in session', async () => {
    const { body } = await register();
    const res = await call('GET', `/api/oauth/connect${authorizeQuery(body.client_id)}`);
    expect(res.status).toBe(401);
  });

  it('describe the request: client name, redirect host, plain-language permissions', async () => {
    const { body } = await register();
    const res = await call('GET', `/api/oauth/connect${authorizeQuery(body.client_id)}`, { headers: SESSION });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      client_name: 'Claude', redirect_host: 'claude.ai', scopes: ['builds:read', 'builds:write'], resource: RESOURCE,
    });
    expect(res.body.permissions.join(' ')).toMatch(/start and change builds on your account, spending your credits/i);
    expect(typeof res.body.consent_token).toBe('string');
  });

  it('default to all agent scopes when none are requested', async () => {
    const { body } = await register();
    const res = await call('GET', `/api/oauth/connect${authorizeQuery(body.client_id, { scope: undefined })}`, { headers: SESSION });
    expect(res.body.scopes).toEqual(['projects:read', 'builds:read', 'builds:write']);
  });

  it.each([
    [{ client_id: 'mcp_unknown' }, 'invalid_client'],
    [{ redirect_uri: 'https://claude.ai/api/mcp/auth_callback/extra' }, 'invalid_redirect_uri'],
    [{ redirect_uri: 'https://evil.example/cb' }, 'invalid_redirect_uri'],
    [{ response_type: 'token' }, 'unsupported_response_type'],
    [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ code_challenge_method: undefined }, 'invalid_request'],
    [{ code_challenge: undefined }, 'invalid_request'],
    [{ code_challenge: 'short' }, 'invalid_request'],
    [{ resource: 'https://evil.example/api/mcp' }, 'invalid_target'],
    [{ scope: 'builds:write deploys:write' }, 'invalid_scope'],
  ])('refuse %j without redirecting anywhere', async (overrides, error) => {
    const { body } = await register();
    const res = await call('GET', `/api/oauth/connect${authorizeQuery(body.client_id, overrides)}`, { headers: SESSION });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(error);
    expect(res.body.redirect_to).toBeUndefined();
  });

  it('refuse first-party clients (they keep their own login flow)', async () => {
    const res = await call('GET', `/api/oauth/connect${authorizeQuery('codebase-cli', { redirect_uri: 'http://localhost' })}`, { headers: SESSION });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_client');
  });

  it('approve: redirect back with a code, the original state and the issuer', async () => {
    const { body } = await register();
    const { url, code } = await approve(body.client_id, { budget: 20_000 });
    expect(`${url.origin}${url.pathname}`).toBe(REDIRECT);
    expect(url.searchParams.get('state')).toBe('st-123');
    expect(url.searchParams.get('iss')).toBe(ORIGIN);
    expect(store.codes.get(code)).toMatchObject({
      clientId: body.client_id, userId: 'owner', codeChallenge: CHALLENGE, redirectUri: REDIRECT,
      resource: RESOURCE, budgetCredits: 20_000, scopes: ['builds:read', 'builds:write'],
    });
  });

  it('deny: redirect back with access_denied and no code', async () => {
    const { body } = await register();
    const info = await call('GET', `/api/oauth/connect${authorizeQuery(body.client_id)}`, { headers: SESSION });
    const res = await call('POST', '/api/oauth/connect', {
      headers: SESSION, body: { consent_token: info.body.consent_token, approve: false },
    });
    const url = new URL(res.body.redirect_to);
    expect(url.searchParams.get('error')).toBe('access_denied');
    expect(url.searchParams.get('state')).toBe('st-123');
    expect(url.searchParams.get('code')).toBeNull();
    expect(store.codes.size).toBe(0);
  });

  it('CSRF: refuse a decision without a consent token minted for this session', async () => {
    const { body } = await register();
    const info = await call('GET', `/api/oauth/connect${authorizeQuery(body.client_id)}`, { headers: SESSION });
    const missing = await call('POST', '/api/oauth/connect', { headers: SESSION, body: { approve: true } });
    expect(missing.status).toBe(400);
    const [payload, sig] = String(info.body.consent_token).split('.');
    const forged = Buffer.from(JSON.stringify({
      ...JSON.parse(Buffer.from(payload, 'base64url').toString()), r: 'https://evil.example/cb',
    })).toString('base64url');
    const tampered = await call('POST', '/api/oauth/connect', {
      headers: SESSION, body: { consent_token: `${forged}.${sig}`, approve: true },
    });
    expect(tampered.status).toBe(400);
    store.users.add('someone-else');
    const otherUser = await call('POST', '/api/oauth/connect', {
      headers: { cookie: 'next-auth.session-token=nobody' }, body: { consent_token: info.body.consent_token, approve: true },
    });
    expect(otherUser.status).toBe(401);
    expect(store.codes.size).toBe(0);
  });

  it('refuse an expired consent token', async () => {
    const { body } = await register();
    const info = await call('GET', `/api/oauth/connect${authorizeQuery(body.client_id)}`, { headers: SESSION });
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] });
    try {
      const res = await call('POST', '/api/oauth/connect', {
        headers: SESSION, body: { consent_token: info.body.consent_token, approve: true },
      });
      expect(res.status).toBe(400);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reject an invalid spending limit', async () => {
    const { body } = await register();
    const info = await call('GET', `/api/oauth/connect${authorizeQuery(body.client_id)}`, { headers: SESSION });
    const res = await call('POST', '/api/oauth/connect', {
      headers: SESSION, body: { consent_token: info.body.consent_token, approve: true, budget_credits: -5 },
    });
    expect(res.status).toBe(400);
  });
});

describe('token endpoint for connectors', () => {
  it('exchanges a code for an audience-bound token under a new budgeted grant', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id, { budget: 20_000 });
    const res = await exchange(body.client_id, code);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'builds:read builds:write' });
    const claims = verifySignedJWT(res.body.access_token);
    expect(claims).toMatchObject({ sub: 'owner', client_id: body.client_id, aud: RESOURCE });
    const grant = store.keys.get(claims.gid);
    expect(grant).toMatchObject({
      userId: 'owner', name: 'Claude', oauthClientId: body.client_id, budgetCredits: 20_000,
      scopes: ['builds:read', 'builds:write'],
    });
    expect(claims.gid.startsWith('cb_mcp_')).toBe(true);

    const probe = await call('GET', '/api/v1/builds/probe', { headers: { authorization: `Bearer ${res.body.access_token}` } });
    expect(probe.body).toEqual({ userId: 'owner', prefix: claims.gid, budgetCredits: 20_000 });
  });

  it('accepts JSON bodies as well as form posts', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id);
    const res = await call('POST', '/oauth/token', {
      body: { grant_type: 'authorization_code', client_id: body.client_id, code, code_verifier: VERIFIER, redirect_uri: REDIRECT },
    });
    expect(res.status).toBe(200);
  });

  it('PKCE: refuses a wrong verifier, and the code is then spent', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id);
    const wrong = await exchange(body.client_id, code, { code_verifier: 'w'.repeat(64) });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toBe('invalid_grant');
    const retry = await exchange(body.client_id, code);
    expect(retry.body.error).toBe('invalid_grant');
    expect(store.keys.size).toBe(0);
  });

  it('PKCE: refuses a missing or malformed verifier', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id);
    const missing = await exchange(body.client_id, code, { code_verifier: '' });
    expect(missing.body.error).toBe('invalid_request');
    const short = await exchange(body.client_id, code, { code_verifier: 'abc' });
    expect(short.body.error).toBe('invalid_request');
  });

  it('codes are single use', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id);
    expect((await exchange(body.client_id, code)).status).toBe(200);
    const again = await exchange(body.client_id, code);
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('invalid_grant');
  });

  it('codes expire', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id);
    const realNow = Date.now();
    store.now = () => realNow + 61_000;
    const res = await exchange(body.client_id, code);
    expect(res.body.error).toBe('invalid_grant');
  });

  it('codes are bound to the client, redirect_uri and resource', async () => {
    const first = await register();
    const second = await register();
    const a = await approve(first.body.client_id);
    expect((await exchange(second.body.client_id, a.code)).body.error).toBe('invalid_grant');
    expect((await exchange(first.body.client_id, a.code, { redirect_uri: 'https://claude.ai/other' })).body.error).toBe('invalid_grant');
    const b = await approve(first.body.client_id);
    expect((await exchange(first.body.client_id, b.code, { resource: 'https://evil.example/api/mcp' })).body.error).toBe('invalid_target');
  });

  it('refresh rotates the token and keeps the grant', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id);
    const first = await exchange(body.client_id, code);
    const refreshed = await call('POST', '/api/oauth/token', {
      form: true, body: { grant_type: 'refresh_token', client_id: body.client_id, refresh_token: first.body.refresh_token },
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.refresh_token).not.toBe(first.body.refresh_token);
    expect(verifySignedJWT(refreshed.body.access_token).gid).toBe(verifySignedJWT(first.body.access_token).gid);
    const reused = await call('POST', '/api/oauth/token', {
      form: true, body: { grant_type: 'refresh_token', client_id: body.client_id, refresh_token: first.body.refresh_token },
    });
    expect(reused.body.error).toBe('invalid_grant');
  });

  it('reconnecting the same client reuses its grant with the new limit and the spend so far', async () => {
    const { body } = await register();
    const first = await exchange(body.client_id, (await approve(body.client_id, { budget: 20_000 })).code);
    const gid = verifySignedJWT(first.body.access_token).gid;
    store.keys.get(gid).creditsSpent = 1_500;

    const again = await exchange(body.client_id, (await approve(body.client_id, { budget: 5_000 })).code);

    expect(again.status).toBe(200);
    expect(verifySignedJWT(again.body.access_token).gid).toBe(gid);
    const active = [...store.keys.values()].filter((row) => !row.revokedAt);
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ prefix: gid, budgetCredits: 5_000, creditsSpent: 1_500 });

    const other = await register();
    await exchange(other.body.client_id, (await approve(other.body.client_id)).code);
    expect([...store.keys.values()].filter((row) => !row.revokedAt)).toHaveLength(2);
  });

  it('reusing a rotated refresh token revokes the whole grant', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id);
    const refresh = (refreshToken: string) => call('POST', '/api/oauth/token', {
      form: true, body: { grant_type: 'refresh_token', client_id: body.client_id, refresh_token: refreshToken },
    });
    const first = await exchange(body.client_id, code);
    const second = await refresh(first.body.refresh_token);
    expect(second.status).toBe(200);
    const probe = (token: string) => call('GET', '/api/v1/builds/probe', { headers: { authorization: `Bearer ${token}` } });
    expect((await probe(second.body.access_token)).status).toBe(200);

    const replay = await refresh(first.body.refresh_token);
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe('invalid_grant');
    expect(replay.body.error_description).toMatch(/already used/);

    // The rotated-to token and every access token under the grant stop working.
    expect((await refresh(second.body.refresh_token)).body.error).toBe('invalid_grant');
    expect((await probe(second.body.access_token)).status).toBe(401);
    expect((await probe(first.body.access_token)).status).toBe(401);
  });

  it('revoking the grant stops the access token and the refresh token at once', async () => {
    const { body } = await register();
    const { code } = await approve(body.client_id);
    const tokens = await exchange(body.client_id, code);
    const gid = verifySignedJWT(tokens.body.access_token).gid;
    store.keys.get(gid).revokedAt = Date.now();

    const probe = await call('GET', '/api/v1/builds/probe', { headers: { authorization: `Bearer ${tokens.body.access_token}` } });
    expect(probe.status).toBe(401);
    const refreshed = await call('POST', '/api/oauth/token', {
      form: true, body: { grant_type: 'refresh_token', client_id: body.client_id, refresh_token: tokens.body.refresh_token },
    });
    expect(refreshed.body.error).toBe('invalid_grant');
  });

  it('refuses other grant types for connectors', async () => {
    const { body } = await register();
    const res = await call('POST', '/api/oauth/token', {
      form: true, body: { grant_type: 'client_credentials', client_id: body.client_id },
    });
    expect(res.body.error).toBe('unsupported_grant_type');
  });
});

describe('first-party endpoints refuse connector clients', () => {
  it('POST /oauth/authorize (the auto-approving CLI login) will not mint a code', async () => {
    const { body } = await register();
    const res = await call('POST', '/oauth/authorize', {
      headers: SESSION,
      body: {
        client_id: body.client_id, redirect_uri: REDIRECT, code_challenge: CHALLENGE, code_challenge_method: 'S256',
        scope: 'builds:write', state: 's', user_id: 'owner',
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_client');
    expect(store.codes.size).toBe(0);
  });

  it('POST /oauth/device/code will not start a device flow', async () => {
    const { body } = await register();
    const res = await call('POST', '/oauth/device/code', { body: { client_id: body.client_id } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_client');
  });
});
