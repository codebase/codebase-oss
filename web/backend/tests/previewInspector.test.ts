/**
 * The preview inspector is platform behaviour: the preview route injects its
 * <script> into the HTML it serves and answers the script URL from the kit's
 * single copy. No project carries the file, so exports cannot either.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const getProject = vi.hoisted(() => vi.fn());
const getServerPort = vi.hoisted(() => vi.fn());

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(async () => ({ visibility: 'public' })),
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
  ensurePreviewRunning: vi.fn(async () => ({ ok: false, error: 'not started' })),
  getServerBasePath: () => '',
  getServerPort: (...a: any[]) => getServerPort(...a),
  stopServer: vi.fn(async () => {}),
  touchServer: vi.fn(),
}));
vi.mock('../routes/oauth.js', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  requireAuthOrSession: (_req: any, res: any) => res.status(401).json({ error: 'missing_auth' }),
  getSessionExternalId: async () => null,
  ownsProject: () => (_req: any, _res: any, next: any) => next(),
}));

import projectRoutes from '../routes/projects.js';
import {
  PREVIEW_INSPECTOR_FILE,
  PREVIEW_INSPECTOR_PATH,
  injectPreviewInspector,
  previewInspectorAsset,
} from '../routes/preview/previewInspector.js';
import { __resetPreviewVisibilityCacheForTests } from '../lib/previewAccess.js';
// @ts-expect-error JS module imported into TS test
import { knownScaffoldIds, stageScaffold } from '../agent/scaffoldManifest.js';
// @ts-expect-error JS module imported into TS test
import { familyOf } from '../services/scaffoldRegistry.js';
import { collectProjectExportFiles, exportContentFor } from '../services/projectExportService.js';

type Res = { status: number; body: string; headers: http.IncomingHttpHeaders };

const PROJECT_ID = 'proj-inspector-1';
const APP_HTML = '<!doctype html><html><head><title>App</title></head><body><main id="app">hi</main><script src="/src/main.js"></script></body></html>';

let upstream: http.Server;
let upstreamRequests: string[] = [];

function listen(app: http.RequestListener): Promise<http.Server> {
  const server = http.createServer(app);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function request(route: string): Promise<Res> {
  const app = express();
  app.use(projectRoutes);
  const api = await listen(app as unknown as http.RequestListener);
  const { port } = api.address() as any;
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: route, headers: { Host: 'codebase.design', Accept: 'text/html' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        api.close();
        resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString(), headers: res.headers });
      });
    }).on('error', (e) => { api.close(); reject(e); });
  });
}

beforeEach(async () => {
  delete process.env.PREVIEW_DOMAIN;
  __resetPreviewVisibilityCacheForTests?.();
  upstreamRequests = [];
  upstream = await listen((req, res) => {
    upstreamRequests.push(req.url || '');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(APP_HTML);
  });
  getServerPort.mockReturnValue((upstream.address() as any).port);
  getProject.mockResolvedValue({ id: PROJECT_ID, userId: 'owner@example.com', path: '/tmp/none', scaffoldId: 'scaffold-vanilla' });
});

afterEach(() => {
  upstream.close();
});

describe('preview inspector served by the host', () => {
  it('injects one versioned <script> at the end of <body> of the proxied preview document', async () => {
    const { body, status } = await request(`/preview/${PROJECT_ID}/`);
    expect(status).toBe(200);
    const { version } = previewInspectorAsset();
    const tag = `<script data-codebase-inspector src="/preview/${PROJECT_ID}/${PREVIEW_INSPECTOR_PATH}?v=${version}" defer></script>`;
    expect(body.split('data-codebase-inspector')).toHaveLength(2);
    expect(body).toContain(`${tag}</body>`);
    // The app's own script still comes first, as it did when scaffolds shipped the file.
    expect(body.indexOf('/src/main.js')).toBeLessThan(body.indexOf('data-codebase-inspector'));
    // The other platform scripts are still there.
    expect(body).toContain('data-codebase-error-capture');
  });

  it('answers the script URL from the kit copy without asking the project server', async () => {
    const { body, status, headers } = await request(`/preview/${PROJECT_ID}/${PREVIEW_INSPECTOR_PATH}?v=abc`);
    expect(status).toBe(200);
    expect(headers['content-type']).toContain('javascript');
    expect(headers['cache-control']).toContain('max-age=86400');
    expect(body).toBe(fs.readFileSync(PREVIEW_INSPECTOR_FILE, 'utf8'));
    expect(body).toContain('__codebaseInspectorLoaded');
    expect(upstreamRequests).toEqual([]);
  });

  it('is idempotent and tolerates documents without a body', () => {
    const once = injectPreviewInspector('<html><head></head><body></body></html>', 'p1');
    expect(injectPreviewInspector(once, 'p1')).toBe(once);
    expect(injectPreviewInspector('<html></html>', 'p1')).toMatch(/<script data-codebase-inspector[^>]*><\/script><\/html>$/);
    expect(injectPreviewInspector('<p>fragment</p>', 'p1')).toMatch(/^<p>fragment<\/p><script data-codebase-inspector/);
    expect(injectPreviewInspector('', 'p1')).toBe('');
  });
});

describe('no scaffold or export carries the inspector', () => {
  const appIds: string[] = [...knownScaffoldIds()].filter((id: string) => familyOf(id) !== 'game').sort();

  it('covers the app scaffolds', () => {
    expect(appIds).toEqual(expect.arrayContaining(['scaffold-vanilla', 'scaffold-vanilla-minimal', 'scaffold-react', 'scaffold-next']));
  });

  for (const id of appIds) {
    it(`${id}: the staged project and its export have no inspector file or reference`, async () => {
      const dir = await stageScaffold(id, fs.mkdtempSync(path.join(os.tmpdir(), `${id}-inspector-`)));
      try {
        const exported = await collectProjectExportFiles(dir);
        expect(exported.map((f) => f.rel).filter((rel) => /preview-inspector/.test(rel))).toEqual([]);
        for (const rel of ['index.html', 'app/layout.tsx', 'src/app/layout.tsx']) {
          const full = path.join(dir, rel);
          if (!fs.existsSync(full)) continue;
          const raw = fs.readFileSync(full, 'utf8');
          expect(raw, `${id}/${rel} still references the inspector`).not.toMatch(/preview-inspector|preview inspector/i);
          expect(exportContentFor(rel, raw)).toBe(raw);
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }, 30_000);
  }
});
