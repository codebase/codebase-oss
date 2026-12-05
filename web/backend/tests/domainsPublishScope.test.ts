/**
 * Pointing a hostname at a project puts it on the public web, so a bearer
 * token (CLI, MCP, agent) needs the publish scope to change domains. Reading
 * domains stays open to any authenticated owner, and the signed-in browser
 * session carries deploys:write, so the Settings domains panel is unaffected.
 */
import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  createSubdomainRecord: vi.fn(),
  deleteRecord: vi.fn(),
  addCustomHostname: vi.fn(),
  removeCustomHostname: vi.fn(),
  verifyDomainTarget: vi.fn(),
}));

vi.mock('../services/projectService.js', () => ({ projectService: { getProject: (...a: any[]) => mocks.getProject(...a) } }));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...a: any[]) => mocks.convexQuery(...a),
  convexMutation: (...a: any[]) => mocks.convexMutation(...a),
  convexAction: vi.fn(),
}));
vi.mock('../services/cloudflareService.js', () => ({
  addCustomHostname: (...a: any[]) => mocks.addCustomHostname(...a),
  createSubdomainRecord: (...a: any[]) => mocks.createSubdomainRecord(...a),
  deleteRecord: (...a: any[]) => mocks.deleteRecord(...a),
  removeCustomHostname: (...a: any[]) => mocks.removeCustomHostname(...a),
  verifyDomainTarget: (...a: any[]) => mocks.verifyDomainTarget(...a),
}));
vi.mock('../services/publishGate.js', () => ({ publishEntitlementRefusal: async () => null }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../../convex/_generated/api.js', () => ({
  api: {},
  internal: {
    projectDomains: {
      listByUser: 'listByUser',
      listByProject: 'listByProject',
      claimSlug: 'claimSlug',
      registerCname: 'registerCname',
      getByHostname: 'getByHostname',
      remove: 'remove',
      updateCnameStatus: 'updateCnameStatus',
    },
  },
}));

import domainsRoutes from '../routes/domains.js';
// @ts-expect-error JS module without types
import { SESSION_SCOPES } from '../routes/oauth.js';
import { invokeJson } from './helpers/expressHarness.js';

function bearer(scopes: string[], sub = 'u1') {
  const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = enc({ alg: 'HS256', typ: 'JWT' });
  const payload = enc({ sub, scopes, iat: 1, exp: Math.floor(Date.now() / 1000) + 3600 });
  const signature = createHmac(
    'sha256',
    process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || 'codebase-oauth-secret-change-me',
  ).update(`${header}.${payload}`).digest('base64url');
  return `Bearer ${header}.${payload}.${signature}`;
}

const BUILD_ONLY = ['inference', 'projects', 'credits', 'builds:read', 'builds:write'];

const app = express();
app.use(express.json());
app.use(domainsRoutes);

const MUTATIONS: Array<{ method: string; path: string; body?: unknown }> = [
  { method: 'POST', path: '/api/domains/slug', body: { projectId: 'p1', slug: 'demo-site' } },
  { method: 'POST', path: '/api/domains/cname', body: { projectId: 'p1', hostname: 'example.com' } },
  // Verification provisions the Cloudflare hostname and TLS, so it publishes too.
  { method: 'GET', path: '/api/domains/verify/example.com' },
  { method: 'DELETE', path: '/api/domains/example.com' },
];

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe('custom domain publish scope', () => {
  it.each(MUTATIONS)('refuses $method $path to a token without deploys:write', async ({ method, path, body }) => {
    const res = await invokeJson(app, method, path, { headers: { authorization: bearer(BUILD_ONLY) }, body });

    expect(res.status).toBe(403);
    expect((res.json as any).required).toEqual(['deploys:write']);
    expect(mocks.getProject).not.toHaveBeenCalled();
    expect(mocks.convexQuery).not.toHaveBeenCalled();
    expect(mocks.convexMutation).not.toHaveBeenCalled();
    expect(mocks.createSubdomainRecord).not.toHaveBeenCalled();
    expect(mocks.addCustomHostname).not.toHaveBeenCalled();
    expect(mocks.deleteRecord).not.toHaveBeenCalled();
  });

  it.each(MUTATIONS)('lets $method $path through to the ownership check with deploys:write', async ({ method, path, body }) => {
    mocks.getProject.mockResolvedValue(null);
    mocks.convexQuery.mockResolvedValue(null);

    const res = await invokeJson(app, method, path, {
      headers: { authorization: bearer(['projects', 'deploys:write']) },
      body,
    });

    expect(res.status).toBe(404);
  });

  it('keeps listing domains open to a build-only token', async () => {
    mocks.convexQuery.mockResolvedValue([]);
    mocks.getProject.mockResolvedValue({ id: 'p1', userId: 'u1' });

    const all = await invokeJson(app, 'GET', '/api/domains', { headers: { authorization: bearer(BUILD_ONLY) } });
    const project = await invokeJson(app, 'GET', '/api/domains/p1', { headers: { authorization: bearer(BUILD_ONLY) } });

    expect(all.status).toBe(200);
    expect(project.status).toBe(200);
  });

  it('keeps the signed-in browser session able to manage domains', () => {
    expect(SESSION_SCOPES).toContain('deploys:write');
  });
});
