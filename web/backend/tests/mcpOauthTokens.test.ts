/**
 * Connector access tokens: audience-bound to the hosted MCP resource and tied
 * to a revocable grant (an apiKeys row). /api/v1 accepts them with the grant's
 * scopes and budget; every other bearer check refuses them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
const generated = {
  internal: {
    apiKeys: { getByHash: 'apiKeys.getByHash', getByPrefix: 'apiKeys.getByPrefix', touch: 'apiKeys.touch' },
  },
};
vi.mock('../../convex/_generated/api.js', () => generated);
vi.mock('/convex/_generated/api.js', () => generated);

// @ts-expect-error — plain JS module
import { requireApiKey } from '../middleware/apiKeyAuth.js';
// @ts-expect-error — plain JS module
import { createJWT, verifyJWT, requireAuth } from '../routes/oauth.js';
// @ts-expect-error — plain JS module
import { mcpResource } from '../lib/mcpOauth.js';

const GRANT = {
  userId: 'owner',
  prefix: 'cb_mcp_grant0001',
  keyHash: 'grant-hash',
  name: 'Claude',
  scopes: ['projects:read', 'builds:read', 'builds:write'],
  environment: 'live',
  oauthClientId: 'mcp_client',
  budgetCredits: 20_000,
  creditsSpent: 1_000,
  revokedAt: null,
};

function connectorToken(overrides: Record<string, unknown> = {}) {
  return createJWT({
    sub: 'owner',
    client_id: 'mcp_client',
    scopes: ['projects:read', 'builds:read', 'builds:write'],
    aud: mcpResource(),
    gid: GRANT.prefix,
    ...overrides,
  }, 3600);
}

async function run(middleware: any, headers: Record<string, string>, path = '/api/v1/builds') {
  let status = 0;
  let body: any = null;
  let nextCalled = false;
  const req: any = { headers, originalUrl: path };
  const res: any = {
    status(code: number) { status = code; return res; },
    json(data: any) { body = data; return res; },
  };
  await middleware(req, res, () => { nextCalled = true; });
  return { req, status, body, nextCalled };
}

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockConvexMutation.mockReset().mockResolvedValue(undefined);
  mockConvexQuery.mockImplementation(async (fn: string, args: any) => (
    fn === 'apiKeys.getByPrefix' && args.prefix === GRANT.prefix ? { ...GRANT } : null
  ));
});

describe('connector tokens outside /api/v1', () => {
  it('verifyJWT refuses a token issued for another audience', () => {
    expect(verifyJWT(connectorToken())).toBeNull();
    expect(verifyJWT(createJWT({ sub: 'owner', scopes: ['projects'] }, 60))).toMatchObject({ sub: 'owner' });
  });

  it('requireAuth (session-or-bearer routes, API key minting) refuses it', async () => {
    const out = await run(requireAuth, { authorization: `Bearer ${connectorToken()}` });
    expect(out.nextCalled).toBe(false);
    expect(out.status).toBe(401);
  });
});

describe('requireApiKey with a connector token', () => {
  it('authenticates as the grant: its owner, scopes and spending limit', async () => {
    const out = await run(requireApiKey({ scopes: ['builds:write'] }), { authorization: `Bearer ${connectorToken()}` });
    expect(out.nextCalled).toBe(true);
    expect(out.req.userId).toBe('owner');
    expect(out.req.apiKey).toMatchObject({
      prefix: GRANT.prefix, budgetCredits: 20_000, creditsSpent: 1_000, authType: 'oauth', clientId: 'mcp_client',
    });
    expect(mockConvexQuery).toHaveBeenCalledWith('apiKeys.getByPrefix', { prefix: GRANT.prefix });
  });

  it('works when the token arrives in X-API-Key (the MCP loopback form)', async () => {
    const out = await run(requireApiKey({ scopes: ['builds:read'] }), { 'x-api-key': connectorToken() });
    expect(out.nextCalled).toBe(true);
    expect(out.req.apiKey.prefix).toBe(GRANT.prefix);
  });

  it('refuses scopes the grant does not hold even if the token claims them', async () => {
    const token = connectorToken({ scopes: ['builds:write', 'deploys:write'] });
    const out = await run(requireApiKey({ scopes: ['deploys:write'] }), { authorization: `Bearer ${token}` });
    expect(out.nextCalled).toBe(false);
    expect(out.status).toBe(403);
  });

  it('stops working the moment the owner revokes the grant', async () => {
    mockConvexQuery.mockResolvedValue({ ...GRANT, revokedAt: Date.now() });
    const out = await run(requireApiKey({ scopes: ['builds:read'] }), { authorization: `Bearer ${connectorToken()}` });
    expect(out.nextCalled).toBe(false);
    expect(out.status).toBe(401);
  });

  it('refuses a token whose audience is not the MCP resource', async () => {
    const token = connectorToken({ aud: 'https://evil.example/api/mcp' });
    const out = await run(requireApiKey(), { authorization: `Bearer ${token}` });
    expect(out.status).toBe(401);
    expect(mockConvexQuery).not.toHaveBeenCalled();
  });

  it('refuses an audience-bound token that names no grant', async () => {
    const out = await run(requireApiKey(), { authorization: `Bearer ${connectorToken({ gid: undefined })}` });
    expect(out.status).toBe(401);
  });

  it('refuses a grant that belongs to someone else or another client', async () => {
    const stranger = await run(requireApiKey(), { authorization: `Bearer ${connectorToken({ sub: 'stranger' })}` });
    expect(stranger.status).toBe(401);
    const otherClient = await run(requireApiKey(), { authorization: `Bearer ${connectorToken({ client_id: 'mcp_other' })}` });
    expect(otherClient.status).toBe(401);
  });

  it('refuses a grant row that is an ordinary API key', async () => {
    mockConvexQuery.mockResolvedValue({ ...GRANT, oauthClientId: undefined });
    const out = await run(requireApiKey(), { authorization: `Bearer ${connectorToken()}` });
    expect(out.status).toBe(401);
  });

  it('is refused outside the routes the MCP tools call (no unbudgeted inference)', async () => {
    const chat = await run(requireApiKey({ scopes: ['builds:write'] }), { authorization: `Bearer ${connectorToken()}` }, '/api/v1/inference/chat');
    expect(chat.nextCalled).toBe(false);
    expect(chat.status).toBe(403);
    const keys = await run(requireApiKey(), { 'x-api-key': connectorToken() }, '/api/v1/api-keys');
    expect(keys.status).toBe(403);
    const status = await run(requireApiKey({ scopes: ['builds:read'] }), { 'x-api-key': connectorToken() }, '/api/v1/builds/s1/status?x=1');
    expect(status.nextCalled).toBe(true);
  });

  it('keeps accepting first-party CLI tokens without an audience', async () => {
    const token = createJWT({ sub: 'owner', client_id: 'codebase-cli', scopes: ['builds:read'] }, 60);
    const out = await run(requireApiKey({ scopes: ['builds:read'] }), { authorization: `Bearer ${token}` });
    expect(out.nextCalled).toBe(true);
    expect(out.req.apiKey.prefix).toBeUndefined();
  });
});
