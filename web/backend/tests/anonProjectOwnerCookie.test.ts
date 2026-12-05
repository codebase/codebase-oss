/**
 * Anonymous project ownership is proven by the signed cb_anon cookie that
 * created the project, never by the project being anonymously owned.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import { anonBinding, createAnonCookieValue } from '../lib/anonymousCookie.js';

const getProject = vi.hoisted(() => vi.fn());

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
  ensurePreviewRunning: vi.fn(async () => ({ ok: false })),
  getServerBasePath: () => '',
  getServerPort: () => null,
  stopServer: vi.fn(async () => {}),
  touchServer: vi.fn(),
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

const CREATOR_ID = 'AAAAAAAAAAAAAAAAAAAAAA';
const OTHER_ID = 'BBBBBBBBBBBBBBBBBBBBBB';

function cookieFor(id: string) {
  return `cb_anon=${createAnonCookieValue(id)}`;
}

function request(path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  const app = express();
  app.use(express.json());
  app.use(projectRoutes);
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as any;
      const req = http.request({
        host: '127.0.0.1', port, path, method: 'POST',
        headers: { Host: 'codebase.design', 'X-Forwarded-For': '203.0.113.9', ...headers },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          server.close();
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString() });
        });
      });
      req.on('error', (e) => { server.close(); reject(e); });
      req.end();
    });
  });
}

beforeEach(() => {
  process.env.PREVIEW_TOKEN_SECRET = 'test-preview-secret';
  getProject.mockReset().mockResolvedValue({
    id: 'a1b2c3d4',
    userId: 'anon_victim',
    path: '/nonexistent/project',
    anonBinding: anonBinding(CREATOR_ID),
  });
});

describe('anonymous project owner gate', () => {
  it('refuses an anonymous caller with no cookie', async () => {
    const res = await request('/project/a1b2c3d4/preview-token');
    expect(res.status).toBe(401);
  });

  it('refuses a different browser cookie', async () => {
    const res = await request('/project/a1b2c3d4/preview-token', { Cookie: cookieFor(OTHER_ID) });
    expect(res.status).toBe(401);
  });

  it('refuses a signed-in stranger', async () => {
    const res = await request('/project/a1b2c3d4/preview-token', { 'x-test-user': 'intruder@example.com' });
    expect(res.status).toBe(404);
  });

  it('refuses an anonymous project with no recorded binding', async () => {
    getProject.mockResolvedValue({ id: 'a1b2c3d4', userId: 'anon_victim', path: '/nonexistent/project' });
    const res = await request('/project/a1b2c3d4/preview-token', { Cookie: cookieFor(CREATOR_ID) });
    expect(res.status).toBe(401);
  });

  it('admits the creating browser', async () => {
    const res = await request('/project/a1b2c3d4/preview-token', { Cookie: cookieFor(CREATOR_ID) });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).token).toBeTruthy();
  });
});
