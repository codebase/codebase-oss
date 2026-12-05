/**
 * Owner-authenticated preview readiness: the workspace asks the platform
 * whether the dev server answers instead of probing a private preview
 * origin it holds no cookie for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const getProject = vi.hoisted(() => vi.fn());
const ensurePreviewRunning = vi.hoisted(() => vi.fn());
const getServerPort = vi.hoisted(() => vi.fn());
const getServerBasePath = vi.hoisted(() => vi.fn());
const touchServer = vi.hoisted(() => vi.fn());

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(async () => ({ visibility: 'private' })),
  convexMutation: vi.fn(),
  isConvexAvailable: () => true,
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: <T>(_ctx: unknown, fn: () => T): T => fn(),
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_r: any, _s: any, next: any) => next(),
}));
vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...a: any[]) => getProject(...a) },
}));
vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: (...a: any[]) => ensurePreviewRunning(...a),
  getServerBasePath: (...a: any[]) => getServerBasePath(...a),
  getServerPort: (...a: any[]) => getServerPort(...a),
  stopServer: vi.fn(async () => {}),
  touchServer: (...a: any[]) => touchServer(...a),
}));
vi.mock('../routes/oauth.js', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  requireAuthOrSession: (req: any, res: any, next: any) => {
    const user = req.headers['x-test-user'];
    if (!user) return res.status(401).json({ error: 'missing_auth' });
    req.auth = { sub: user, scopes: ['projects'] };
    return next();
  },
  getSessionExternalId: async (req: any) => req.headers['x-test-user'] || null,
  ownsProject: () => (_req: any, _res: any, next: any) => next(),
}));

import projectRoutes from '../routes/projects.js';
import { anonBinding, createAnonCookieValue } from '../lib/anonymousCookie.js';
import { previewBodyIsUsable, readinessProbePath } from '../lib/previewReadiness.js';

type Res = { status: number; body: string; headers: http.IncomingHttpHeaders };

function listen(handler: http.RequestListener): Promise<{ port: number; close: () => void }> {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ port: (server.address() as any).port, close: () => server.close() });
    });
  });
}

async function request(path: string, headers: Record<string, string> = {}): Promise<Res> {
  const app = express();
  app.use(projectRoutes);
  const api = await listen(app as unknown as http.RequestListener);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: api.port, path, method: 'GET',
      headers: { Host: 'codebase.design', 'X-Forwarded-For': '203.0.113.9', ...headers },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        api.close();
        resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString(), headers: res.headers });
      });
    });
    req.on('error', (e) => { api.close(); reject(e); });
    req.end();
  });
}

const OWNER = { 'x-test-user': 'owner@example.com' };
let devServer: { port: number; close: () => void } | null = null;
let devRequests: string[] = [];
let devReply: { status: number; body: string } = { status: 200, body: '<div id="root"></div>' };

beforeEach(async () => {
  devRequests = [];
  devReply = { status: 200, body: '<div id="root"></div>' };
  devServer = await listen((req, res) => {
    devRequests.push(req.url || '');
    res.writeHead(devReply.status, { 'content-type': 'text/html' });
    res.end(devReply.body);
  });
  getProject.mockReset().mockResolvedValue({ id: 'a1b2c3d4', userId: 'owner@example.com', path: '/tmp/p' });
  ensurePreviewRunning.mockReset().mockResolvedValue({ ok: false, starting: true });
  getServerPort.mockReset().mockReturnValue(devServer.port);
  getServerBasePath.mockReset().mockReturnValue('');
  touchServer.mockReset();
});

afterEach(() => {
  devServer?.close();
  devServer = null;
});

describe('GET /project/:projectId/preview-readiness', () => {
  it('requires a signed-in caller for an account project', async () => {
    const res = await request('/api/project/a1b2c3d4/preview-readiness');
    expect(res.status).toBe(401);
    expect(devRequests).toEqual([]);
  });

  it('hides the project from a caller who does not own it', async () => {
    const res = await request('/api/project/a1b2c3d4/preview-readiness', { 'x-test-user': 'intruder@example.com' });
    expect(res.status).toBe(404);
    expect(devRequests).toEqual([]);
    expect(ensurePreviewRunning).not.toHaveBeenCalled();
  });

  it('reports ready to the owner once the dev server answers', async () => {
    const res = await request('/api/project/a1b2c3d4/preview-readiness', OWNER);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(JSON.parse(res.body)).toEqual({ ready: true, status: 'ready' });
    expect(devRequests).toEqual(['/']);
    expect(touchServer).toHaveBeenCalledWith('a1b2c3d4');
  });

  it('follows the anonymous-owner rule the token mint uses', async () => {
    const creator = 'AAAAAAAAAAAAAAAAAAAAAA';
    getProject.mockResolvedValue({ id: 'a1b2c3d4', userId: 'anon_123', path: '/tmp/p', anonBinding: anonBinding(creator) });
    const res = await request('/project/a1b2c3d4/preview-readiness', { Cookie: `cb_anon=${createAnonCookieValue(creator)}` });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).ready).toBe(true);
    expect((await request('/project/a1b2c3d4/preview-readiness')).status).toBe(401);
  });

  it('reports not ready for gateway and route-fallback responses', async () => {
    devReply = { status: 502, body: 'Bad gateway' };
    expect(JSON.parse((await request('/api/project/a1b2c3d4/preview-readiness', OWNER)).body).ready).toBe(false);
    devReply = { status: 200, body: 'Cannot GET /' };
    expect(JSON.parse((await request('/api/project/a1b2c3d4/preview-readiness', OWNER)).body).ready).toBe(false);
    expect(touchServer).not.toHaveBeenCalled();
  });

  it('reports not ready when the dev server refuses connections', async () => {
    const closed = devServer!.port;
    devServer!.close();
    devServer = null;
    getServerPort.mockReturnValue(closed);
    const res = await request('/api/project/a1b2c3d4/preview-readiness', OWNER);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).ready).toBe(false);
  });

  it('starts an idle preview without waiting for it', async () => {
    getServerPort.mockReturnValue(null);
    ensurePreviewRunning.mockReturnValue(new Promise(() => {}));
    const res = await request('/api/project/a1b2c3d4/preview-readiness', OWNER);
    expect(JSON.parse(res.body)).toEqual({ ready: false, status: 'starting' });
    expect(ensurePreviewRunning).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'a1b2c3d4', projectDir: '/tmp/p' }));
  });

  it('probes a module inside the preview, honouring a Next base path', async () => {
    await request('/api/project/a1b2c3d4/preview-readiness?path=src/App.tsx', OWNER);
    getServerBasePath.mockReturnValue('/preview/a1b2c3d4');
    await request('/api/project/a1b2c3d4/preview-readiness', OWNER);
    expect(devRequests).toEqual(['/src/App.tsx', '/preview/a1b2c3d4/']);
  });

  it('rejects paths that leave the preview', async () => {
    for (const path of ['../secret', 'src/%2e%2e/x', 'a?b=1', 'a\\b']) {
      const res = await request(`/api/project/a1b2c3d4/preview-readiness?path=${encodeURIComponent(path)}`, OWNER);
      expect(res.status).toBe(400);
    }
    expect(devRequests).toEqual([]);
  });
});

describe('preview readiness helpers', () => {
  it('normalises probe paths', () => {
    expect(readinessProbePath(undefined)).toBe('');
    expect(readinessProbePath('/src/App.tsx')).toBe('src/App.tsx');
    expect(readinessProbePath('src/')).toBe('src');
    expect(readinessProbePath('src/../x')).toBeNull();
    expect(readinessProbePath(['a'])).toBeNull();
  });

  it('accepts only real app responses', () => {
    expect(previewBodyIsUsable(200, '<main>app</main>')).toBe(true);
    expect(previewBodyIsUsable(404, 'x')).toBe(false);
    expect(previewBodyIsUsable(200, '503 Service Unavailable')).toBe(false);
  });
});
