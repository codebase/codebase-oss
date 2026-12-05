/**
 * Hosted MCP endpoint: agents connect with a URL and their API key, and every
 * tool goes through the same /api/v1 route an HTTP caller would hit — same
 * key check, scopes, per-key budget, Idempotency-Key and owner-only preview.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createFakeRedis } from './helpers/fakeRedis.js';

const {
  mockCreateSession,
  mockGetSession,
  mockRunBuildTurn,
  mockCheckBuildAllowed,
  mockEnsurePreviewRunning,
  redisRef,
  seenForwardedFor,
} = vi.hoisted(() => ({
  mockCreateSession: vi.fn(),
  mockGetSession: vi.fn(),
  mockRunBuildTurn: vi.fn(),
  mockCheckBuildAllowed: vi.fn(),
  mockEnsurePreviewRunning: vi.fn(),
  redisRef: { current: null as any },
  seenForwardedFor: [] as string[],
}));

const KEYS: Record<string, Record<string, unknown>> = {
  'writer-key': {
    userId: 'owner', prefix: 'cb_live_writer', scopes: ['builds:read', 'builds:write'],
    budgetCredits: null, creditsSpent: 0,
  },
  'reader-key': {
    userId: 'owner', prefix: 'cb_live_reader', scopes: ['builds:read'],
  },
  'stranger-key': {
    userId: 'stranger', prefix: 'cb_live_stranger', scopes: ['builds:read', 'builds:write'],
  },
  'spent-key': {
    userId: 'owner', prefix: 'cb_live_spent', scopes: ['builds:read', 'builds:write'],
    budgetCredits: 500, creditsSpent: 500,
  },
};

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    if (String(req.originalUrl || req.url).startsWith('/api/v1/')) {
      seenForwardedFor.push(String(req.headers['x-forwarded-for'] || ''));
    }
    const record = KEYS[String(req.headers['x-api-key'] || '')];
    if (!record) return res.status(401).json({ error: 'Invalid or revoked API key' });
    const granted = new Set(record.scopes as string[]);
    for (const scope of opts.scopes || []) {
      if (!granted.has('admin:*') && !granted.has(scope)) {
        return res.status(403).json({ error: `Missing required scope: ${scope}` });
      }
    }
    req.userId = record.userId;
    req.apiKey = { ...record };
    return next();
  },
}));

vi.mock('../lib/redis.js', () => ({ getRedisClient: () => redisRef.current }));
vi.mock('../middleware/rateLimit.js', () => ({
  deriveBuildCreationIdentity: () => ({ key: 'u:owner', tier: 'free' }),
  normalizeRateLimitTier: (tier: string) => tier,
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../agent/sessionManager.js', () => ({
  createSession: (...args: any[]) => mockCreateSession(...args),
  getSession: (...args: any[]) => mockGetSession(...args),
  restoreSession: vi.fn(async () => null),
  switchModel: vi.fn(),
  sessions: new Map(),
}));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: vi.fn() } }));
vi.mock('../services/scaffoldResolver.js', () => ({
  resolveScaffoldFromQA: vi.fn(async () => ({ scaffoldId: 'scaffold-static' })),
}));
vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: (...args: any[]) => mockRunBuildTurn(...args),
  stopBuild: vi.fn(() => false),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../lib/convexClient.js', () => ({ convexMutation: vi.fn(async () => undefined), convexQuery: vi.fn() }));
vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...args: any[]) => mockCheckBuildAllowed(...args),
}));
vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: (...args: any[]) => mockEnsurePreviewRunning(...args),
  stopServer: vi.fn(async () => undefined),
}));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'gpt-test' }));

import buildsRoutes from '../routes/v1/builds.js';
import mcpRoutes from '../routes/mcp.js';
// @ts-expect-error JS module without types
import { verifyPreviewToken } from '../lib/previewAccess.js';

// The same tool set the local @codebase/mcp-server package exposes.
const EXPECTED_TOOLS = [
  'codebase_health', 'codebase_whoami', 'codebase_list_models', 'codebase_get_credits', 'codebase_get_usage',
  'codebase_list_projects', 'codebase_get_project', 'codebase_create_project', 'codebase_list_files', 'codebase_get_file',
  'codebase_start_build', 'codebase_get_build_status', 'codebase_get_build_preview', 'codebase_stop_build',
  'codebase_deploy', 'codebase_get_deploy_status', 'codebase_list_deploys', 'codebase_rollback_deploy', 'codebase_unpublish_site',
  'codebase_list_gallery', 'codebase_publish', 'codebase_unpublish',
];

const ENV = {
  PREVIEW_DOMAIN: 'codebase.tools',
  NEXT_PUBLIC_APP_URL: 'https://codebase.design',
  PREVIEW_TOKEN_SECRET: 'hosted-mcp-secret',
};
const savedEnv: Record<string, string | undefined> = {};

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(mcpRoutes);
app.use(buildsRoutes);

let server: Server;
let endpoint: string;

beforeAll(async () => {
  for (const [key, value] of Object.entries(ENV)) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  }
  savedEnv.API_BASE_URL = process.env.API_BASE_URL;
  delete process.env.API_BASE_URL;
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mcp`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

let session: any;
let created = 0;

beforeEach(() => {
  redisRef.current = createFakeRedis();
  seenForwardedFor.length = 0;
  created = 0;
  session = {
    sessionId: 'sess-1',
    userId: 'owner',
    projectId: 'proj1',
    projectDir: '/tmp/proj1',
    model: 'gpt-test',
    state: 'idle',
    buildStartPending: false,
    buildCompleted: true,
    lastBuildOutcome: { status: 'completed', filesCreated: ['index.html'] },
  };
  mockGetSession.mockReset();
  mockGetSession.mockImplementation((id: string) => (id === 'sess-1' ? session : undefined));
  mockCreateSession.mockReset();
  mockCreateSession.mockImplementation(async ({ sessionId }: { sessionId: string }) => {
    created += 1;
    return { entry: { sessionId, projectId: `proj-new-${created}`, userId: 'owner', model: 'gpt-test' } };
  });
  mockRunBuildTurn.mockReset();
  mockRunBuildTurn.mockResolvedValue(undefined);
  mockCheckBuildAllowed.mockReset();
  mockCheckBuildAllowed.mockResolvedValue({ allowed: true });
  mockEnsurePreviewRunning.mockReset();
  mockEnsurePreviewRunning.mockResolvedValue({ ok: true });
});

async function connect(headers: Record<string, string>, url = endpoint) {
  const client = new Client({ name: 'hosted-mcp-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } });
  await client.connect(transport);
  return client;
}

function payloadOf(result: any) {
  return JSON.parse(result.content[0].text);
}

async function callTool(key: string, name: string, args: Record<string, unknown>) {
  const client = await connect({ authorization: `Bearer ${key}` });
  try {
    return await client.callTool({ name, arguments: args }) as any;
  } finally {
    await client.close();
  }
}

describe('hosted MCP authentication', () => {
  it('answers 401 with a Bearer challenge when no key is sent', async () => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/^Bearer /);
  });

  it('answers 401 with an invalid_token challenge for an unknown key', async () => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: 'Bearer not-a-key',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  // The edge strips /api from codebase.design/api/mcp, so Express sees /mcp.
  it('serves the edge-stripped /mcp path as well as /api/mcp', async () => {
    const stripped = endpoint.replace(/\/api\/mcp$/, '/mcp');
    const unauthenticated = await fetch(stripped, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('www-authenticate')).toMatch(/^Bearer /);

    const client = await connect({ authorization: 'Bearer reader-key' }, stripped);
    const { tools } = await client.listTools();
    // Tool calls still reach the v1 routes, which the edge never strips.
    const status = await client.callTool({ name: 'codebase_get_build_status', arguments: { sessionId: 'sess-1' } }) as any;
    await client.close();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...EXPECTED_TOOLS].sort());
    expect(status.isError).toBeFalsy();
    expect(payloadOf(status).workspaceUrl).toBe('https://codebase.design/workspace/proj1');
  });

  it('accepts the key in X-API-Key as well as a Bearer token', async () => {
    const client = await connect({ 'x-api-key': 'reader-key' });
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.length).toBeGreaterThan(0);
  });
});

describe('hosted MCP tools', () => {
  it('rejects oversized tool argument collections before dispatch', async () => {
    const args = { items: Array.from({ length: 10_001 }, () => 0) };
    const result = await callTool('reader-key', 'codebase_list_projects', args);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/element|limit|exceed/i);
    expect(seenForwardedFor).toEqual([]);
  });

  it('lists the same tool set as the local MCP server', async () => {
    const client = await connect({ authorization: 'Bearer reader-key' });
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...EXPECTED_TOOLS].sort());
    const start = tools.find((tool) => tool.name === 'codebase_start_build') as any;
    expect(start.inputSchema.properties).toHaveProperty('idempotencyKey');
  });

  it('refuses a build from a key without builds:write, as the REST route does', async () => {
    const result = await callTool('reader-key', 'codebase_start_build', { prompt: 'Build a todo app' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('403');
    expect(result.content[0].text).toContain('builds:write');
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it('starts one build for a repeated Idempotency-Key and forwards the caller address', async () => {
    const first = await callTool('writer-key', 'codebase_start_build', {
      prompt: 'Build a todo app', idempotencyKey: 'agent-req-1',
    });
    const second = await callTool('writer-key', 'codebase_start_build', {
      prompt: 'Build a todo app', idempotencyKey: 'agent-req-1',
    });

    expect(first.isError).toBeFalsy();
    expect(payloadOf(second)).toEqual(payloadOf(first));
    expect(payloadOf(first)).toMatchObject({ status: 'building', workspaceUrl: expect.stringContaining('/workspace/') });
    expect(mockCreateSession).toHaveBeenCalledTimes(1);
    expect(mockRunBuildTurn).toHaveBeenCalledTimes(1);
    expect(mockCheckBuildAllowed).toHaveBeenCalledTimes(1);
    expect(seenForwardedFor.length).toBeGreaterThan(0);
    expect(seenForwardedFor.every((value) => value === '127.0.0.1')).toBe(true);
  });

  it('refuses a build once the key budget is spent', async () => {
    const result = await callTool('spent-key', 'codebase_start_build', { prompt: 'Ship it' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('402');
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it('returns a working preview link to the owner with the handoff note', async () => {
    const result = await callTool('reader-key', 'codebase_get_build_preview', { sessionId: 'sess-1' });
    expect(result.isError).toBeFalsy();
    const payload = payloadOf(result);
    const url = new URL(payload.previewUrl);
    expect(url.origin).toBe('https://p-proj1.codebase.tools');
    expect(verifyPreviewToken('proj1', url.searchParams.get('pt'))).toBe(true);
    expect(payload.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
    expect(payload.sourceUrl).toBe('https://codebase.design/api/v1/projects/proj1/export');
    expect(result.content[1].text).toContain('Preview: https://p-proj1.codebase.tools');
  });

  it('never hands another user a preview link', async () => {
    const result = await callTool('stranger-key', 'codebase_get_build_preview', { sessionId: 'sess-1' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain('pt=');
    expect(mockEnsurePreviewRunning).not.toHaveBeenCalled();
  });

  it('refuses paths that would leave /api/v1 on the loopback call', async () => {
    const result = await callTool('reader-key', 'codebase_get_file', {
      projectId: '..', path: '../../../health/deployment-drain',
    });
    expect(result.isError).toBe(true);
    expect(seenForwardedFor).toHaveLength(0);
  });
});

describe('hosted MCP transport', () => {
  it('does not offer a server-sent event stream in stateless mode', async () => {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { authorization: 'Bearer reader-key', accept: 'text/event-stream' },
    });
    expect(res.status).toBe(405);
  });
});
