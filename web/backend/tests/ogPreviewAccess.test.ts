/**
 * Social unfurls (og.png + the crawler HTML shell) expose a project's title
 * and a screenshot, so they are served only for open previews, and an
 * anonymous request never triggers a capture of a private project.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const getProject = vi.hoisted(() => vi.fn());
const convexQuery = vi.hoisted(() => vi.fn());
const og = vi.hoisted(() => ({
  hasOgImage: vi.fn(),
  generateOgPreview: vi.fn(),
  readOgMeta: vi.fn(),
}));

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
  ensurePreviewRunning: vi.fn(async () => ({ ok: false, error: 'no preview command' })),
  getServerBasePath: () => '',
  getServerPort: () => null,
  stopServer: vi.fn(async () => {}),
  touchServer: vi.fn(),
}));
vi.mock('../services/ogPreview.js', () => ({
  isCrawler: (ua: string) => /bot/i.test(ua || ''),
  ogImagePath: () => '/nonexistent/og.png',
  hasOgImage: (...a: any[]) => og.hasOgImage(...a),
  readOgMeta: (...a: any[]) => og.readOgMeta(...a),
  generateOgPreview: (...a: any[]) => og.generateOgPreview(...a),
  titleFromProject: (p: any) => p?.name || 'Untitled',
  ogShellHtml: ({ title }: any) => `<html><title>${title}</title></html>`,
}));
vi.mock('../routes/oauth.js', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  requireAuthOrSession: (_req: any, res: any) => res.status(401).json({ error: 'missing_auth' }),
  getSessionExternalId: async () => null,
  ownsProject: () => (_req: any, _res: any, next: any) => next(),
}));

import projectRoutes from '../routes/projects.js';
import { __resetPreviewVisibilityCacheForTests } from '../lib/previewAccess.js';

function request(path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  const app = express();
  app.use(projectRoutes);
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as any;
      http.get({
        host: '127.0.0.1', port, path,
        headers: { Host: 'codebase.design', 'X-Forwarded-For': '203.0.113.9', ...headers },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          server.close();
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString(), headers: res.headers });
        });
      }).on('error', (e) => { server.close(); reject(e); });
    });
  });
}

beforeEach(() => {
  delete process.env.PREVIEW_DOMAIN;
  __resetPreviewVisibilityCacheForTests();
  getProject.mockReset().mockResolvedValue({ id: 'p1', userId: 'owner@example.com', path: '/nonexistent', name: 'Secret Plan' });
  convexQuery.mockReset().mockResolvedValue({ visibility: 'private' });
  og.hasOgImage.mockReset().mockResolvedValue(false);
  og.generateOgPreview.mockReset().mockResolvedValue(undefined);
  og.readOgMeta.mockReset().mockResolvedValue({ title: 'Secret Plan', description: 'private' });
});

describe('og.png', () => {
  it('never captures or serves a private project', async () => {
    const res = await request('/preview/p1/og.png');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/og-image.png');
    expect(og.generateOgPreview).not.toHaveBeenCalled();
    expect(og.hasOgImage).not.toHaveBeenCalled();
  });

  it('captures for a public project', async () => {
    convexQuery.mockResolvedValue({ visibility: 'public' });
    await request('/preview/p1/og.png');
    expect(og.generateOgPreview).toHaveBeenCalledWith('p1', '/nonexistent');
  });
});

describe('crawler shell', () => {
  it('does not unfurl a private project title to crawlers', async () => {
    const res = await request('/preview/p1/', { 'User-Agent': 'Twitterbot/1.0' });
    expect(res.body).not.toContain('Secret Plan');
  });

  it('unfurls an unlisted project', async () => {
    convexQuery.mockResolvedValue({ visibility: 'unlisted' });
    const res = await request('/preview/p1/', { 'User-Agent': 'Twitterbot/1.0' });
    expect(res.status).toBe(200);
    expect(res.body).toContain('Secret Plan');
  });
});
