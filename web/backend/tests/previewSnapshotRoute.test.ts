/**
 * The snapshot route drives headless Chromium against the loopback preview,
 * which bypasses preview access control — so it must be owner-only and
 * bounded in size.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const getProject = vi.hoisted(() => vi.fn());
const withPreviewPage = vi.hoisted(() => vi.fn());
const rateLimitOpts = vi.hoisted(() => [] as any[]);

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: (opts: any) => { rateLimitOpts.push(opts); return (_r: any, _s: any, next: any) => next(); },
}));
vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...a: any[]) => getProject(...a) },
}));
vi.mock('../lib/previewCapture.js', () => ({
  withPreviewPage: (...a: any[]) => withPreviewPage(...a),
}));
vi.mock('../routes/oauth.js', () => ({
  requireAuthOrSession: (req: any, res: any, next: any) => {
    const user = req.headers['x-test-user'];
    if (!user) return res.status(401).json({ error: 'missing_auth' });
    req.auth = { sub: user };
    return next();
  },
}));

import snapshotRoutes from '../routes/previewSnapshot.js';

function request(path: string, headers: Record<string, string> = {}): Promise<{ status: number }> {
  const app = express();
  app.use(snapshotRoutes);
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as any;
      http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
        res.resume();
        res.on('end', () => { server.close(); resolve({ status: res.statusCode || 0 }); });
      }).on('error', (e) => { server.close(); reject(e); });
    });
  });
}

const fakePage = {
  waitForTimeout: vi.fn(async () => {}),
  evaluate: vi.fn(async () => 50_000),
  screenshot: vi.fn(async () => Buffer.from('png')),
};

beforeEach(() => {
  getProject.mockReset().mockResolvedValue({ id: 'p1', userId: 'owner@example.com', path: '/nonexistent' });
  withPreviewPage.mockReset().mockImplementation(async (_opts: any, fn: any) => fn(fakePage, null));
  fakePage.screenshot.mockClear();
});

describe('GET /api/preview/:projectId/snapshot', () => {
  it('refuses unauthenticated callers without launching a browser', async () => {
    expect((await request('/api/preview/p1/snapshot')).status).toBe(401);
    expect(withPreviewPage).not.toHaveBeenCalled();
  });

  it('refuses a signed-in caller who does not own the project', async () => {
    expect((await request('/api/preview/p1/snapshot', { 'x-test-user': 'intruder@example.com' })).status).toBe(404);
    expect(withPreviewPage).not.toHaveBeenCalled();
  });

  it('refuses an anonymous project without its creating cookie', async () => {
    getProject.mockResolvedValue({ id: 'p1', userId: 'anon_x', path: '/nonexistent', anonBinding: 'abc' });
    expect((await request('/api/preview/p1/snapshot')).status).toBe(401);
    expect(withPreviewPage).not.toHaveBeenCalled();
  });

  it('captures for the owner with clamped dimensions and dpr', async () => {
    const res = await request('/api/preview/p1/snapshot?w=99999&h=99999&dpr=3&mode=full', { 'x-test-user': 'owner@example.com' });
    expect(res.status).toBe(200);
    const opts = withPreviewPage.mock.calls[0][0];
    expect(opts.width).toBeLessThanOrEqual(2048);
    expect(opts.height).toBeLessThanOrEqual(2048);
    expect(opts.deviceScaleFactor).toBeLessThanOrEqual(2);
    const shot = fakePage.screenshot.mock.calls[0][0];
    expect(shot.fullPage).toBe(true);
    expect(shot.clip.height).toBeLessThanOrEqual(8192);
  });

  it('configures the limiter through the limits table it actually reads', () => {
    expect(rateLimitOpts.length).toBeGreaterThan(0);
    for (const opts of rateLimitOpts) {
      expect(opts.max).toBeUndefined();
      expect(opts.limits?.free?.capacity).toBeGreaterThan(0);
    }
  });
});
