/**
 * The agent docs tell scripts to open a private previewUrl with
 *   curl -c jar -b jar -L "$PREVIEW_URL"
 * because the one-time ?pt= token is swapped for a cookie on a redirect.
 * Prove that exact command against the real preview-host router over HTTPS
 * (the cookie is __Host-, Secure, SameSite=None, Partitioned), and that a
 * cookie-less client following the same redirect is refused.
 */
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mockConvexQuery = vi.hoisted(() => vi.fn());
const mockGetProject = vi.hoisted(() => vi.fn());
const mockServe = vi.hoisted(() => vi.fn());

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: vi.fn(),
}));
vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...args: any[]) => mockGetProject(...args) },
}));
vi.mock('../routes/projects.js', () => ({
  servePreviewForProject: (...args: any[]) => mockServe(...args),
  proxyPreviewNextAssetForProject: vi.fn(),
}));

import previewHostRoutes from '../routes/previewHost.js';
import { mintPreviewToken } from '../lib/previewAccess.js';

function hasTool(name: string, args: string[]) {
  try {
    execFileSync(name, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const toolsPresent = hasTool('curl', ['--version']) && hasTool('openssl', ['version']);
const HOST = 'p-a1b2c3d4.codebasepreview.app';

let dir = '';
let server: https.Server | null = null;
let port = 0;
const saved: Record<string, string | undefined> = {};

function curl(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile('curl', args, { cwd: dir, timeout: 15_000 }, (error: any, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

function previewUrl() {
  const { token } = mintPreviewToken('a1b2c3d4');
  return `https://${HOST}:${port}/preview/a1b2c3d4/?pt=${token}`;
}

// -k only because the test certificate is self-signed; --resolve points the
// real preview hostname at this server, so cookie host-matching is unchanged.
const transport = () => ['-sS', '-k', '--resolve', `${HOST}:${port}:127.0.0.1`, '-w', '\n%{http_code}'];

describe.skipIf(!toolsPresent)('private previewUrl opened by curl', () => {
  beforeAll(async () => {
    for (const key of ['PREVIEW_DOMAIN', 'PREVIEW_TOKEN_SECRET']) saved[key] = process.env[key];
    process.env.PREVIEW_DOMAIN = 'codebasepreview.app';
    process.env.PREVIEW_TOKEN_SECRET = 'test-preview-secret';

    dir = mkdtempSync(path.join(tmpdir(), 'preview-curl-'));
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', `/CN=${HOST}`,
      '-keyout', path.join(dir, 'key.pem'),
      '-out', path.join(dir, 'cert.pem'),
    ], { stdio: 'ignore' });

    const app = express();
    app.use(previewHostRoutes);
    server = https.createServer({
      key: readFileSync(path.join(dir, 'key.pem')),
      cert: readFileSync(path.join(dir, 'cert.pem')),
    }, app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as any).port;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (dir) rmSync(dir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  beforeEach(() => {
    rmSync(path.join(dir, 'jar'), { force: true });
    mockConvexQuery.mockReset().mockResolvedValue({ visibility: 'private' });
    mockGetProject.mockReset().mockResolvedValue({ id: 'a1b2c3d4', userId: 'owner@example.com', path: '/tmp/x' });
    mockServe.mockReset().mockImplementation((_req: any, res: any, { filePath }: any) => res.status(200).send(`served:${filePath || 'index'}`));
  });

  it('serves the preview to `curl -c jar -b jar -L`, and the jar keeps working without the token', async () => {
    const first = await curl([...transport(), '-c', 'jar', '-b', 'jar', '-L', previewUrl()]);

    expect(first.stderr).toBe('');
    expect(first.stdout.trim().split('\n').pop()).toBe('200');
    expect(first.stdout).toContain('served:index');

    const again = await curl([...transport(), '-b', 'jar', `https://${HOST}:${port}/preview/a1b2c3d4/about.html`]);
    expect(again.stdout.trim().split('\n').pop()).toBe('200');
    expect(again.stdout).toContain('served:about.html');
  });

  it('refuses a cookie-less client that follows the same redirect', async () => {
    const res = await curl([...transport(), '-L', previewUrl()]);

    expect(res.stdout.trim().split('\n').pop()).toBe('403');
    expect(res.stdout).toContain('<title>Private preview</title>');
    expect(mockServe).not.toHaveBeenCalled();
  });
});
