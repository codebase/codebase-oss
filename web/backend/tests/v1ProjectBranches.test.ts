import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const { mockProjectService, mockGitService } = vi.hoisted(() => ({
  mockProjectService: {
    getProject: vi.fn(),
  },
  mockGitService: {
    listBranches: vi.fn(),
    currentBranch: vi.fn(),
    diffBranches: vi.fn(),
    switchBranch: vi.fn(),
    commitLog: vi.fn(),
    mergeBranch: vi.fn(),
  },
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    if (req.headers['x-api-key'] !== 'good-key') {
      return res.status(401).json({ error: 'API key required' });
    }
    const granted = new Set((req.headers['x-api-scopes'] || 'projects:read,projects:write').split(','));
    const missing = (opts.scopes || []).find((scope) => !granted.has(scope));
    if (missing) return res.status(403).json({ error: `Missing required scope: ${missing}` });
    req.userId = 'api-user';
    req.apiKey = { scopes: Array.from(granted) };
    next();
  },
}));

vi.mock('../services/projectService.js', () => ({
  SCAFFOLD_TO_TYPE: {
    'scaffold-react': 'built-frontend',
    'scaffold-vanilla': 'static',
    'scaffold-next': 'nextjs',
  },
  projectTypeForScaffold: () => 'built-frontend',
  projectService: mockProjectService,
}));

vi.mock('../services/gitService.js', () => mockGitService);

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../agent/sessionManager.js', () => ({
  createSession: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock('../agent/sessionEventLog.js', () => ({
  readRecentEvents: vi.fn(),
}));

vi.mock('../providers/registry.js', () => ({
  DEFAULT_MODEL: 'gpt-test',
}));

import projectsRoutes from '../routes/v1/projects.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';
import { invokeJson } from './helpers/expressHarness.js';

let app: express.Express;

beforeAll(() => {
  app = express();
  app.use(projectsRoutes);
});

beforeEach(() => {
  mockProjectService.getProject.mockReset();
  mockProjectService.getProject.mockResolvedValue({
    id: 'proj-1',
    uuid: 'uuid-1',
    userId: 'api-user',
    path: '/tmp/project',
    projectDir: '/tmp/project',
  });

  mockGitService.listBranches.mockReset();
  mockGitService.currentBranch.mockReset();
  mockGitService.diffBranches.mockReset();
  mockGitService.switchBranch.mockReset();
  mockGitService.commitLog.mockReset();
  mockGitService.mergeBranch.mockReset();
});

