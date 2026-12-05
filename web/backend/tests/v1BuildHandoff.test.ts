/**
 * Build status and preview responses carry what an API agent needs to hand
 * the result to its human: a working private-preview link (owner only),
 * the workspace page, the source download and a readable failure.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const { mockGetSession, mockEnsurePreviewRunning } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockEnsurePreviewRunning: vi.fn(),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    const records: Record<string, { userId: string; scopes: string[] }> = {
      'reader-key': { userId: 'api-user', scopes: ['builds:read'] },
      'writer-only-key': { userId: 'api-user', scopes: ['builds:write'] },
      'admin-key': { userId: 'admin-user', scopes: ['admin:*'] },
    };
    const record = records[String(req.headers['x-api-key'] || '')];
    if (!record) return res.status(401).json({ error: 'API key required' });
    const granted = new Set(record.scopes);
    for (const scope of opts.scopes || []) {
      if (!granted.has('admin:*') && !granted.has(scope)) return res.status(403).json({ error: 'scope' });
    }
    req.userId = record.userId;
    req.apiKey = { scopes: record.scopes };
    return next();
  },
}));
vi.mock('../middleware/rateLimit.js', () => ({
  deriveBuildCreationIdentity: () => ({ key: 'u', tier: 'free' }),
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../agent/sessionManager.js', () => ({
  createSession: vi.fn(),
  getSession: (...args: any[]) => mockGetSession(...args),
  restoreSession: vi.fn(),
  switchModel: vi.fn(),
  sessions: new Map(),
}));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: vi.fn() } }));
vi.mock('../agent/nativeStreamProcessor.js', () => ({ runBuildTurn: vi.fn(), stopBuild: vi.fn() }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../lib/convexClient.js', () => ({ convexMutation: vi.fn(), convexQuery: vi.fn() }));
vi.mock('../services/creditService.js', () => ({ checkBuildAllowed: vi.fn() }));
vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: (...args: any[]) => mockEnsurePreviewRunning(...args),
  stopServer: vi.fn(),
}));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'gpt-test' }));

import buildsRoutes from '../routes/v1/builds.js';
// @ts-expect-error JS module without types
import { verifyPreviewToken } from '../lib/previewAccess.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(buildsRoutes);

const ENV = {
  PREVIEW_DOMAIN: 'codebase.tools',
  NEXT_PUBLIC_APP_URL: 'https://codebase.design',
  PREVIEW_TOKEN_SECRET: 'v1-handoff-secret',
};
const savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const [key, value] of Object.entries(ENV)) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  }
  savedEnv.API_BASE_URL = process.env.API_BASE_URL;
  delete process.env.API_BASE_URL;
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

let session: any;

beforeEach(() => {
  session = {
    sessionId: 'sess-1',
    userId: 'api-user',
    projectId: 'proj1',
    projectDir: '/tmp/proj1',
    model: 'gpt-test',
    state: 'idle',
    buildStartPending: false,
    buildCompleted: true,
    lastBuildOutcome: { status: 'completed', filesCreated: ['index.html'] },
  };
  mockGetSession.mockReset();
  mockGetSession.mockImplementation(() => session);
  mockEnsurePreviewRunning.mockReset();
  mockEnsurePreviewRunning.mockResolvedValue({ ok: true });
});

function expectOwnerPreview(json: any) {
  const url = new URL(json.previewUrl);
  expect(url.origin).toBe('https://p-proj1.codebase.tools');
  expect(url.pathname).toBe('/preview/proj1/');
  expect(verifyPreviewToken('proj1', url.searchParams.get('pt'))).toBe(true);
  expect(json.previewExpiresAt).toBeGreaterThan(Date.now());
}

describe('v1 build handoff fields', () => {
  it('returns a working preview link, workspace and source for the owner', async () => {
    const res = await invokeJson(app, 'GET', '/api/v1/builds/sess-1/status', {
      headers: { 'x-api-key': 'reader-key' },
    });

    expect(res.status).toBe(200);
    const json = res.json as any;
    expect(json.status).toBe('completed');
    expectOwnerPreview(json);
    expect(json.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
    expect(json.sourceUrl).toBe('https://codebase.design/api/v1/projects/proj1/export');
    expect(json.failure).toBeNull();
  });

  it('explains a failed build', async () => {
    session.lastBuildOutcome = {
      status: 'cancelled',
      reason: 'budget-exceeded',
      filesCreated: [],
    };
    const res = await invokeJson(app, 'GET', '/api/v1/builds/sess-1/status', {
      headers: { 'x-api-key': 'reader-key' },
    });

    expect((res.json as any).failure).toMatchObject({
      code: 'budget-exceeded',
      message: expect.any(String),
      retryable: true,
    });
  });

  it('does not mint a preview token for an admin reading another user\'s build', async () => {
    const res = await invokeJson(app, 'GET', '/api/v1/builds/sess-1/status', {
      headers: { 'x-api-key': 'admin-key' },
    });

    expect(res.status).toBe(200);
    const json = res.json as any;
    expect(json.previewUrl).toBeNull();
    expect(json.previewExpiresAt).toBeNull();
    expect(json.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
    expect(JSON.stringify(json)).not.toContain('pt=');
  });

  it('adds the authorized preview link to the preview endpoint and keeps the legacy path', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/preview', {
      headers: { 'x-api-key': 'reader-key' },
    });

    expect(res.status).toBe(200);
    const json = res.json as any;
    expect(json.status).toBe('ready');
    expect(json.previewPath).toBe('/preview/proj1');
    expectOwnerPreview(json);
    expect(json.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
  });

  it('withholds the preview link when the preview could not start', async () => {
    mockEnsurePreviewRunning.mockResolvedValue({ ok: false, reason: 'start-failed' });
    const res = await invokeJson(app, 'POST', '/api/v1/builds/sess-1/preview', {
      headers: { 'x-api-key': 'reader-key' },
    });

    const json = res.json as any;
    expect(json.status).toBe('unavailable');
    expect(json.previewUrl).toBeNull();
    expect(json.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
  });

  it('keeps build status behind builds:read', async () => {
    const res = await invokeJson(app, 'GET', '/api/v1/builds/sess-1/status', {
      headers: { 'x-api-key': 'writer-only-key' },
    });
    expect(res.status).toBe(403);
  });

  it('documents the handoff fields in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any>; components: Record<string, any> };
    const status = spec.paths['/api/v1/builds/{sessionId}/status'].get.responses['200'].content['application/json'].schema;
    const props = status.allOf
      ? Object.assign({}, ...status.allOf.map((part: any) => part.properties || {}))
      : status.properties;
    const handoff = spec.components.schemas?.BuildHandoff?.properties || {};
    const all = { ...props, ...handoff };
    for (const field of ['previewUrl', 'previewExpiresAt', 'workspaceUrl', 'sourceUrl', 'failure', 'summary', 'changedFiles']) {
      expect(all[field], field).toBeDefined();
    }
    expect(all.summary.maxLength).toBe(600);
    expect(all.changedFiles.maxItems).toBe(50);
  });

  it('documents previewUrl as a browser link that needs cookies kept across the redirect', () => {
    const spec = getSpec() as { paths: Record<string, any>; components: Record<string, any> };
    const previewUrl = spec.components.schemas.BuildHandoff.properties.previewUrl.description;
    expect(previewUrl).toMatch(/browser link/);
    expect(previewUrl).toContain('curl -c jar -b jar -L');
    expect(previewUrl).toMatch(/403/);
    const previewRoute = spec.paths['/api/v1/builds/{sessionId}/preview'].post.description;
    expect(previewRoute).toMatch(/browser link/);
    expect(previewRoute).not.toMatch(/works outside a browser/);
  });
});
