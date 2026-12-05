import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

const mockGetProject = vi.fn();

vi.mock('../services/projectService.js', () => ({
  SCAFFOLD_TO_TYPE: {
    'scaffold-react': 'built-frontend',
    'scaffold-vanilla': 'static',
    'scaffold-next': 'nextjs',
  },
  projectTypeForScaffold: () => 'built-frontend',
  projectService: {
    getProject: (...args: any[]) => mockGetProject(...args),
    projectsMetadata: new Map(),
  },
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  isConvexAvailable: () => false,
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

process.env.GATEWAY_API_KEY = 'unit-test-gateway-key';

import v1Projects from '../routes/v1/projects.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';

let tmpRoot = '';
let outsideFile = '';
let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-export-'));
  await fs.mkdir(path.join(tmpRoot, 'src'), { recursive: true });
  await fs.mkdir(path.join(tmpRoot, 'node_modules', 'ignored'), { recursive: true });
  await fs.mkdir(path.join(tmpRoot, '.git'), { recursive: true });
  await fs.writeFile(path.join(tmpRoot, 'src', 'App.tsx'), 'export default function App() { return <h1>Hi</h1>; }\n');
  await fs.writeFile(path.join(tmpRoot, 'package.json'), '{"scripts":{"build":"vite"}}\n');
  await fs.writeFile(path.join(tmpRoot, 'AGENTS.md'), 'internal instructions');
  await fs.writeFile(path.join(tmpRoot, 'node_modules', 'ignored', 'index.js'), 'ignore me');
  await fs.writeFile(path.join(tmpRoot, '.git', 'config'), 'ignore me');
  outsideFile = path.join(os.tmpdir(), `codebase-export-outside-${Date.now()}.txt`);
  await fs.writeFile(outsideFile, 'outside');
  await fs.symlink(outsideFile, path.join(tmpRoot, 'escape'));

  const app = express();
  app.use(v1Projects);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

beforeEach(() => {
  mockGetProject.mockReset();
  mockGetProject.mockResolvedValue({
    id: 'proj-1',
    uuid: 'uuid-1',
    userId: 'admin',
    name: 'Launch App',
    path: tmpRoot,
    projectDir: tmpRoot,
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(tmpRoot, { recursive: true, force: true });
  await fs.rm(outsideFile, { force: true });
});

describe('v1 project export endpoint', () => {
  it('streams a scoped ZIP archive for authenticated project owners', async () => {
    const res = await fetch(`${baseUrl}/api/v1/projects/proj-1/export`, {
      headers: { 'X-API-Key': 'unit-test-gateway-key' },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/zip');
    expect(res.headers.get('content-disposition')).toContain('launch-app.zip');
    expect(res.headers.get('cache-control')).toContain('no-store');

    const zip = new AdmZip(Buffer.from(await res.arrayBuffer()));
    const names = zip.getEntries().map((entry) => entry.entryName).sort();
    expect(names).toContain('package.json');
    expect(names).toContain('src/App.tsx');
    expect(names).not.toContain('AGENTS.md');
    expect(names.some((name) => name.startsWith('node_modules/'))).toBe(false);
    expect(names.some((name) => name.startsWith('.git/'))).toBe(false);
    expect(names).not.toContain('escape');
    expect(zip.readAsText('src/App.tsx')).toContain('<h1>Hi</h1>');
  });

  it('returns 404 when the project cannot be found', async () => {
    mockGetProject.mockResolvedValueOnce(null);

    const res = await fetch(`${baseUrl}/api/v1/projects/proj-1/export`, {
      headers: { 'X-API-Key': 'unit-test-gateway-key' },
    });

    expect(res.status).toBe(404);
  });

  it('documents GET /api/v1/projects/{id}/export in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    const operation = spec.paths['/api/v1/projects/{id}/export']?.get;
    expect(operation.summary).toBe('Download project source archive');
    expect(operation.responses['200'].content['application/zip'].schema.format).toBe('binary');
  });
});
