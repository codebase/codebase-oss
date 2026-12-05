import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const {
  mockConvexQuery,
  mockConvexMutation,
  mockGetProject,
  mockCreateSubdomainRecord,
  mockDeleteRecord,
  mockAddCustomHostname,
  mockRemoveCustomHostname,
  mockVerifyDomainTarget,
  mockEntitlementRefusal,
} = vi.hoisted(() => ({
  mockConvexQuery: vi.fn(),
  mockConvexMutation: vi.fn(),
  mockGetProject: vi.fn(),
  mockCreateSubdomainRecord: vi.fn(),
  mockDeleteRecord: vi.fn(),
  mockAddCustomHostname: vi.fn(),
  mockRemoveCustomHostname: vi.fn(),
  mockVerifyDomainTarget: vi.fn(),
  mockEntitlementRefusal: vi.fn(),
}));

vi.mock('../services/publishGate.js', () => ({
  publishEntitlementRefusal: (...args: any[]) => mockEntitlementRefusal(...args),
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (req: any, _res: any, next: any) => {
    req.auth = { sub: 'user-1' };
    next();
  },
}));

vi.mock('../services/projectService.js', () => ({
  projectService: {
    getProject: (...args: any[]) => mockGetProject(...args),
  },
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../services/cloudflareService.js', () => ({
  addCustomHostname: (...args: any[]) => mockAddCustomHostname(...args),
  createSubdomainRecord: (...args: any[]) => mockCreateSubdomainRecord(...args),
  deleteRecord: (...args: any[]) => mockDeleteRecord(...args),
  removeCustomHostname: (...args: any[]) => mockRemoveCustomHostname(...args),
  verifyDomainTarget: (...args: any[]) => mockVerifyDomainTarget(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: {},
  internal: {
    projectDomains: {
      listByUser: 'internal.projectDomains.listByUser',
      listByProject: 'internal.projectDomains.listByProject',
      claimSlug: 'internal.projectDomains.claimSlug',
      releaseSlug: 'internal.projectDomains.releaseSlug',
      registerCname: 'internal.projectDomains.registerCname',
      getByHostname: 'internal.projectDomains.getByHostname',
      remove: 'internal.projectDomains.remove',
      updateCnameStatus: 'internal.projectDomains.updateCnameStatus',
    },
  },
}));

import domainsRoutes from '../routes/domains.js';

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(domainsRoutes);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockConvexMutation.mockReset();
  mockGetProject.mockReset();
  mockCreateSubdomainRecord.mockReset();
  mockDeleteRecord.mockReset();
  mockAddCustomHostname.mockReset();
  mockRemoveCustomHostname.mockReset();
  mockVerifyDomainTarget.mockReset();
  mockEntitlementRefusal.mockReset();
  mockEntitlementRefusal.mockResolvedValue(null);

  mockGetProject.mockResolvedValue({
    id: 'proj-1',
    userId: 'user-1',
  });
});

async function request(
  method: string,
  path: string,
  options: { body?: unknown } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  return {
    status: response.status,
    json: await response.json().catch(async () => ({ text: await response.text() })),
  };
}

