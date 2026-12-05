/**
 * GET /api/v1/projects/:id carries the same handoff links as build status,
 * so an agent that only kept the project id can still give its human a
 * working preview. The preview token needs builds:read and ownership.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const { mockGetProject, mockGetSession } = vi.hoisted(() => ({
  mockGetProject: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    const records: Record<string, { userId: string; scopes: string[] }> = {
      'agent-key': { userId: 'owner', scopes: ['projects:read', 'builds:read'] },
      'projects-only-key': { userId: 'owner', scopes: ['projects:read'] },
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
vi.mock('../services/projectService.js', () => ({
  SCAFFOLD_TO_TYPE: {},
  projectTypeForScaffold: () => null,
  projectService: { getProject: (...args: any[]) => mockGetProject(...args) },
}));
vi.mock('../agent/sessionManager.js', () => ({
  createSession: vi.fn(),
  getSession: (...args: any[]) => mockGetSession(...args),
}));
vi.mock('../lib/convexClient.js', () => ({ convexQuery: vi.fn(), convexMutation: vi.fn(), convexQueryAs: vi.fn() }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import projectsRoutes from '../routes/v1/projects.js';
// @ts-expect-error JS module without types
import { verifyPreviewToken } from '../lib/previewAccess.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(projectsRoutes);

const ENV = { PREVIEW_DOMAIN: 'codebase.tools', NEXT_PUBLIC_APP_URL: 'https://codebase.design', PREVIEW_TOKEN_SECRET: 'proj-handoff' };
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

beforeEach(() => {
  mockGetProject.mockReset();
  mockGetProject.mockResolvedValue({ id: 'proj1', userId: 'owner', sessionId: 'sess-1', path: '/tmp/proj1' });
  mockGetSession.mockReset();
  mockGetSession.mockReturnValue({
    sessionId: 'sess-1',
    userId: 'owner',
    projectId: 'proj1',
    lastBuildOutcome: { status: 'failed', reason: 'credit_limit', error: 'Out of credits' },
  });
});

describe('v1 project handoff fields', () => {
  it('returns preview, workspace, source and the last failure to the owner', async () => {
    const res = await invokeJson(app, 'GET', '/api/v1/projects/proj1', { headers: { 'x-api-key': 'agent-key' } });

    expect(res.status).toBe(200);
    const json = res.json as any;
    expect(json.project.id).toBe('proj1');
    const url = new URL(json.previewUrl);
    expect(url.origin).toBe('https://p-proj1.codebase.tools');
    expect(verifyPreviewToken('proj1', url.searchParams.get('pt'))).toBe(true);
    expect(json.previewExpiresAt).toBeGreaterThan(Date.now());
    expect(json.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
    expect(json.sourceUrl).toBe('https://codebase.design/api/v1/projects/proj1/export');
    expect(json.failure).toMatchObject({ code: 'credit_limit', retryable: false });
  });

  it('withholds the preview token from a key without builds:read', async () => {
    const res = await invokeJson(app, 'GET', '/api/v1/projects/proj1', { headers: { 'x-api-key': 'projects-only-key' } });

    const json = res.json as any;
    expect(json.previewUrl).toBeNull();
    expect(json.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
  });

  it('never mints for a project the caller does not own', async () => {
    const res = await invokeJson(app, 'GET', '/api/v1/projects/proj1', { headers: { 'x-api-key': 'admin-key' } });

    expect(res.status).toBe(200);
    expect((res.json as any).previewUrl).toBeNull();
  });

  it('ignores a live session that belongs to another project', async () => {
    mockGetSession.mockReturnValue({ sessionId: 'sess-1', projectId: 'other', lastBuildOutcome: { status: 'failed' } });
    const res = await invokeJson(app, 'GET', '/api/v1/projects/proj1', { headers: { 'x-api-key': 'agent-key' } });

    expect((res.json as any).failure).toBeNull();
  });

  it('documents GET /api/v1/projects/{id} with the handoff fields', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    const get = spec.paths['/api/v1/projects/{id}']?.get;
    expect(get?.summary).toBe('Get project details');
    expect(JSON.stringify(get)).toContain('#/components/schemas/BuildHandoff');
  });
});
