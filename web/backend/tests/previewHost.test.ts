import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const mockConvexQuery = vi.hoisted(() => vi.fn());
const mockGetProject = vi.hoisted(() => vi.fn());
const mockServe = vi.hoisted(() => vi.fn());
const mockNextAsset = vi.hoisted(() => vi.fn());
const mockAppApi = vi.hoisted(() => vi.fn());

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: vi.fn(),
}));
vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...args: any[]) => mockGetProject(...args) },
}));
vi.mock('../routes/projects.js', () => ({
  servePreviewForProject: (...args: any[]) => mockServe(...args),
  proxyPreviewNextAssetForProject: (...args: any[]) => mockNextAsset(...args),
}));
vi.mock('../routes/appApiProxy.js', () => ({
  default: (...args: any[]) => mockAppApi(...args),
}));

import previewHostRoutes from '../routes/previewHost.js';
import { previewSessionCookie } from '../lib/previewAccess.js';

type Res = { status: number; body: string; headers: http.IncomingHttpHeaders };

function request(
  app: express.Express,
  path: string,
  host: string,
  { method = 'GET', headers = {} as Record<string, string> } = {},
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as any;
      const req = http.request({ host: '127.0.0.1', port, path, method, headers: { Host: host, ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          server.close();
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString(), headers: res.headers });
        });
      });
      req.on('error', (error) => { server.close(); reject(error); });
      req.end();
    });
  });
}

function routerApp() {
  const app = express();
  app.use(previewHostRoutes);
  app.use((_req, res) => res.status(299).send('platform'));
  return app;
}

const HOST = 'p-a1b2c3d4.codebasepreview.app';
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ['PREVIEW_DOMAIN', 'PREVIEW_TOKEN_SECRET']) saved[key] = process.env[key];
  process.env.PREVIEW_DOMAIN = 'codebasepreview.app';
  process.env.PREVIEW_TOKEN_SECRET = 'test-preview-secret';
  mockConvexQuery.mockReset().mockResolvedValue({ visibility: 'private' });
  mockGetProject.mockReset().mockResolvedValue({ id: 'a1b2c3d4', userId: 'owner@example.com', path: '/tmp/x' });
  mockServe.mockReset().mockImplementation((_req, res, { filePath }) => res.status(200).send(`served:${filePath}`));
  mockNextAsset.mockReset().mockImplementation((_req, res) => res.status(200).send('next-asset'));
  mockAppApi.mockReset().mockImplementation((_req: any, res: any) => res.status(200).send('app-api'));
});

afterEach(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const { __resetPreviewVisibilityCacheForTests } = await import('../lib/previewAccess.js');
  __resetPreviewVisibilityCacheForTests();
});

async function mintToken(projectId = 'a1b2c3d4') {
  const { mintPreviewToken } = await import('../lib/previewAccess.js');
  return mintPreviewToken(projectId).token;
}

describe('preview host router', () => {
  it('leaves platform hosts alone', async () => {
    const res = await request(routerApp(), '/preview/a1b2c3d4/', 'codebase.design');
    expect(res.status).toBe(299);
    expect(mockGetProject).not.toHaveBeenCalled();
  });

  it('leaves every host alone when PREVIEW_DOMAIN is unset', async () => {
    delete process.env.PREVIEW_DOMAIN;
    const res = await request(routerApp(), '/', HOST);
    expect(res.status).toBe(299);
  });

  it('404s an unknown project and a label that aliases another id', async () => {
    mockGetProject.mockResolvedValueOnce(null);
    expect((await request(routerApp(), '/', HOST)).status).toBe(404);
    mockGetProject.mockResolvedValueOnce({ id: 'ffffffff', userId: 'owner@example.com' });
    expect((await request(routerApp(), '/', HOST)).status).toBe(404);
  });

  it('refuses a private preview without token or cookie', async () => {
    const res = await request(routerApp(), '/preview/a1b2c3d4/', HOST);
    expect(res.status).toBe(403);
    expect(res.body).toContain('private');
    expect(mockServe).not.toHaveBeenCalled();
  });

  it('exchanges a valid token for a host-only cookie and strips it from the URL', async () => {
    const token = await mintToken();
    const res = await request(routerApp(), `/preview/a1b2c3d4/?pt=${token}&t=2`, HOST);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/preview/a1b2c3d4/?t=2');
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] || []);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^__Host-codebase_preview=/);
    expect(cookies[0]).toContain('HttpOnly');
    expect(cookies[0]).toContain('Secure');
    expect(cookies[0]).toContain('SameSite=None');
    expect(cookies[0]).toContain('Path=/');
    expect(cookies[0]).not.toMatch(/Domain=/i);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(mockServe).not.toHaveBeenCalled();
  });

  it('does not set a cookie for a token minted for another project', async () => {
    const token = await mintToken('deadbeef');
    const res = await request(routerApp(), `/preview/a1b2c3d4/?pt=${token}`, HOST);
    expect(res.status).toBe(302);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('serves a private preview to the holder of the session cookie', async () => {
    const cookie = previewSessionCookie('a1b2c3d4').split(';')[0];
    const res = await request(routerApp(), '/preview/a1b2c3d4/src/main.js', HOST, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.body).toBe('served:src/main.js');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(mockServe.mock.calls[0][2]).toMatchObject({ projectId: 'a1b2c3d4', filePath: 'src/main.js' });
  });

  it('serves a public preview with no token', async () => {
    mockConvexQuery.mockResolvedValue({ visibility: 'public' });
    const res = await request(routerApp(), '/preview/a1b2c3d4/', HOST);
    expect(res.status).toBe(200);
    expect(res.body).toBe('served:');
  });

  it('routes escaped paths back under the project base and never to platform routes', async () => {
    mockConvexQuery.mockResolvedValue({ visibility: 'public' });
    const app = routerApp();
    const root = await request(app, '/?x=1', HOST);
    expect(root.status).toBe(302);
    expect(root.headers.location).toBe('/preview/a1b2c3d4/?x=1');
    const api = await request(app, '/api/trpc-token', HOST);
    expect(api.status).toBe(302);
    expect(api.headers.location).toBe('/preview/a1b2c3d4/api/trpc-token');
    expect((await request(app, '/_next/static/chunk.js', HOST)).body).toBe('next-asset');
    expect((await request(app, '/app-api/a1b2c3d4/api/x', HOST)).body).toBe('app-api');
    expect((await request(app, '/preview/deadbeef/', HOST)).status).toBe(404);
  });
});

describe('preview hosts inside the platform app', () => {
  it('get no platform CORS headers and no platform cookies', async () => {
    const { default: app } = await import('../app.js');
    const cookie = previewSessionCookie('a1b2c3d4').split(';')[0];
    const res = await request(app, '/preview/a1b2c3d4/', HOST, {
      headers: { origin: 'https://evil.example', cookie },
    });
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});
