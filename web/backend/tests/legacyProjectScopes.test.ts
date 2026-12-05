import express from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeJson } from './helpers/expressHarness.js';

const mocks = vi.hoisted(() => ({ listProjects: vi.fn(), getProject: vi.fn() }));
vi.mock('../services/projectService.js', () => ({ projectService: mocks }));
import router from '../routes/projects.js';
import { createJWT, SESSION_SCOPES } from '../routes/oauth.js';

const app = express();
app.use(express.json());
app.use(router);
const bearer = (scopes: string[]) => `Bearer ${createJWT({ sub: 'owner-1', scopes, client_id: 'codebase-cli' }, 3600)}`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listProjects.mockResolvedValue([]);
  mocks.getProject.mockResolvedValue(null);
});

const ROUTES = [
  ['GET', '/projects'],
  ['GET', '/project/files?projectId=p1'],
  ['GET', '/project/p1/files'],
  ['GET', '/project/p1/read-file?path=index.html'],
  ['PUT', '/project/p1/write-file'],
  ['POST', '/project/p1/create-file'],
  ['DELETE', '/project/p1/delete-file'],
  ['POST', '/project/p1/git/revert/abc123'],
  ['GET', '/project/p1/export'],
  ['PUT', '/project/p1/meta/rename'],
  ['POST', '/project/import-github'],
] as const;

describe('legacy project scopes', () => {
  it.each(ROUTES)('refuses an inference-only token for %s %s before touching project data', async (method, path) => {
    const response = await invokeJson(app, method, path, { headers: { authorization: bearer(['inference']) }, body: {} });
    expect(response.status).toBe(403);
    expect(response.json).toMatchObject({ error: 'insufficient_scope', required: ['projects'] });
    expect(mocks.listProjects).not.toHaveBeenCalled();
    expect(mocks.getProject).not.toHaveBeenCalled();
  });

  it('lists only the verified owner with projects permission', async () => {
    const response = await invokeJson(app, 'GET', '/projects', { headers: { authorization: bearer(['projects']) } });
    expect(response.status).toBe(200);
    expect(mocks.listProjects).toHaveBeenCalledWith('owner-1');
  });

  it('still checks ownership after scope permission', async () => {
    const response = await invokeJson(app, 'PUT', '/project/p1/write-file', {
      headers: { authorization: bearer(['projects']) }, body: {},
    });
    expect(response.status).toBe(404);
    expect(mocks.getProject).toHaveBeenCalledWith('p1');
  });

  it('keeps signed-in browser sessions authorized for project operations', () => {
    expect(SESSION_SCOPES).toContain('projects');
  });
});
