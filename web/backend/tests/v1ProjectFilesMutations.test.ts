import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const { mockProjectService } = vi.hoisted(() => ({
  mockProjectService: {
    getProject: vi.fn(),
    invalidateIndexCache: vi.fn(),
    projectsMetadata: new Map(),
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
let tmpRoot = '';
let outsideFile = '';

beforeAll(() => {
  app = express();
  app.use(projectsRoutes);
});

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-v1-files-'));
  await fs.mkdir(path.join(tmpRoot, 'src'), { recursive: true });
  await fs.writeFile(path.join(tmpRoot, 'src', 'App.tsx'), 'export default function App() { return null; }\n');
  outsideFile = path.join(os.tmpdir(), `codebase-v1-outside-${Date.now()}.txt`);
  await fs.writeFile(outsideFile, 'outside');
  await fs.symlink(outsideFile, path.join(tmpRoot, 'escape'));

  mockProjectService.getProject.mockReset();
  mockProjectService.invalidateIndexCache.mockReset();
  mockProjectService.getProject.mockResolvedValue({
    id: 'proj-1',
    uuid: 'uuid-1',
    userId: 'api-user',
    path: tmpRoot,
    projectDir: tmpRoot,
  });
});

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
  await fs.rm(outsideFile, { force: true });
});

describe('v1 project file mutation endpoints', () => {
  it('creates, writes, renames, and deletes project text files', async () => {
    const create = await invokeJson(app, 'POST', '/api/v1/projects/proj-1/files', {
      headers: { 'x-api-key': 'good-key' },
      body: { path: 'src/new.ts', content: 'export const value = 1;\n' },
    });
    expect(create.status).toBe(201);
    await expect(fs.readFile(path.join(tmpRoot, 'src', 'new.ts'), 'utf8')).resolves.toContain('value = 1');

    const write = await invokeJson(app, 'PUT', '/api/v1/projects/proj-1/files/src/new.ts', {
      headers: { 'x-api-key': 'good-key' },
      body: { content: 'export const value = 2;\n' },
    });
    expect(write.status).toBe(200);
    await expect(fs.readFile(path.join(tmpRoot, 'src', 'new.ts'), 'utf8')).resolves.toContain('value = 2');

    const rename = await invokeJson(app, 'PATCH', '/api/v1/projects/proj-1/files/rename', {
      headers: { 'x-api-key': 'good-key' },
      body: { oldPath: 'src/new.ts', newPath: 'src/renamed.ts' },
    });
    expect(rename.status).toBe(200);
    await expect(fs.readFile(path.join(tmpRoot, 'src', 'renamed.ts'), 'utf8')).resolves.toContain('value = 2');

    const del = await invokeJson(app, 'DELETE', '/api/v1/projects/proj-1/files/src/renamed.ts', {
      headers: { 'x-api-key': 'good-key' },
    });
    expect(del.status).toBe(200);
    await expect(fs.stat(path.join(tmpRoot, 'src', 'renamed.ts'))).rejects.toThrow();
    expect(mockProjectService.invalidateIndexCache).toHaveBeenCalled();
  });

  it('requires projects:write scope for mutations', async () => {
    const res = await invokeJson(app, 'PUT', '/api/v1/projects/proj-1/files/src/App.tsx', {
      headers: { 'x-api-key': 'good-key', 'x-api-scopes': 'projects:read' },
      body: { content: 'blocked' },
    });

    expect(res.status).toBe(403);
    await expect(fs.readFile(path.join(tmpRoot, 'src', 'App.tsx'), 'utf8')).resolves.toContain('return null');
  });

  it('rejects traversal and symlink escapes for write, delete, and rename', async () => {
    const writeTraversal = await invokeJson(app, 'PUT', '/api/v1/projects/proj-1/files/../outside.ts', {
      headers: { 'x-api-key': 'good-key' },
      body: { content: 'nope' },
    });
    expect(writeTraversal.status).toBe(403);

    const deleteEscape = await invokeJson(app, 'DELETE', '/api/v1/projects/proj-1/files/escape', {
      headers: { 'x-api-key': 'good-key' },
    });
    expect(deleteEscape.status).toBe(403);
    await expect(fs.readFile(outsideFile, 'utf8')).resolves.toBe('outside');

    const renameEscape = await invokeJson(app, 'PATCH', '/api/v1/projects/proj-1/files/rename', {
      headers: { 'x-api-key': 'good-key' },
      body: { oldPath: 'src/App.tsx', newPath: '../moved.ts' },
    });
    expect(renameEscape.status).toBe(403);
  });

  it('rejects binary extensions and create conflicts', async () => {
    const binary = await invokeJson(app, 'POST', '/api/v1/projects/proj-1/files', {
      headers: { 'x-api-key': 'good-key' },
      body: { path: 'public/logo.png', content: 'not really png' },
    });
    expect(binary.status).toBe(415);

    const conflict = await invokeJson(app, 'POST', '/api/v1/projects/proj-1/files', {
      headers: { 'x-api-key': 'good-key' },
      body: { path: 'src/App.tsx', content: 'duplicate' },
    });
    expect(conflict.status).toBe(409);
  });

  it('documents file mutation endpoints in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    expect(spec.paths['/api/v1/projects/{id}/files']?.post?.summary).toBe('Create a project text file');
    expect(spec.paths['/api/v1/projects/{id}/files/{filepath}']?.put?.summary).toBe('Write or replace a project text file');
    expect(spec.paths['/api/v1/projects/{id}/files/{filepath}']?.delete?.summary).toBe('Delete a project file or directory');
    expect(spec.paths['/api/v1/projects/{id}/files/rename']?.patch?.summary).toBe('Rename or move a project file');
  });
});
