/**
 * Hosted MCP endpoint and OAuth connectors: the 401 challenge points at the
 * Protected Resource Metadata (RFC 9728), connector tokens reach the /api/v1
 * routes as their grant over loopback, and tokens minted for anything other
 * than this resource are refused.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const grants = vi.hoisted(() => new Map<string, any>());

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: async (fn: string, args: any) => (fn === 'apiKeys.getByPrefix' ? grants.get(args.prefix) ?? null : null),
  convexMutation: async () => undefined,
}));
const generated = {
  internal: { apiKeys: { getByHash: 'apiKeys.getByHash', getByPrefix: 'apiKeys.getByPrefix', touch: 'apiKeys.touch' } },
};
vi.mock('../../convex/_generated/api.js', () => generated);
vi.mock('/convex/_generated/api.js', () => generated);

// @ts-expect-error — plain JS module
import mcpRoutes from '../routes/mcp.js';
// @ts-expect-error — plain JS module
import { requireApiKey } from '../middleware/apiKeyAuth.js';
// @ts-expect-error — plain JS module
import { createJWT } from '../routes/oauth.js';

const ORIGIN = 'https://codebase.design';
const RESOURCE = `${ORIGIN}/api/mcp`;
const METADATA = `${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`;
const GRANT = {
  userId: 'owner', prefix: 'cb_mcp_grant0001', keyHash: 'h', oauthClientId: 'mcp_client',
  scopes: ['projects:read', 'builds:read', 'builds:write'], budgetCredits: 20_000, creditsSpent: 0, revokedAt: null,
};

const app = express();
app.use(express.json());
app.use(mcpRoutes);
app.get('/api/v1/whoami', requireApiKey(), (req: any, res) => {
  res.json({ userId: req.userId, grant: req.apiKey.prefix ?? null, scopes: req.apiKey.scopes });
});

let server: Server;
let endpoint: string;
const saved = process.env.NEXT_PUBLIC_APP_URL;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mcp`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  if (saved === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = saved;
});

beforeEach(() => {
  grants.clear();
  grants.set(GRANT.prefix, { ...GRANT });
});

function token(overrides: Record<string, unknown> = {}) {
  return createJWT({
    sub: 'owner', client_id: 'mcp_client', scopes: GRANT.scopes, aud: RESOURCE, gid: GRANT.prefix, ...overrides,
  }, 3600);
}

function rawPost(headers: Record<string, string> = {}) {
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
}

describe('hosted MCP authorization discovery', () => {
  it('points an unauthenticated client at the protected resource metadata', async () => {
    const res = await rawPost();
    expect(res.status).toBe(401);
    const challenge = res.headers.get('www-authenticate');
    expect(challenge).toContain('Bearer realm="codebase"');
    expect(challenge).toContain(`resource_metadata="${METADATA}"`);
  });

  it('keeps the pointer on an invalid_token challenge', async () => {
    const res = await rawPost({ authorization: `Bearer ${token({ gid: 'cb_mcp_missing00' })}` });
    expect(res.status).toBe(401);
    const challenge = res.headers.get('www-authenticate');
    expect(challenge).toContain('error="invalid_token"');
    expect(challenge).toContain(`resource_metadata="${METADATA}"`);
  });
});

describe('hosted MCP with a connector token', () => {
  it('runs tools as the grant over loopback', async () => {
    const client = new Client({ name: 'connector-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: { headers: { authorization: `Bearer ${token()}` } },
    }));
    try {
      const result = await client.callTool({ name: 'codebase_whoami', arguments: {} }) as any;
      expect(JSON.parse(result.content[0].text)).toMatchObject({ userId: 'owner', grant: GRANT.prefix });
    } finally {
      await client.close();
    }
  });

  it('refuses the token once the grant is revoked', async () => {
    grants.get(GRANT.prefix).revokedAt = Date.now();
    const res = await rawPost({ authorization: `Bearer ${token()}` });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('refuses tokens issued for another audience or none (first-party CLI tokens)', async () => {
    for (const bad of [
      token({ aud: 'https://other.example/api/mcp' }),
      createJWT({ sub: 'owner', client_id: 'codebase-cli', scopes: ['builds:write'] }, 3600),
    ]) {
      const res = await rawPost({ authorization: `Bearer ${bad}` });
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
    }
  });
});
