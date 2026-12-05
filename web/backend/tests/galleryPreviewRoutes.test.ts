import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

import galleryPreviewRoutes from '../routes/galleryPreview.js';

let server: http.Server;
let baseUrl = '';
let originalNodeEnv: string | undefined;
let originalPublicHost: string | undefined;
let originalPort: string | undefined;

beforeAll(async () => {
  originalNodeEnv = process.env.NODE_ENV;
  originalPublicHost = process.env.PUBLIC_BACKEND_HOST;
  originalPort = process.env.PORT;

  process.env.NODE_ENV = 'development';
  process.env.PUBLIC_BACKEND_HOST = 'localhost';
  process.env.PORT = '3001';

  const app = express();
  app.use(galleryPreviewRoutes);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  process.env.NODE_ENV = originalNodeEnv;
  process.env.PUBLIC_BACKEND_HOST = originalPublicHost;
  process.env.PORT = originalPort;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mockFindPublishedProject.mockReset();
  mockFindPublishedProject.mockResolvedValue({ projectId: 'proj-1', isPublished: true });
  mockReadSnapshotFile.mockReset();
});

async function request(pathname: string) {
  const response = await fetch(`${baseUrl}${pathname}`);
  return {
    status: response.status,
    json: await response.clone().json().catch(() => null),
    text: await response.text(),
    headers: response.headers,
  };
}

describe('gallery preview routes', () => {
  it('returns read-only gallery metadata without touching preview content', async () => {
    mockFindPublishedProject.mockResolvedValueOnce({
      projectId: 'proj-1',
      title: 'Demo Gallery Project',
      userId: 'user-1',
      publishedAt: 1_780_000_000_000,
    });

    const res = await request('/api/gallery-meta/proj-1');

    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      project: {
        projectId: 'proj-1',
        title: 'Demo Gallery Project',
        userId: 'user-1',
        publishedAt: 1_780_000_000_000,
      },
    });
    expect(mockFindPublishedProject).toHaveBeenCalledWith('proj-1');
    expect(mockReadSnapshotFile).not.toHaveBeenCalled();
  });

  it('serves the /api preview alias and rewrites relative asset URLs through the api path', async () => {
    mockReadSnapshotFile.mockResolvedValueOnce(
      '<html><head><link href="app.css"></head><body><script src="app.js"></script></body></html>',
    );

    const res = await request('/api/gallery-preview/proj-1/index.html');

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.text).toContain('/api/gallery-preview/proj-1/app.css');
    expect(res.text).toContain('/api/gallery-preview/proj-1/app.js');
    expect(res.text).toContain('data-codebase-analytics');
    expect(res.text).toContain('/api/published-analytics/pageview');
  });

  it('serves binary preview assets without UTF-8 corruption', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    mockReadSnapshotFile.mockResolvedValueOnce(bytes);

    const response = await fetch(`${baseUrl}/api/gallery-preview/proj-1/asset.png`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/png');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  });

  it('does not serve snapshot files after a project is unpublished', async () => {
    mockFindPublishedProject.mockResolvedValueOnce(null);

    const res = await request('/api/gallery-preview/proj-1/index.html');

    expect(res.status).toBe(404);
    expect(mockReadSnapshotFile).not.toHaveBeenCalled();
  });
});
