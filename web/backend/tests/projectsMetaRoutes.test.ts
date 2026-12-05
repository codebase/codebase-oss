/**
 * Convex-backed project metadata routes (code-73zu).
 *
 * These routes replace the browser's direct Convex mutations for
 * rename/move/delete/template/git-repo. The contract under test:
 * identity comes only from the verified session (req.auth.sub), the
 * ownership gate reads the Convex row, and cross-user access returns
 * 404 (not 403) so projectIds don't enumerate.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();
let authSub: string | null = 'user-1';

vi.mock('../services/projectService.js', () => ({
  projectService: {
    getProject: vi.fn(async () => null),
    saveProjectMetadata: vi.fn(),
    projectsMetadata: new Map(),
    toRelativePath: (p: any) => p,
    toAbsolutePath: (p: any) => p,
    baseOutputDir: '/tmp/projects',
  },
}));
vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: vi.fn(),
  getServerPort: vi.fn(),
  touchServer: vi.fn(),
}));
vi.mock('../middleware/requireSignInAfterFirstBuild.js', () => ({
  requireSignInAfterFirstBuild: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (req: any, res: any, next: any) => {
    if (!authSub) return res.status(401).json({ error: 'unauthorized' });
    req.auth = { sub: authSub, scopes: ['*'], client_id: 'session' };
    next();
  },
  ownsProject: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: <T,>(_ctx: unknown, fn: () => T): T => fn(),
}));
vi.mock('../lib/env.js', () => ({ env: {}, isProd: false }));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
  isConvexAvailable: () => true,
}));
vi.mock('../codex/buildValidator.js', () => ({ validate: vi.fn() }));
vi.mock('../agent/previewStatePayload.js', () => ({ finalizePreviewStatePayload: vi.fn() }));
vi.mock('../routes/preview/proxyHelpers.js', () => ({
  getProxyTargetPath: vi.fn(),
  hasProxyRequestBody: vi.fn(() => false),
  injectPreviewErrorCapture: vi.fn((html: string) => html),
  injectPlaceholderScript: vi.fn((html: string) => html),
  PREVIEW_PROJECT_COOKIE: 'preview_project',
  previewAppRouteRedirectFromReferer: vi.fn(),
  projectIdFromPreviewReferer: vi.fn(),
  rewritePreviewHtmlAssetUrls: vi.fn((html: string) => html),
  rewritePreviewLocationHeader: vi.fn(),
  shouldInjectPreviewHtml: vi.fn(() => false),
  shouldRewritePreviewTextAsset: vi.fn(() => false),
  stripExternalFontReferences: vi.fn((html: string) => html),
}));
// Deep proxy: any api/internal path resolves to a truthy marker object.
const anyApi = () =>
  new Proxy({}, { get: () => new Proxy(() => {}, { get: () => ({}) }) });
vi.mock('../../convex/_generated/api.js', () => ({ api: anyApi(), internal: anyApi() }));

import projectRoutes from '../routes/projects.js';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(projectRoutes);
  return app;
}

async function request(
  app: express.Express,
  method: string,
  path: string,
  body?: any,
) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address() as any;
      try {
        const res = await fetch(`http://localhost:${addr.port}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const json = await res.json().catch(() => null);
        resolve({ status: res.status, body: json });
      } finally {
        server.close();
      }
    });
  });
}

const OWNED_ROW = { projectId: 'p1', userId: 'user-1', name: 'Mine' };

beforeEach(() => {
  vi.clearAllMocks();
  authSub = 'user-1';
  mockConvexQuery.mockResolvedValue(OWNED_ROW);
  mockConvexMutation.mockResolvedValue(undefined);
});

describe('project meta routes (code-73zu)', () => {
  it('rejects unauthenticated callers', async () => {
    authSub = null;
    const res = await request(createTestApp(), 'PUT', '/project/p1/meta/rename', { name: 'X' });
    expect(res.status).toBe(401);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('returns 404 for a project owned by someone else', async () => {
    mockConvexQuery.mockResolvedValue({ ...OWNED_ROW, userId: 'victim' });
    const res = await request(createTestApp(), 'PUT', '/project/p1/meta/rename', { name: 'X' });
    expect(res.status).toBe(404);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('returns 404 when the project does not exist', async () => {
    mockConvexQuery.mockResolvedValue(null);
    const res = await request(createTestApp(), 'DELETE', '/project/p1/meta');
    expect(res.status).toBe(404);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('rename passes the verified userId, never a body-supplied one', async () => {
    const res = await request(createTestApp(), 'PUT', '/project/p1/meta/rename', {
      name: 'Renamed',
      userId: 'attacker',
    });
    expect(res.status).toBe(200);
    const args = mockConvexMutation.mock.calls[0]![1];
    expect(args).toMatchObject({ projectId: 'p1', name: 'Renamed', userId: 'user-1' });
  });

  it('rename validates the name', async () => {
    const res = await request(createTestApp(), 'PUT', '/project/p1/meta/rename', { name: '  ' });
    expect(res.status).toBe(400);
  });

  it('move accepts null folderId (root) and forwards verified identity', async () => {
    const res = await request(createTestApp(), 'PUT', '/project/p1/meta/move', { folderId: null });
    expect(res.status).toBe(200);
    const args = mockConvexMutation.mock.calls[0]![1];
    expect(args).toMatchObject({ projectId: 'p1', userId: 'user-1' });
    expect(args.folderId).toBeUndefined();
  });

  it('move rejects a non-string folderId', async () => {
    const res = await request(createTestApp(), 'PUT', '/project/p1/meta/move', { folderId: 42 });
    expect(res.status).toBe(400);
  });

  it('template toggle requires a boolean isTemplate', async () => {
    const bad = await request(createTestApp(), 'PUT', '/project/p1/meta/template', { isTemplate: 'yes' });
    expect(bad.status).toBe(400);

    const ok = await request(createTestApp(), 'PUT', '/project/p1/meta/template', {
      isTemplate: true,
      templateDescription: ' A starter ',
    });
    expect(ok.status).toBe(200);
    const args = mockConvexMutation.mock.calls[0]![1];
    expect(args).toMatchObject({
      projectId: 'p1',
      isTemplate: true,
      templateDescription: 'A starter',
      userId: 'user-1',
    });
  });

  it('git-repo rejects non-string fields', async () => {
    const res = await request(createTestApp(), 'PUT', '/project/p1/meta/git-repo', { gitBranch: 7 });
    expect(res.status).toBe(400);
  });

  it('delete forwards verified identity', async () => {
    const res = await request(createTestApp(), 'DELETE', '/project/p1/meta');
    expect(res.status).toBe(200);
    const args = mockConvexMutation.mock.calls[0]![1];
    expect(args).toMatchObject({ projectId: 'p1', userId: 'user-1' });
  });
});
