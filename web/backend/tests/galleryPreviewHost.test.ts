import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const { mockFindPublishedProject, mockReadSnapshotFile } = vi.hoisted(() => ({
  mockFindPublishedProject: vi.fn(),
  mockReadSnapshotFile: vi.fn(),
}));

vi.mock('../services/galleryService.js', () => ({
  findPublishedProject: (...args: any[]) => mockFindPublishedProject(...args),
  readSnapshotFile: (...args: any[]) => mockReadSnapshotFile(...args),
}));

import galleryPreviewRoutes, { galleryHostRoutes } from '../routes/galleryPreview.js';

type Res = { status: number; body: string; headers: http.IncomingHttpHeaders };

function request(path: string, host: string): Promise<Res> {
  const app = express();
  app.use(galleryHostRoutes);
  app.use(galleryPreviewRoutes);
  app.use((_req, res) => res.status(299).send('platform'));
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as any;
      const req = http.request({ host: '127.0.0.1', port, path, headers: { Host: host } }, (res) => {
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

const GALLERY_HOST = 'g-a1b2c3d4.codebasepreview.app';
let savedDomain: string | undefined;

beforeEach(() => {
  savedDomain = process.env.PREVIEW_DOMAIN;
  process.env.PREVIEW_DOMAIN = 'codebasepreview.app';
  mockFindPublishedProject.mockReset().mockResolvedValue({ projectId: 'a1b2c3d4', isPublished: true });
  mockReadSnapshotFile.mockReset().mockResolvedValue(
    Buffer.from('<html><body><script src="app.js"></script></body></html>'),
  );
});

afterEach(() => {
  if (savedDomain === undefined) delete process.env.PREVIEW_DOMAIN;
  else process.env.PREVIEW_DOMAIN = savedDomain;
});

describe('gallery snapshots on their own origin', () => {
  it('301s the platform paths to the project gallery origin', async () => {
    const api = await request('/api/gallery-preview/a1b2c3d4/index.html?x=1', 'codebase.design');
    expect(api.status).toBe(301);
    expect(api.headers.location).toBe('https://g-a1b2c3d4.codebasepreview.app/index.html?x=1');
    const bare = await request('/gallery-preview/a1b2c3d4/assets/app.js', 'codebase.design');
    expect(bare.status).toBe(301);
    expect(bare.headers.location).toBe('https://g-a1b2c3d4.codebasepreview.app/assets/app.js');
    expect(mockReadSnapshotFile).not.toHaveBeenCalled();
  });

  it('refuses ids that cannot be a gallery host instead of serving them', async () => {
    const res = await request('/api/gallery-preview/Bad_Id/index.html', 'codebase.design');
    expect(res.status).toBe(404);
    expect(mockReadSnapshotFile).not.toHaveBeenCalled();
  });

  it('serves a published snapshot at the root of its gallery host, unrewritten', async () => {
    const res = await request('/', GALLERY_HOST);
    expect(res.status).toBe(200);
    expect(mockFindPublishedProject).toHaveBeenCalledWith('a1b2c3d4');
    expect(mockReadSnapshotFile).toHaveBeenCalledWith('a1b2c3d4', 'index.html');
    expect(res.body).toContain('<script src="app.js">');
    expect(res.body).not.toContain('codebase.design');
    expect(res.headers['content-security-policy']).toContain("connect-src 'self'");
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('404s a project that is not published on the gallery host', async () => {
    mockFindPublishedProject.mockResolvedValue(null);
    const res = await request('/index.html', GALLERY_HOST);
    expect(res.status).toBe(404);
    expect(mockReadSnapshotFile).not.toHaveBeenCalled();
  });

  it('never treats a gallery host as a live preview host or the reverse', async () => {
    const live = await request('/', 'p-a1b2c3d4.codebasepreview.app');
    expect(live.status).toBe(299);
  });

  it('keeps serving on the platform host when PREVIEW_DOMAIN is unset (dev)', async () => {
    delete process.env.PREVIEW_DOMAIN;
    const res = await request('/api/gallery-preview/a1b2c3d4/index.html', 'localhost:3001');
    expect(res.status).toBe(200);
    expect(mockReadSnapshotFile).toHaveBeenCalledWith('a1b2c3d4', 'index.html');
    const host = await request('/', GALLERY_HOST);
    expect(host.status).toBe(299);
  });
});
