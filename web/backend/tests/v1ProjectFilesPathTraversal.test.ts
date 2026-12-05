/**
 * v1 project-files API — path traversal & symlink defense.
 *
 * Audit M3: GET /api/v1/projects/:id/files/* used to take its path
 * segment, join it with the project root, and read. An attacker who
 * controlled either the URL segment or the project tree could escape
 * with `../`, encoded traversal, or — more sneakily — a symlink
 * planted inside the project pointing to /etc/passwd. The fix adds
 * fs.realpath on both root and target so symlinks resolve and the
 * boundary check sees the real destination.
 *
 * This test exercises a real filesystem so the realpath resolution
 * actually runs. Without the realpath check, the symlink case below
 * would silently leak /etc/hosts contents.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const mockGetProject = vi.fn();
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
  projectService: { getProject: (...args: any[]) => mockGetProject(...args) },
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: <T>(_ctx: unknown, fn: () => T): T => fn(),
}));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  isConvexAvailable: () => false,
}));
vi.mock('../../convex/_generated/api.js', () => ({
  api: new Proxy({}, { get: () => new Proxy({}, { get: () => null }) }),
  internal: new Proxy({}, { get: () => new Proxy({}, { get: () => null }) }),
}));

// Static-key fastpath in requireApiKey trusts GATEWAY_API_KEY before
// going to Convex, so the test never needs the real key store.
process.env.GATEWAY_API_KEY = 'unit-test-gateway-key';

import v1Projects from '../routes/v1/projects.js';

let tmpRoot = '';
let outsideFile = '';
let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-pathtrav-'));
  // legit file inside the project
  await fs.writeFile(path.join(tmpRoot, 'legit.txt'), 'allowed contents');
  await fs.mkdir(path.join(tmpRoot, 'src'), { recursive: true });
  await fs.writeFile(path.join(tmpRoot, 'src', 'app.js'), 'inner allowed');
  // bad: a symlink planted inside the project pointing OUTSIDE
  outsideFile = path.join(os.tmpdir(), `codebase-pathtrav-outside-${Date.now()}.txt`);
  await fs.writeFile(outsideFile, 'SHOULD NOT LEAK');
  await fs.symlink(outsideFile, path.join(tmpRoot, 'escape'));
  // bad: a symlink to /etc/hosts (always-present absolute path)
  try { await fs.symlink('/etc/hosts', path.join(tmpRoot, 'hosts-leak')); } catch { /* ok if it can't */ }

  const app = express();
  app.use(express.json());
  app.use(v1Projects);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  mockGetProject.mockImplementation(async (id: string) =>
    id === 'p1' ? { _id: 'p1', userId: 'admin', path: tmpRoot, projectDir: tmpRoot } : null,
  );
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try { await fs.rm(tmpRoot, { recursive: true, force: true }); } catch { /* best-effort */ }
  try { await fs.unlink(outsideFile); } catch { /* best-effort */ }
});

async function fetchFile(filePath: string): Promise<{ status: number; text: string }> {
  const url = `${baseUrl}/api/v1/projects/p1/files/${filePath}`;
  const res = await fetch(url, { headers: { 'X-API-Key': 'unit-test-gateway-key' } });
  return { status: res.status, text: await res.text() };
}

async function listFiles(subdir: string): Promise<{ status: number; text: string }> {
  const url = `${baseUrl}/api/v1/projects/p1/files?path=${encodeURIComponent(subdir)}`;
  const res = await fetch(url, { headers: { 'X-API-Key': 'unit-test-gateway-key' } });
  return { status: res.status, text: await res.text() };
}

async function putFile(filePath: string, content: string): Promise<{ status: number; text: string }> {
  const url = `${baseUrl}/api/v1/projects/p1/files/${filePath}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'X-API-Key': 'unit-test-gateway-key', 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
  return { status: res.status, text: await res.text() };
}

describe('v1 project-files API — path traversal & symlink defense', () => {
  it('allows writing a legit file (confirms the test key has write scope)', async () => {
    const r = await putFile('written.txt', 'hello');
    expect(r.status).toBe(200);
  });

  it('refuses to overwrite a symlink that escapes the project', async () => {
    const before = await fs.readFile(outsideFile, 'utf-8');
    const r = await putFile('escape', 'PWNED');
    expect(r.status).toBe(403);
    // the file outside the project must be untouched
    expect(await fs.readFile(outsideFile, 'utf-8')).toBe(before);
  });

  it('serves a legit file inside the project root', async () => {
    const r = await fetchFile('legit.txt');
    expect(r.status).toBe(200);
    expect(r.text).toBe('allowed contents');
  });

  it('serves a nested legit file', async () => {
    const r = await fetchFile('src/app.js');
    expect(r.status).toBe(200);
    expect(r.text).toBe('inner allowed');
  });

  it('rejects a symlink pointing to a file OUTSIDE the project root', async () => {
    const r = await fetchFile('escape');
    expect(r.status).toBe(403);
    expect(r.text).not.toContain('SHOULD NOT LEAK');
  });

  it('rejects a symlink to /etc/hosts (or 403/404 — never 200 with hosts contents)', async () => {
    const r = await fetchFile('hosts-leak');
    // Either the symlink wasn't created (some sandboxes deny that), in
    // which case 404; or the realpath check fired, 403. The contract
    // we care about is: never 200 with /etc/hosts contents leaking.
    expect([403, 404]).toContain(r.status);
    expect(r.text).not.toMatch(/localhost/i);
  });

  it('rejects classic `..` traversal', async () => {
    const r = await fetchFile('../outside.txt');
    expect([403, 404]).toContain(r.status);
  });

  it('returns 404 (not 500) for a missing file inside the project', async () => {
    const r = await fetchFile('does-not-exist.txt');
    expect(r.status).toBe(404);
  });

  it('rejects traversal through the directory listing query', async () => {
    const r = await listFiles('..');
    expect(r.status).toBe(403);
    expect(r.text).not.toMatch(/codebase-pathtrav-outside/i);
  });
});
