/**
 * OAuth Routes — Unit Tests (Convex-only)
 *
 * Tests OAuth 2.0 input validation, PKCE security constraints, and JWT verification.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import { createHash, createHmac } from 'crypto';

// ─── Mock setup ──────────────────────────────────────────────────────

// Bypass rate limiting in unit tests — rateLimit has its own test suite.
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: () => void) => next(),
}));

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('@auth/core/jwt', () => ({
  decode: vi.fn(async () => null),
}));

// Every function in convex/oauth.ts is internal* (see convexSensitiveInternal),
// so the whole oauth surface is reachable only via the `internal` namespace.
vi.mock('../../convex/_generated/api.js', () => ({
  api: {
    users: {
      getByExternalId: 'users.getByExternalId',
    },
  },
  internal: {
    users: {
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
    },
    oauth: {
      getClient: 'oauth.getClient',
      createCode: 'oauth.createCode',
      consumeCode: 'oauth.consumeCode',
      consumeRefreshToken: 'oauth.consumeRefreshToken',
      getDeviceByUserCode: 'oauth.getDeviceByUserCode',
      createDeviceCode: 'oauth.createDeviceCode',
      decideDeviceCode: 'oauth.decideDeviceCode',
      pollDeviceCode: 'oauth.pollDeviceCode',
      createToken: 'oauth.createToken',
      getRefreshTokenMetadata: 'internal.oauth.getRefreshTokenMetadata',
      revokeToken: 'internal.oauth.revokeToken',
    },
  },
}));

// The route uses a computed dynamic import:
//   import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))
// Vitest cannot statically intercept computed strings; it resolves the module id
// relative to its own virtual root, yielding '/convex/_generated/api.js'.
// Register a second mock for that id so getApi() / getInternal() return the mock.
vi.mock('/convex/_generated/api.js', () => ({
  api: {
    users: {
      getByExternalId: 'users.getByExternalId',
    },
  },
  // convex/oauth.ts exports nothing publicly — the whole surface is internal*.
  internal: {
    users: {
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
    },
    oauth: {
      getClient: 'oauth.getClient',
      createCode: 'oauth.createCode',
      consumeCode: 'oauth.consumeCode',
      consumeRefreshToken: 'oauth.consumeRefreshToken',
      getDeviceByUserCode: 'oauth.getDeviceByUserCode',
      createDeviceCode: 'oauth.createDeviceCode',
      decideDeviceCode: 'oauth.decideDeviceCode',
      pollDeviceCode: 'oauth.pollDeviceCode',
      createToken: 'oauth.createToken',
      getRefreshTokenMetadata: 'internal.oauth.getRefreshTokenMetadata',
      revokeToken: 'internal.oauth.revokeToken',
    },
  },
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

// ─── Import SUT ──────────────────────────────────────────────────────

import oauthRouter, { verifyJWT } from '../routes/oauth.js';

// ─── Test App Setup ──────────────────────────────────────────────────

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(oauthRouter);
  return app;
}

async function postJson(app: express.Express, path: string, body: any, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address() as any;
      try {
        const res = await fetch(`http://localhost:${addr.port}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        resolve({ status: res.status, body: json });
      } finally {
        server.close();
      }
    });
  });
}

async function getJson(app: express.Express, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address() as any;
      try {
        const res = await fetch(`http://localhost:${addr.port}${path}`, { headers });
        const json = await res.json();
        resolve({ status: res.status, body: json });
      } finally {
        server.close();
      }
    });
  });
}

// ─── PKCE helpers ────────────────────────────────────────────────────

function generateCodeChallenge(verifier: string): string {
  const hash = createHash('sha256').update(verifier).digest();
  return Buffer.from(hash).toString('base64url');
}

function createBearerToken(payload: Record<string, unknown>): string {
  const secret = 'codebase-oauth-secret-change-me';
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({
    ...payload,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url');
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

// ─── Tests ───────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────────────────────────────
// POST /oauth/authorize — Input Validation
// ─────────────────────────────────────────────────────────────────────

describe('POST /oauth/authorize', () => {
  const codeVerifier = 'test-code-verifier-with-sufficient-length';
  const codeChallenge = generateCodeChallenge(codeVerifier);

  it('should reject missing required fields', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/oauth/authorize', {
      client_id: 'cli-client',
      // missing redirect_uri, code_challenge, etc.
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('should reject non-S256 code_challenge_method', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/oauth/authorize', {
      client_id: 'cli-client',
      redirect_uri: 'http://localhost:8080/callback',
      code_challenge: codeChallenge,
      code_challenge_method: 'plain', // Not supported
      scope: 'read',
      state: 'test',
      user_id: 'user-1',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
    expect(res.body.error_description).toContain('S256');
  });
});

// ─────────────────────────────────────────────────────────────────────
// POST /oauth/token — Input Validation
// ─────────────────────────────────────────────────────────────────────

describe('POST /oauth/token — validation', () => {
  it('should reject missing grant_type', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/oauth/token', {
      client_id: 'cli-client',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('should reject unknown client_id', async () => {
    mockConvexQuery.mockResolvedValueOnce(null); // No client found

    const app = createTestApp();
    const res = await postJson(app, '/oauth/token', {
      grant_type: 'authorization_code',
      client_id: 'unknown',
      code: 'some-code',
      code_verifier: 'test-verifier',
      redirect_uri: 'http://localhost:8080/callback',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_client');
  });
});

// ─────────────────────────────────────────────────────────────────────
// POST /oauth/revoke — Input Validation
// ─────────────────────────────────────────────────────────────────────

describe('POST /oauth/revoke', () => {
  it('should reject missing token or client_id', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/oauth/revoke', {});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('should require authenticated bearer or session context', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/oauth/revoke', {
      token: 'rt-123',
      client_id: 'cli-client',
    });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe('missing_auth');
  });

  it('should revoke only when the caller owns the refresh token for that client', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'user-1',
      clientId: 'cli-client',
      revoked: false,
      expiresAt: Date.now() + 60_000,
    });

    const app = createTestApp();
    const res = await postJson(
      app,
      '/oauth/revoke',
      { token: 'rt-123', client_id: 'cli-client' },
      { Authorization: `Bearer ${createBearerToken({ sub: 'user-1', client_id: 'cli-client', scopes: ['read'] })}` },
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.oauth.getRefreshTokenMetadata', { refreshToken: 'rt-123' });
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.oauth.revokeToken', { refreshToken: 'rt-123' });
  });

  it('should ignore revocation attempts for another user or client', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'user-2',
      clientId: 'cli-client',
      revoked: false,
      expiresAt: Date.now() + 60_000,
    });

    const app = createTestApp();
    const res = await postJson(
      app,
      '/oauth/revoke',
      { token: 'rt-123', client_id: 'cli-client' },
      { Authorization: `Bearer ${createBearerToken({ sub: 'user-1', client_id: 'cli-client', scopes: ['read'] })}` },
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────
// verifyJWT
// ─────────────────────────────────────────────────────────────────────

describe('verifyJWT', () => {
  it('should return null for malformed token', () => {
    expect(verifyJWT('not.a.valid.token')).toBeNull();
    expect(verifyJWT('corrupted')).toBeNull();
    expect(verifyJWT('')).toBeNull();
  });

  it('should return null for tampered token', () => {
    // Create a token-like string with wrong signature
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ sub: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    const fakeToken = `${header}.${body}.tampered-signature`;

    expect(verifyJWT(fakeToken)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────
// GET /oauth/userinfo
// ─────────────────────────────────────────────────────────────────────

describe('GET /oauth/userinfo', () => {
  it('should reject missing bearer token', async () => {
    const app = createTestApp();
    const res = await getJson(app, '/oauth/userinfo');

    expect(res.status).toBe(401);
    expect(res.body.error).toBe('missing_token');
  });
});

// ─────────────────────────────────────────────────────────────────────
// POST /oauth/device/code — Device Authorization Grant (RFC 8628)
// ─────────────────────────────────────────────────────────────────────

describe('POST /oauth/device/code', () => {
  it('should reject missing client_id', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/oauth/device/code', {});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('should reject unknown client_id', async () => {
    mockConvexQuery.mockResolvedValueOnce(null);
    const app = createTestApp();
    const res = await postJson(app, '/oauth/device/code', { client_id: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_client');
  });

  it('should reject scopes outside the client grant', async () => {
    mockConvexQuery.mockResolvedValueOnce({ name: 'CLI', scopes: ['builds:write'] });
    const app = createTestApp();
    const res = await postJson(app, '/oauth/device/code', { client_id: 'cli', scope: 'admin:*' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_scope');
  });

  it('should issue device_code + user_code + verification_uri on success', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
    mockConvexQuery.mockResolvedValueOnce({ name: 'CLI', scopes: ['builds:write', 'deploys:write'] });
    mockConvexMutation.mockResolvedValueOnce('device-row-id');
    const app = createTestApp();
    const res = await postJson(app, '/oauth/device/code', { client_id: 'cli' });

    expect(res.status).toBe(200);
    expect(res.body.device_code).toBeTruthy();
    expect(res.body.user_code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(res.body.verification_uri).toBe('https://app.test/activate');
    expect(res.body.verification_uri_complete).toContain('user_code=');
    expect(res.body.interval).toBeGreaterThan(0);
    expect(res.body.expires_in).toBeGreaterThan(0);
    // user_code must never echo the secret device_code.
    expect(res.body.verification_uri_complete).not.toContain(res.body.device_code);
  });
});

// ─────────────────────────────────────────────────────────────────────
// POST /oauth/token — device_code grant polling
// ─────────────────────────────────────────────────────────────────────

describe('POST /oauth/token — device_code grant', () => {
  const GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

  it('should reject missing device_code', async () => {
    mockConvexQuery.mockResolvedValueOnce({ name: 'CLI', scopes: ['builds:write'] });
    const app = createTestApp();
    const res = await postJson(app, '/oauth/token', { grant_type: GRANT, client_id: 'cli' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it.each([
    ['pending', 'authorization_pending'],
    ['slow_down', 'slow_down'],
    ['denied', 'access_denied'],
    ['expired', 'expired_token'],
    ['invalid', 'invalid_grant'],
  ])('should map poll status %s to OAuth error %s', async (pollStatus, oauthError) => {
    mockConvexQuery.mockResolvedValueOnce({ name: 'CLI', scopes: ['builds:write'] });
    mockConvexMutation.mockResolvedValueOnce({ status: pollStatus });
    const app = createTestApp();
    const res = await postJson(app, '/oauth/token', { grant_type: GRANT, client_id: 'cli', device_code: 'dc' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(oauthError);
  });

  it('should issue access + refresh tokens once approved', async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'unit-test-oauth-secret';
    mockConvexQuery.mockResolvedValueOnce({ name: 'CLI', scopes: ['builds:write'] });
    // pollDeviceCode → approved, then createToken → row id
    mockConvexMutation
      .mockResolvedValueOnce({ status: 'approved', userId: 'user-1', scopes: ['builds:write'] })
      .mockResolvedValueOnce('token-row-id');
    const app = createTestApp();
    const res = await postJson(app, '/oauth/token', { grant_type: GRANT, client_id: 'cli', device_code: 'dc' });

    expect(res.status).toBe(200);
    expect(res.body.token_type).toBe('Bearer');
    expect(res.body.access_token).toBeTruthy();
    expect(res.body.refresh_token).toBeTruthy();
    expect(res.body.scope).toBe('builds:write');
    // Access token must verify and carry the approving user.
    expect(verifyJWT(res.body.access_token)?.sub).toBe('user-1');
  });
});

// ─────────────────────────────────────────────────────────────────────
// GET /oauth/device — approval-page lookup
// ─────────────────────────────────────────────────────────────────────

describe('GET /oauth/device', () => {
  it('should reject a malformed user_code', async () => {
    const app = createTestApp();
    const res = await getJson(app, '/oauth/device?user_code=BAD');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('should 404 an unknown code', async () => {
    mockConvexQuery.mockResolvedValueOnce(null); // getDeviceByUserCode
    const app = createTestApp();
    const res = await getJson(app, '/oauth/device?user_code=ABCD-2345');
    expect(res.status).toBe(404);
  });

  it('should return client name + scopes for a known code', async () => {
    mockConvexQuery
      .mockResolvedValueOnce({ clientId: 'cli', scopes: ['builds:write'], status: 'pending', expired: false })
      .mockResolvedValueOnce({ name: 'Claude Code', scopes: ['builds:write'] }); // getClient
    const app = createTestApp();
    const res = await getJson(app, '/oauth/device?user_code=abcd2345'); // normalized
    expect(res.status).toBe(200);
    expect(res.body.client_name).toBe('Claude Code');
    expect(res.body.scopes).toEqual(['builds:write']);
    expect(res.body.user_code).toBe('ABCD-2345');
  });
});
