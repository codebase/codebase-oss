import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const mockConvexQuery = vi.hoisted(() => vi.fn());
const mockReadObject = vi.hoisted(() => vi.fn());

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
}));
vi.mock('../lib/env.js', () => ({
  env: { PUBLISHED_SITES_ENABLED: true, PUBLISHED_SITES_DOMAIN: 'codebase.guru' },
}));
vi.mock('../services/cdnPublishService.js', () => ({
  readPublishedSiteObject: (...args: any[]) => mockReadObject(...args),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() }),
}));
// projectDomains is internal-only (see convexSensitiveInternal). The route
// imports this by literal specifier so this relative mock applies; mocking the
// absolute '/convex/_generated/api.js' id instead would collide with every
// other suite that registers a different shape for that same id.
vi.mock('../../convex/_generated/api.js', () => ({
  api: {},
  internal: { projectDomains: { getByHostname: 'projectDomains.getByHostname' } },
}));

import publishedSiteRoutes from '../routes/publishedSites.js';

type Response = { status: number; body: Buffer; headers: http.IncomingHttpHeaders };

function request(path: string, host: string, method = 'GET'): Promise<Response> {
  const app = express();
  app.use(publishedSiteRoutes);
  app.use((_req, res) => res.status(204).end());
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const address = server.address() as any;
      const req = http.request({ host: '127.0.0.1', port: address.port, path, method, headers: { Host: host } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          server.close();
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks), headers: res.headers });
        });
      });
      req.on('error', (error) => { server.close(); reject(error); });
      req.end();
    });
  });
}

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockConvexQuery.mockResolvedValue({
    projectId: 'project-1',
    hostname: 'project-1.codebase.guru',
    cdnPrefix: 'sites/project-1/deploy-1',
  });
  mockReadObject.mockReset();
  mockReadObject.mockResolvedValue({
    body: Buffer.from('<main>Published</main>'),
    contentType: 'text/html',
    cacheControl: 'public, max-age=60',
    etag: '"published"',
    lastModified: new Date('2026-07-15T12:00:00.000Z'),
  });
});