describe('v1 project branch management endpoints', () => {
  it('lists branches, diffs refs, and returns commit logs', async () => {
    mockGitService.listBranches.mockResolvedValue([
      { name: 'main', hash: 'abc123', date: '2026-06-17T00:00:00Z', isActive: false },
      { name: 'feature/api-022', hash: 'def456', date: '2026-06-17T01:00:00Z', isActive: false },
    ]);
    mockGitService.currentBranch.mockResolvedValue('feature/api-022');
    mockGitService.diffBranches.mockResolvedValue({
      summary: ' src/App.tsx | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)',
      files: [{ status: 'M', path: 'src/App.tsx' }],
    });
    mockGitService.commitLog.mockResolvedValue([
      {
        hash: '0123456789abcdef',
        shortHash: '0123456',
        subject: 'Add v1 branch wrappers',
        date: '2026-06-17 09:00:00 -0400',
        author: 'KaspaDev',
      },
    ]);

    const branches = await invokeJson(app, 'GET', '/api/v1/projects/proj-1/branches', {
      headers: { 'x-api-key': 'good-key' },
    });
    expect(branches.status).toBe(200);
    expect(mockGitService.listBranches).toHaveBeenCalledWith('/tmp/project');
    expect(mockGitService.currentBranch).toHaveBeenCalledWith('/tmp/project');
    expect(branches.json).toMatchObject({
      current: 'feature/api-022',
      branches: [
        { name: 'main', isActive: false },
        { name: 'feature/api-022', isActive: true },
      ],
    });

    const diff = await invokeJson(app, 'GET', '/api/v1/projects/proj-1/diff?from=main&to=feature/api-022', {
      headers: { 'x-api-key': 'good-key' },
    });
    expect(diff.status).toBe(200);
    expect(mockGitService.diffBranches).toHaveBeenCalledWith('/tmp/project', 'main', 'feature/api-022');
    expect(diff.json).toMatchObject({
      files: [{ status: 'M', path: 'src/App.tsx' }],
    });

    const log = await invokeJson(app, 'GET', '/api/v1/projects/proj-1/log?branch=feature/api-022&limit=999', {
      headers: { 'x-api-key': 'good-key' },
    });
    expect(log.status).toBe(200);
    expect(mockGitService.commitLog).toHaveBeenCalledWith('/tmp/project', 'feature/api-022', 100);
    expect(log.json).toMatchObject({
      commits: [{ shortHash: '0123456', subject: 'Add v1 branch wrappers' }],
    });
  });

  it('switches and merges branches via the write-scoped endpoints', async () => {
    mockGitService.switchBranch.mockResolvedValue({ ok: true });
    mockGitService.mergeBranch.mockResolvedValue({ ok: false, conflicts: ['src/App.tsx'] });

    const checkout = await invokeJson(app, 'POST', '/api/v1/projects/proj-1/checkout', {
      headers: { 'x-api-key': 'good-key' },
      body: { branch: 'feature/api-022' },
    });
    expect(checkout.status).toBe(200);
    expect(mockGitService.switchBranch).toHaveBeenCalledWith('/tmp/project', 'feature/api-022');
    expect(checkout.json).toEqual({ switched: true, branch: 'feature/api-022' });

    const merge = await invokeJson(app, 'POST', '/api/v1/projects/proj-1/merge', {
      headers: { 'x-api-key': 'good-key' },
      body: { source: 'feature/api-022' },
    });
    expect(merge.status).toBe(200);
    expect(mockGitService.mergeBranch).toHaveBeenCalledWith('/tmp/project', 'feature/api-022');
    expect(merge.json).toEqual({ ok: false, conflicts: ['src/App.tsx'] });
  });

  it('requires projects:write scope for checkout and merge', async () => {
    const checkout = await invokeJson(app, 'POST', '/api/v1/projects/proj-1/checkout', {
      headers: { 'x-api-key': 'good-key', 'x-api-scopes': 'projects:read' },
      body: { branch: 'main' },
    });
    expect(checkout.status).toBe(403);

    const merge = await invokeJson(app, 'POST', '/api/v1/projects/proj-1/merge', {
      headers: { 'x-api-key': 'good-key', 'x-api-scopes': 'projects:read' },
      body: { source: 'feature/api-022' },
    });
    expect(merge.status).toBe(403);

    expect(mockGitService.switchBranch).not.toHaveBeenCalled();
    expect(mockGitService.mergeBranch).not.toHaveBeenCalled();
  });

  it('returns 404 when the project does not belong to the caller', async () => {
    mockProjectService.getProject.mockResolvedValue({
      id: 'proj-1',
      userId: 'different-user',
      path: '/tmp/project',
      projectDir: '/tmp/project',
    });

    const res = await invokeJson(app, 'GET', '/api/v1/projects/proj-1/branches', {
      headers: { 'x-api-key': 'good-key' },
    });

    expect(res.status).toBe(404);
    expect(mockGitService.listBranches).not.toHaveBeenCalled();
  });

  it('documents the branch-management endpoints in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };

    expect(spec.paths['/api/v1/projects/{id}/branches']?.get?.summary).toBe('List project branches');
    expect(spec.paths['/api/v1/projects/{id}/diff']?.get?.summary).toBe('Compare two project refs');
    expect(spec.paths['/api/v1/projects/{id}/checkout']?.post?.summary).toBe('Switch active project branch');
    expect(spec.paths['/api/v1/projects/{id}/log']?.get?.summary).toBe('List project commits');
    expect(spec.paths['/api/v1/projects/{id}/merge']?.post?.summary).toBe('Merge a project branch');
  });
});
