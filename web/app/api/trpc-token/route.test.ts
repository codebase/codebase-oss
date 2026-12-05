import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';

const authMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', () => ({ auth: () => authMock() }));
vi.mock('../../../backend/lib/convexClient.js', () => ({ convexQuery: vi.fn(), convexMutation: vi.fn() }));
vi.mock('../../../backend/lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { GET } from './route';
// eslint-disable-next-line import/no-restricted-paths -- Test-only integration across the token issuer and its actual server-side verifier.
import { requireAuthOrSession, requireScope } from '../../../backend/routes/oauth.js';

describe('browser backend token permissions', () => {
  beforeEach(() => {
    authMock.mockReset().mockResolvedValue({ user: { id: 'browser-user' } });
    vi.stubEnv('SESSION_SECRET', 'browser-token-test-secret');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('issues only the normal signed-in session permissions with a valid one-hour signature', async () => {
    const response = await GET();
    const { token, expiresAt } = await response.json();
    const [header, body, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
    expect(claims).toMatchObject({ sub: 'browser-user', client_id: 'session', scopes: ['inference', 'projects', 'credits'] });
    expect(claims.scopes).not.toContain('admin:*');
    expect(claims.exp - claims.iat).toBe(3600);
    expect(expiresAt).toBe(claims.exp * 1000);
    expect(signature).toBe(createHmac('sha256', process.env.SESSION_SECRET!).update(`${header}.${body}`).digest('base64url'));
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('passes the real backend authentication and project/billing scope guards', async () => {
    const { token } = await (await GET()).json();
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const authenticated = vi.fn();
    await requireAuthOrSession(req, res, authenticated);
    expect(authenticated).toHaveBeenCalledOnce();
    const scoped = vi.fn();
    requireScope('projects', 'credits')(req, res, scoped);
    expect(scoped).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it.each([null, { user: {} }])('does not issue a token without an authenticated identity: %s', async (session) => {
    authMock.mockResolvedValue(session);
    const response = await GET();
    expect(await response.json()).toEqual({ token: null, expiresAt: 0 });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('still rejects an inference-only CLI token at the same project scope guard', async () => {
    const { token } = await (await GET()).json();
    const [header, originalBody] = token.split('.');
    const claims = JSON.parse(Buffer.from(originalBody, 'base64url').toString());
    const body = Buffer.from(JSON.stringify({ ...claims, client_id: 'cli', scopes: ['inference'] })).toString('base64url');
    const signature = createHmac('sha256', process.env.SESSION_SECRET!).update(`${header}.${body}`).digest('base64url');
    const req = { headers: { authorization: `Bearer ${header}.${body}.${signature}` } };
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const authenticated = vi.fn();
    await requireAuthOrSession(req, res, authenticated);
    expect(authenticated).toHaveBeenCalledOnce();
    const scoped = vi.fn();
    requireScope('projects')(req, res, scoped);
    expect(scoped).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'insufficient_scope' }));
  });
});