describe('published site router', () => {
  it('serves the current artifact only on an isolated project hostname', async () => {
    const response = await request('/', 'project-1.codebase.guru');

    expect(response.status).toBe(200);
    expect(response.body.toString()).toBe('<main>Published</main>');
    expect(mockConvexQuery).toHaveBeenCalledWith('projectDomains.getByHostname', {
      hostname: 'project-1.codebase.guru',
    });
    expect(mockReadObject).toHaveBeenCalledWith('sites/project-1/deploy-1/index.html');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("object-src 'none'");
  });

  it('marks every page as built with Codebase and points at the source manifest', async () => {
    const page = await request('/about', 'project-1.codebase.guru');
    expect(page.status).toBe(200);
    expect(page.headers['x-built-with']).toBe('Codebase');
    expect(page.headers.link).toBe('</.well-known/codebase.json>; rel="describedby"; type="application/json"');

    mockReadObject.mockResolvedValueOnce({ body: Buffer.from('body{}'), contentType: 'text/css' });
    const asset = await request('/app.css', 'project-1.codebase.guru');
    expect(asset.headers['x-built-with']).toBe('Codebase');
    expect(asset.headers.link).toBeUndefined();
  });

  it('serves the source manifest itself, never from the published bucket', async () => {
    const response = await request('/.well-known/codebase.json', 'project-1.codebase.guru');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    expect(JSON.parse(response.body.toString())).toEqual({
      generator: 'Codebase',
      generatorUrl: 'https://codebase.design',
      projectId: 'project-1',
      sourceIncluded: true,
      source: {
        export: 'https://codebase.design/api/v1/projects/project-1/export',
        docs: 'https://codebase.design/agents',
      },
    });
    expect(mockReadObject).not.toHaveBeenCalled();
  });

  it('withholds the source manifest for a suspended or unbound site', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      projectId: 'project-1',
      hostname: 'project-1.codebase.guru',
      cdnPrefix: 'sites/project-1/deploy-1',
      suspendedAt: 1_790_000_000_000,
    });
    expect((await request('/.well-known/codebase.json', 'project-1.codebase.guru')).status).toBe(410);

    mockConvexQuery.mockResolvedValueOnce(null);
    expect((await request('/.well-known/codebase.json', 'project-9.codebase.guru')).status).toBe(404);
  });

  it('answers 410 with a no-store takedown page for a suspended site', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      projectId: 'project-1',
      hostname: 'project-1.codebase.guru',
      cdnPrefix: 'sites/project-1/deploy-1',
      suspendedAt: 1_790_000_000_000,
    });

    const response = await request('/about', 'project-1.codebase.guru');

    expect(response.status).toBe(410);
    expect(response.body.toString()).toContain('This site has been taken down');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(mockConvexQuery).toHaveBeenCalledTimes(1);
    expect(mockReadObject).not.toHaveBeenCalled();
  });

  it('falls through on the Codebase product origin', async () => {
    const response = await request('/', 'codebase.design');
    expect(response.status).toBe(204);
    expect(mockConvexQuery).not.toHaveBeenCalled();
  });

  it('revalidates stable site URLs even when the underlying versioned object is immutable', async () => {
    mockReadObject.mockResolvedValueOnce({
      body: Buffer.from('console.log("new")'), contentType: 'application/javascript',
      cacheControl: 'public, max-age=31536000, immutable', etag: '"new"', lastModified: null,
    });
    const response = await request('/src/main.js', 'project-1.codebase.guru');
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    expect(response.headers.etag).toBe('"new"');
  });

  it('does not cache missing assets that a subsequent publish may supply', async () => {
    mockReadObject.mockRejectedValueOnce(Object.assign(new Error('missing'), { name: 'NoSuchKey' }));
    const response = await request('/src/main.js', 'project-1.codebase.guru');
    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('rejects nested and traversal host/path attempts', async () => {
    expect((await request('/', 'nested.project-1.codebase.guru')).status).toBe(404);
    expect((await request('/%2e%2e/secrets', 'project-1.codebase.guru')).status).toBe(400);
    expect(mockReadObject).not.toHaveBeenCalled();
  });

  it('fails closed when a binding points outside the project site prefix', async () => {
    mockConvexQuery.mockResolvedValueOnce({ cdnPrefix: 'sites/another-project/deploy-1' });
    const response = await request('/', 'project-1.codebase.guru');
    expect(response.status).toBe(404);
    expect(mockReadObject).not.toHaveBeenCalled();
  });

  it('serves root _next assets for a nested page built with a relative assetPrefix', async () => {
    const response = await request('/game/_next/static/chunks/app.js', 'project-1.codebase.guru');
    expect(response.status).toBe(200);
    expect(mockReadObject.mock.calls.map(([key]) => key)).toEqual(['sites/project-1/deploy-1/_next/static/chunks/app.js']);

    mockReadObject.mockClear();
    const deep = await request('/a/b/_next/static/css/x.css', 'project-1.codebase.guru');
    expect(deep.status).toBe(200);
    expect(mockReadObject.mock.calls[0][0]).toBe('sites/project-1/deploy-1/_next/static/css/x.css');

    // A real nested asset directory that is not _next is untouched.
    mockReadObject.mockClear();
    await request('/game/images/hero.png', 'project-1.codebase.guru');
    expect(mockReadObject.mock.calls[0][0]).toBe('sites/project-1/deploy-1/game/images/hero.png');
  });

  it('uses the app shell for extensionless client routes', async () => {
    const missing: any = new Error('not found');
    missing.name = 'NoSuchKey';
    mockReadObject.mockRejectedValueOnce(missing).mockRejectedValueOnce(missing).mockResolvedValueOnce({
      body: Buffer.from('<main>App shell</main>'),
      contentType: 'text/html',
      cacheControl: 'public, max-age=60',
      etag: null,
      lastModified: null,
    });

    const response = await request('/dashboard', 'project-1.codebase.guru');
    expect(response.status).toBe(200);
    expect(mockReadObject.mock.calls.map(([key]) => key)).toEqual([
      'sites/project-1/deploy-1/dashboard',
      'sites/project-1/deploy-1/dashboard/index.html',
      'sites/project-1/deploy-1/index.html',
    ]);
  });

  it('serves a directory index for an extensionless path before the app shell', async () => {
    const missing: any = Object.assign(new Error('not found'), { name: 'NoSuchKey' });
    mockReadObject.mockRejectedValueOnce(missing).mockResolvedValueOnce({
      body: Buffer.from('<main>About</main>'),
      contentType: 'text/html',
      cacheControl: 'public, max-age=60',
      etag: null,
      lastModified: null,
    });

    const response = await request('/about', 'project-1.codebase.guru');
    expect(response.status).toBe(200);
    expect(response.body.toString()).toBe('<main>About</main>');
    expect(mockReadObject.mock.calls.map(([key]) => key)).toEqual([
      'sites/project-1/deploy-1/about',
      'sites/project-1/deploy-1/about/index.html',
    ]);
  });

  it('does not retry other failures as a directory index', async () => {
    mockReadObject.mockRejectedValueOnce(new Error('bucket timeout'));
    const response = await request('/about', 'project-1.codebase.guru');
    expect(response.status).toBe(502);
    expect(mockReadObject).toHaveBeenCalledTimes(1);
  });
});