describe('custom domain registration', () => {
  const saved = { ...process.env };
  afterAll(() => {
    for (const key of ['PUBLISHED_SITES_DOMAIN', 'PREVIEW_DOMAIN']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it.each([
    'victim.codebase.guru',
    'codebase.design',
    'API.Codebase.Tools',
    'x.sites.example-published.net',
    'p-abc.preview-host.dev',
  ])('refuses platform hostname %s', async (hostname) => {
    process.env.PUBLISHED_SITES_DOMAIN = 'sites.example-published.net';
    process.env.PREVIEW_DOMAIN = 'preview-host.dev';
    const res = await request('POST', '/api/domains/cname', { body: { projectId: 'proj-1', hostname } });
    expect(res.status).toBe(400);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it.each(['localhost', 'not a host', 'a..b.com', '-bad.example.com', `${'a'.repeat(64)}.com`])('refuses malformed hostname %s', async (hostname) => {
    const res = await request('POST', '/api/domains/cname', { body: { projectId: 'proj-1', hostname } });
    expect(res.status).toBe(400);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('refuses an unentitled account before registering anything', async () => {
    mockEntitlementRefusal.mockResolvedValueOnce({ status: 402, body: { error: 'Publishing requires an active paid plan or purchased credits.', upgradeRequired: true } });
    const res = await request('POST', '/api/domains/cname', { body: { projectId: 'proj-1', hostname: 'shop.example.com' } });
    expect(res.status).toBe(402);
    expect(res.json).toMatchObject({ upgradeRequired: true });
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('registers a normal customer hostname', async () => {
    mockConvexMutation.mockResolvedValueOnce('id');
    const res = await request('POST', '/api/domains/cname', { body: { projectId: 'proj-1', hostname: 'Shop.Example.com.' } });
    expect(res.status).toBe(200);
    expect(mockConvexMutation.mock.calls[0][1]).toMatchObject({ hostname: 'shop.example.com' });
  });
});

describe('domains route ownership checks', () => {
  it('checks custom domains against the Codebase target through CNAME or address verification', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      hostname: 'example.com',
      userId: 'user-1',
      type: 'cname',
      cnameTarget: 'sites.codebase.app',
    });
    mockVerifyDomainTarget.mockResolvedValueOnce({
      verified: true,
      method: 'address',
      actual: '203.0.113.10',
    });
    mockAddCustomHostname.mockResolvedValueOnce({ id: 'cf-host-1' });
    mockConvexMutation.mockResolvedValueOnce(undefined);

    const res = await request('GET', '/api/domains/verify/example.com');

    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      verified: true,
      method: 'address',
      actual: '203.0.113.10',
      tlsStatus: 'pending',
      cloudflareCustomHostnameId: 'cf-host-1',
    });
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.projectDomains.getByHostname', {
      hostname: 'example.com',
    });
    expect(mockVerifyDomainTarget).toHaveBeenCalledWith('example.com', 'sites.codebase.app');
    expect(mockAddCustomHostname).toHaveBeenCalledWith('example.com', 'sites.codebase.app');
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.projectDomains.updateCnameStatus', {
      hostname: 'example.com',
      cnameStatus: 'verified',
      verifiedAt: expect.any(Number),
      tlsStatus: 'pending',
      cloudflareCustomHostnameId: 'cf-host-1',
    });
  });

  it('does not provision TLS for unverified or foreign custom domains', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      hostname: 'example.com',
      userId: 'other-user',
      type: 'cname',
      cnameTarget: 'sites.codebase.app',
    });

    const foreign = await request('GET', '/api/domains/verify/example.com');

    expect(foreign.status).toBe(404);
    expect(foreign.json).toEqual({ error: 'Domain not found' });
    expect(mockVerifyDomainTarget).not.toHaveBeenCalled();
    expect(mockAddCustomHostname).not.toHaveBeenCalled();
    expect(mockConvexMutation).not.toHaveBeenCalled();

    mockConvexQuery.mockReset();
    mockConvexQuery.mockResolvedValueOnce({
      hostname: 'example.com',
      userId: 'user-1',
      type: 'cname',
      cnameTarget: 'sites.codebase.app',
    });
    mockVerifyDomainTarget.mockResolvedValueOnce({
      verified: false,
      method: 'cname',
      actual: null,
    });

    const pending = await request('GET', '/api/domains/verify/example.com');

    expect(pending.status).toBe(200);
    expect(pending.json).toEqual({
      verified: false,
      method: 'cname',
      actual: null,
    });
    expect(mockAddCustomHostname).not.toHaveBeenCalled();
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('lists only the signed-in user domains through the session-backed route', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        hostname: 'demo.codebase.app',
        userId: 'user-1',
      },
    ]);

    const res = await request('GET', '/api/domains');

    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      domains: [
        {
          hostname: 'demo.codebase.app',
          userId: 'user-1',
        },
      ],
    });
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.projectDomains.listByUser', {
      userId: 'user-1',
    });
    expect(mockGetProject).not.toHaveBeenCalled();
  });

  it('rejects project-domain listing for foreign projects before querying Convex', async () => {
    mockGetProject.mockResolvedValueOnce({
      id: 'proj-2',
      userId: 'other-user',
    });

    const res = await request('GET', '/api/domains/proj-2');

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Project not found' });
    expect(mockConvexQuery).not.toHaveBeenCalled();
  });

  it('rejects slug claims for foreign projects before DNS or Convex side effects', async () => {
    mockGetProject.mockResolvedValueOnce({
      id: 'proj-2',
      userId: 'other-user',
    });

    const res = await request('POST', '/api/domains/slug', {
      body: {
        projectId: 'proj-2',
        slug: 'demo-site',
      },
    });

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Project not found' });
    expect(mockCreateSubdomainRecord).not.toHaveBeenCalled();
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('rejects foreign-domain deletion before Cloudflare deletion is attempted', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      hostname: 'demo.codebase.app',
      userId: 'other-user',
      cloudflareDnsRecordId: 'cf_demo',
    });

    const res = await request('DELETE', '/api/domains/demo.codebase.app');

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Domain not found' });
    expect(mockDeleteRecord).not.toHaveBeenCalled();
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('still deletes an owned domain after the ownership check passes', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      hostname: 'demo.codebase.app',
      userId: 'user-1',
      cloudflareDnsRecordId: 'cf_demo',
      cloudflareCustomHostnameId: 'cf_host',
    });
    mockConvexMutation.mockResolvedValueOnce(undefined);

    const res = await request('DELETE', '/api/domains/demo.codebase.app');

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ deleted: true });
    expect(mockDeleteRecord).toHaveBeenCalledWith('cf_demo');
    expect(mockRemoveCustomHostname).toHaveBeenCalledWith('cf_host');
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.projectDomains.remove', {
      hostname: 'demo.codebase.app',
      userId: 'user-1',
    });
  });

  it('deletes only the DNS record the domain row stored, never one found by name', async () => {
    mockConvexQuery.mockResolvedValueOnce({ hostname: 'demo.codebase.app', userId: 'user-1' });
    mockConvexMutation.mockResolvedValueOnce(undefined);

    const res = await request('DELETE', '/api/domains/demo.codebase.app');

    expect(res.status).toBe(200);
    expect(mockDeleteRecord).not.toHaveBeenCalled();
    expect(mockRemoveCustomHostname).not.toHaveBeenCalled();
  });
});

