/**
 * Owner-only preview token minting, and the access gate on the legacy
 * same-origin /preview/:projectId path.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const getProject = vi.hoisted(() => vi.fn());
const convexQuery = vi.hoisted(() => vi.fn());
const ensurePreviewRunning = vi.hoisted(() => vi.fn());

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...a: any[]) => convexQuery(...a),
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
  getServerBasePath: () => '',
  getServerPort: () => null,
  stopServer: vi.fn(async () => {}),
  touchServer: vi.fn(),
}));
// Session identity comes from a test header so ownership is explicit.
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
import { verifyPreviewToken, __resetPreviewVisibilityCacheForTests } from '../lib/previewAccess.js';

type Res = { status: number; body: string; headers: http.IncomingHttpHeaders };

function request(path: string, { method = 'GET', headers = {} as Record<string, string> } = {}): Promise<Res> {
  const app = express();
  app.use(projectRoutes);
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as any;
      const req = http.request({
        host: '127.0.0.1', port, path, method,
        // A browser request always arrives through the edge proxy.
        headers: { Host: 'codebase.design', 'X-Forwarded-For': '203.0.113.9', ...headers },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          server.close();
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString(), headers: res.headers });
        });
      });
      req.on('error', (e) => { server.close(); reject(e); });
      req.end();
    });
  });
}

const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ['PREVIEW_DOMAIN', 'PREVIEW_TOKEN_SECRET']) saved[key] = process.env[key];
  delete process.env.PREVIEW_DOMAIN;
  process.env.PREVIEW_TOKEN_SECRET = 'test-preview-secret';
  __resetPreviewVisibilityCacheForTests();
  getProject.mockReset().mockResolvedValue({ id: 'a1b2c3d4', userId: 'owner@example.com', path: '/tmp/p' });
  convexQuery.mockReset().mockResolvedValue({ visibility: 'private' });
  ensurePreviewRunning.mockReset().mockResolvedValue({ ok: false, error: 'no preview command' });
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('POST /project/:projectId/preview-token', () => {
  it('requires a signed-in caller', async () => {
    const res = await request('/project/a1b2c3d4/preview-token', { method: 'POST' });
    expect(res.status).toBe(401);
  });

  it('refuses a caller who does not own the project', async () => {
    const res = await request('/project/a1b2c3d4/preview-token', {
      method: 'POST',
      headers: { 'x-test-user': 'intruder@example.com' },
    });
    expect(res.status).toBe(404);
  });

  it('mints a short-lived token bound to the project for its owner', async () => {
    process.env.PREVIEW_DOMAIN = 'codebasepreview.app';
    const before = Date.now();
    const res = await request('/api/project/a1b2c3d4/preview-token', {
      method: 'POST',
      headers: { 'x-test-user': 'owner@example.com' },
    });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const body = JSON.parse(res.body);
    expect(verifyPreviewToken('a1b2c3d4', body.token)).toBe(true);
    expect(body.expiresAt).toBeGreaterThan(before);
    expect(body.expiresAt).toBeLessThanOrEqual(before + 15 * 60 * 1000 + 1000);
    expect(body.origin).toBe('https://p-a1b2c3d4.codebasepreview.app');
  });
});

describe('legacy /preview/:projectId gate', () => {
  it('refuses a private preview to a stranger', async () => {
    const res = await request('/preview/a1b2c3d4/');
    expect(res.status).toBe(403);
    expect(ensurePreviewRunning).not.toHaveBeenCalled();
  });

  it('serves the owner and public projects', async () => {
    const owner = await request('/preview/a1b2c3d4/', { headers: { 'x-test-user': 'owner@example.com' } });
    // Reaching the start page means the gate let the request through.
    expect(owner.status).toBe(200);
    expect(owner.body).toContain('Starting preview');
    expect(ensurePreviewRunning).toHaveBeenCalledTimes(1);

    convexQuery.mockResolvedValue({ visibility: 'public' });
    __resetPreviewVisibilityCacheForTests();
    const stranger = await request('/preview/a1b2c3d4/');
    expect(stranger.status).toBe(200);
    expect(ensurePreviewRunning).toHaveBeenCalledTimes(2);
  });

  it('never serves generated code on the platform origin once PREVIEW_DOMAIN is set', async () => {
    process.env.PREVIEW_DOMAIN = 'codebasepreview.app';
    const res = await request('/preview/a1b2c3d4/about?x=1', { headers: { 'x-test-user': 'owner@example.com' } });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/about?x=1');
    expect(ensurePreviewRunning).not.toHaveBeenCalled();
    const asset = await request('/_next/static/x.js', {
      headers: { referer: 'https://codebase.design/preview/a1b2c3d4/' },
    });
    expect(asset.status).toBe(404);
    expect(ensurePreviewRunning).not.toHaveBeenCalled();
  });
});

describe('preview websocket upgrades', () => {
  function upgradeReq(host: string, cookie?: string) {
    return {
      headers: { host, 'x-forwarded-for': '203.0.113.9', ...(cookie ? { cookie } : {}) },
      socket: { remoteAddress: '127.0.0.1' },
    } as any;
  }

  it('needs the preview-origin cookie and a matching project on a preview host', async () => {
    process.env.PREVIEW_DOMAIN = 'codebasepreview.app';
    const { authorizePreviewUpgrade } = await import('../routes/projects.js');
    const { previewSessionCookie } = await import('../lib/previewAccess.js');
    const cookie = previewSessionCookie('a1b2c3d4').split(';')[0];
    const host = 'p-a1b2c3d4.codebasepreview.app';
    expect(await authorizePreviewUpgrade(upgradeReq(host), 'a1b2c3d4')).toBe(false);
    expect(await authorizePreviewUpgrade(upgradeReq(host, cookie), 'a1b2c3d4')).toBe(true);
    expect(await authorizePreviewUpgrade(upgradeReq(host, cookie), 'deadbeef')).toBe(false);
  });

  it('refuses browser upgrades on the platform origin once preview origins exist', async () => {
    process.env.PREVIEW_DOMAIN = 'codebasepreview.app';
    convexQuery.mockResolvedValue({ visibility: 'public' });
    const { authorizePreviewUpgrade } = await import('../routes/projects.js');
    expect(await authorizePreviewUpgrade(upgradeReq('codebase.design'), 'a1b2c3d4')).toBe(false);
  });
});
