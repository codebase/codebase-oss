/**
 * Publishing is its own permission. A bearer token that can build (the CLI
 * and MCP default scope set) must not publish to the gallery or deploy; the
 * browser session keeps both because the signed-in owner is present.
 * Pinned against the mounted public API route, /api/v1/gallery/*.
 */
import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mocks = vi.hoisted(() => ({ publishProject: vi.fn(), unpublishProject: vi.fn() }));

vi.mock('../services/galleryService.js', () => ({
  publishProject: (...a: any[]) => mocks.publishProject(...a),
  unpublishProject: (...a: any[]) => mocks.unpublishProject(...a),
  listGallery: vi.fn(),
  getPublishedProject: vi.fn(),
  getPublishStatus: vi.fn(),
  forkAsTemplate: vi.fn(),
  readSnapshotFile: vi.fn(),
}));
vi.mock('../lib/convexClient.js', () => ({ convexQuery: vi.fn(), convexMutation: vi.fn(), convexAction: vi.fn() }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import galleryRouter from '../routes/v1/gallery.js';
// @ts-expect-error JS module without types
import { SESSION_SCOPES } from '../routes/oauth.js';
import { invokeJson } from './helpers/expressHarness.js';

function bearer(scopes: string[], sub = 'u1') {
  const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = enc({ alg: 'HS256', typ: 'JWT' });
  const payload = enc({ sub, scopes, iat: 1, exp: Math.floor(Date.now() / 1000) + 3600 });
  const signature = createHmac(
    'sha256',
    process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || 'codebase-oauth-secret-change-me',
  ).update(`${header}.${payload}`).digest('base64url');
  return `Bearer ${header}.${payload}.${signature}`;
}

const app = express();
app.use(express.json());
app.use(galleryRouter);

describe('publish scope', () => {
  beforeEach(() => vi.clearAllMocks());

  const buildOnly = ['inference', 'projects', 'credits', 'builds:read', 'builds:write'];

  it('refuses a build-only bearer token on gallery publish', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/gallery/publish', {
      headers: { authorization: bearer(buildOnly) },
      body: { projectId: 'p1' },
    });

    expect(res.status).toBe(403);
    expect((res.json as any).error).toContain('gallery:write');
    expect(mocks.publishProject).not.toHaveBeenCalled();
  });

  it('lets a token that explicitly carries gallery:write publish as its own subject', async () => {
    mocks.publishProject.mockResolvedValue({ projectId: 'p1' });
    const res = await invokeJson(app, 'POST', '/api/v1/gallery/publish', {
      headers: { authorization: bearer(['projects', 'gallery:write']) },
      body: { projectId: 'p1' },
    });

    expect(res.status).toBe(200);
    expect(mocks.publishProject).toHaveBeenCalledWith('u1', 'p1', expect.any(Object));
  });

  it('maps an ownership refusal from the service to 403', async () => {
    mocks.publishProject.mockRejectedValue(new Error('Not your project'));
    const res = await invokeJson(app, 'POST', '/api/v1/gallery/publish', {
      headers: { authorization: bearer(['gallery:write']) },
      body: { projectId: 'p1' },
    });
    expect(res.status).toBe(403);
  });

  it('refuses a build-only bearer token on gallery unpublish', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/gallery/unpublish', {
      headers: { authorization: bearer(buildOnly) },
      body: { projectId: 'p1' },
    });
    expect(res.status).toBe(403);
    expect(mocks.unpublishProject).not.toHaveBeenCalled();
  });

  it('refuses publish without any credential', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/gallery/publish', { body: { projectId: 'p1' } });
    expect(res.status).toBe(401);
    expect(mocks.publishProject).not.toHaveBeenCalled();
  });

  it('grants the signed-in browser session both publish scopes', () => {
    expect(SESSION_SCOPES).toEqual(expect.arrayContaining(['deploys:write', 'gallery:write']));
  });
});