describe('vanity slug claims', () => {
  it.each(['www', 'api', 'sites', 'preview', 'deadbeef'])('refuses the reserved slug %s with no side effects', async (slug) => {
    const res = await request('POST', '/api/domains/slug', { body: { projectId: 'proj-1', slug } });
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/reserved/i);
    expect(mockConvexMutation).not.toHaveBeenCalled();
    expect(mockCreateSubdomainRecord).not.toHaveBeenCalled();
  });

  it('refuses an unentitled account before claiming or touching DNS', async () => {
    mockEntitlementRefusal.mockResolvedValueOnce({ status: 402, body: { error: 'Publishing requires an active paid plan or purchased credits.', upgradeRequired: true } });
    const res = await request('POST', '/api/domains/slug', { body: { projectId: 'proj-1', slug: 'my-app' } });
    expect(res.status).toBe(402);
    expect(mockEntitlementRefusal).toHaveBeenCalledWith('user-1');
    expect(mockConvexMutation).not.toHaveBeenCalled();
    expect(mockCreateSubdomainRecord).not.toHaveBeenCalled();
  });

  it('claims in Convex first and creates DNS only after the claim holds', async () => {
    const order: string[] = [];
    mockConvexMutation.mockImplementation(async (fn: string, args: any) => {
      order.push(`${fn}${args.cloudflareDnsRecordId ? ':record' : ''}`);
      return { domainId: 'd1', created: true };
    });
    mockCreateSubdomainRecord.mockImplementation(async () => {
      order.push('dns');
      return { id: 'rec-1', hostname: 'my-app.codebase.guru' };
    });

    const res = await request('POST', '/api/domains/slug', { body: { projectId: 'proj-1', slug: 'My-App' } });

    expect(res.status).toBe(200);
    expect(order).toEqual([
      'internal.projectDomains.claimSlug',
      'dns',
      'internal.projectDomains.claimSlug:record',
    ]);
    expect(mockCreateSubdomainRecord).toHaveBeenCalledWith('my-app');
  });

  it('never creates DNS when the slug belongs to another project', async () => {
    mockConvexMutation.mockRejectedValueOnce(new Error('Slug "my-app" is already taken'));
    const res = await request('POST', '/api/domains/slug', { body: { projectId: 'proj-1', slug: 'my-app' } });
    expect(res.status).toBe(409);
    expect(mockCreateSubdomainRecord).not.toHaveBeenCalled();
  });

  it('releases a fresh claim when the DNS name is already in use', async () => {
    mockConvexMutation.mockResolvedValueOnce({ domainId: 'd1', created: true }).mockResolvedValueOnce(undefined);
    mockCreateSubdomainRecord.mockRejectedValueOnce(Object.assign(new Error('DNS name demo is already in use'), { code: 'DNS_RECORD_TAKEN' }));

    const res = await request('POST', '/api/domains/slug', { body: { projectId: 'proj-1', slug: 'my-app' } });

    expect(res.status).toBe(409);
    expect(mockConvexMutation).toHaveBeenLastCalledWith('internal.projectDomains.releaseSlug', { projectId: 'proj-1', slug: 'my-app' });
  });

  it('releases a fresh claim when DNS creation fails for any other reason', async () => {
    mockConvexMutation.mockResolvedValueOnce({ domainId: 'd1', created: true }).mockResolvedValueOnce(undefined);
    mockCreateSubdomainRecord.mockRejectedValueOnce(new Error('Cloudflare: upstream timeout'));

    const res = await request('POST', '/api/domains/slug', { body: { projectId: 'proj-1', slug: 'my-app' } });

    expect(res.status).toBe(502);
    expect(mockConvexMutation).toHaveBeenLastCalledWith('internal.projectDomains.releaseSlug', { projectId: 'proj-1', slug: 'my-app' });
  });

  it('keeps an earlier claim of the same project and skips DNS it already holds', async () => {
    mockConvexMutation.mockResolvedValueOnce({ domainId: 'd1', created: false, cloudflareDnsRecordId: 'rec-1' });
    const res = await request('POST', '/api/domains/slug', { body: { projectId: 'proj-1', slug: 'my-app' } });
    expect(res.status).toBe(200);
    expect(mockCreateSubdomainRecord).not.toHaveBeenCalled();
    expect(mockConvexMutation).toHaveBeenCalledTimes(1);
  });
});
