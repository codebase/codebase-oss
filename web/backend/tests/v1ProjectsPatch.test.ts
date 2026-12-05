import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const { mockConvexMutation, mockProjectService } = vi.hoisted(() => ({
  mockConvexMutation: vi.fn(),
  mockProjectService: {
    getProject: vi.fn(),
    saveProjectMetadata: vi.fn(),
    projectsMetadata: new Map(),
  },
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, res: any, next: any) => {
    const scopes = ({
      'good-key': ['projects:write'],
      'publish-key': ['projects:write', 'deploys:write'],
      'admin-key': ['admin:*'],
    } as Record<string, string[]>)[req.headers['x-api-key']];
    if (!scopes) {
      return res.status(401).json({ error: 'API key required' });
    }
    req.userId = 'api-user';
    req.apiKey = { scopes };
    next();
  },
}));

vi.mock('../services/projectService.js', () => ({
  SCAFFOLD_TO_TYPE: {
    'scaffold-react': 'built-frontend',
    'scaffold-vanilla': 'static',
    'scaffold-next': 'nextjs',
  },
  projectTypeForScaffold: (scaffoldId: string) => ({
    'scaffold-react': 'built-frontend',
    'scaffold-vanilla': 'static',
    'scaffold-next': 'nextjs',
  })[scaffoldId] ?? null,
  projectService: mockProjectService,
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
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

vi.mock('../../convex/_generated/api.js', () => ({
  api: {},
  // projects.update is an internalMutation (see convexSensitiveInternal), so it
  // is reachable only through the internal namespace.
  internal: {
    projects: {
      update: 'projects.update',
      setScaffoldId: 'projects.setScaffoldId',
    },
  },
}));

// The route's getConvexRefs() uses a computed dynamic import:
//   import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'))
// Vitest cannot statically intercept computed strings, so it resolves the
// module id relative to its own virtual root, yielding '/convex/_generated/api.js'.
// Register a second mock at that virtual-root id so the unit path reaches convexMutation.
vi.mock('/convex/_generated/api.js', () => ({
  api: {},
  // projects.update is an internalMutation (see convexSensitiveInternal), so it
  // is reachable only through the internal namespace.
  internal: {
    projects: {
      update: 'projects.update',
      setScaffoldId: 'projects.setScaffoldId',
    },
  },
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
  mockConvexMutation.mockReset();
  mockProjectService.getProject.mockReset();
  mockProjectService.saveProjectMetadata.mockReset();
  mockProjectService.projectsMetadata = new Map();
  mockProjectService.getProject.mockResolvedValue({
    id: 'proj-1',
    uuid: 'uuid-1',
    sessionId: 'sess-1',
    userId: 'api-user',
    path: '/tmp/project',
    name: 'Original',
    displayName: 'Original',
    visibility: 'private',
    metadata: {
      type: 'built-frontend',
      settings: {
        theme: 'light',
      },
    },
  });
});

describe('v1 projects patch endpoint', () => {
  it('updates project name, visibility, scaffold, metadata, and settings', async () => {
    mockConvexMutation.mockResolvedValue(undefined);

    const res = await invokeJson(app, 'PATCH', '/api/v1/projects/proj-1', {
      headers: { 'x-api-key': 'publish-key' },
      body: {
        name: 'Renamed Project',
        visibility: 'public',
        scaffoldId: 'scaffold-next',
        metadata: { favorite: true },
        settings: { previewMode: 'proxy' },
      },
    });

    expect(res.status).toBe(200);
    expect(mockProjectService.saveProjectMetadata).toHaveBeenCalledTimes(1);
    expect(mockProjectService.saveProjectMetadata.mock.calls[0]?.[0]).toMatchObject({
      id: 'proj-1',
      name: 'Renamed Project',
      displayName: 'Renamed Project',
      visibility: 'public',
      scaffoldId: 'scaffold-next',
      type: 'nextjs',
      projectType: 'nextjs',
      metadata: {
        favorite: true,
        scaffoldId: 'scaffold-next',
        type: 'nextjs',
        settings: {
          theme: 'light',
          previewMode: 'proxy',
        },
      },
    });
    expect(mockConvexMutation).toHaveBeenCalledWith('projects.update', {
      projectId: 'proj-1',
      userId: 'api-user',
      name: 'Renamed Project',
      visibility: 'public',
    });
    expect(mockConvexMutation).toHaveBeenCalledWith('projects.setScaffoldId', {
      projectId: 'proj-1',
      scaffoldId: 'scaffold-next',
      type: 'nextjs',
    });
    expect(res.json).toMatchObject({
      convexSynced: true,
      project: {
        id: 'proj-1',
        name: 'Renamed Project',
        displayName: 'Renamed Project',
        visibility: 'public',
        scaffoldId: 'scaffold-next',
      },
    });
  });

  // Public and unlisted projects serve their preview to anyone with the link,
  // so opening one up is publishing, not editing.
  it.each(['public', 'unlisted'])('refuses to make a project %s without deploys:write', async (visibility) => {
    const res = await invokeJson(app, 'PATCH', '/api/v1/projects/proj-1', {
      headers: { 'x-api-key': 'good-key' },
      body: { name: 'Renamed Project', visibility },
    });

    expect(res.status).toBe(403);
    expect(res.json).toMatchObject({ code: 'publish-scope-required', required: ['deploys:write'] });
    expect(mockProjectService.saveProjectMetadata).not.toHaveBeenCalled();
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('lets a projects:write key make a project private again', async () => {
    mockConvexMutation.mockResolvedValue(undefined);
    mockProjectService.getProject.mockResolvedValueOnce({
      id: 'proj-1', userId: 'api-user', name: 'Original', visibility: 'public', metadata: {},
    });

    const res = await invokeJson(app, 'PATCH', '/api/v1/projects/proj-1', {
      headers: { 'x-api-key': 'good-key' },
      body: { visibility: 'private' },
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ project: { visibility: 'private' } });
  });

  it('lets an admin:* key open a project', async () => {
    mockConvexMutation.mockResolvedValue(undefined);
    const res = await invokeJson(app, 'PATCH', '/api/v1/projects/proj-1', {
      headers: { 'x-api-key': 'admin-key' },
      body: { visibility: 'public' },
    });

    expect(res.status).toBe(200);
  });

  it('rejects invalid visibility values', async () => {
    const res = await invokeJson(app, 'PATCH', '/api/v1/projects/proj-1', {
      headers: { 'x-api-key': 'good-key' },
      body: {
        visibility: 'friends-only',
      },
    });

    expect(res.status).toBe(400);
    expect(res.json).toEqual({
      error: 'visibility must be one of private, unlisted, or public',
    });
    expect(mockProjectService.saveProjectMetadata).not.toHaveBeenCalled();
  });

  it('documents PATCH /api/v1/projects/{id} in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    const operation = spec.paths['/api/v1/projects/{id}']?.patch;

    expect(operation).toBeTruthy();
    expect(operation.summary).toBe('Update project metadata');
    expect(
      operation.requestBody.content['application/json'].schema.properties.scaffoldId.enum,
    ).toContain('scaffold-next');
  });
});
