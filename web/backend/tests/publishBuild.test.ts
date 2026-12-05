import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, symlink, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const mocks = vi.hoisted(() => ({
  buildProject: vi.fn(),
  createWorkspace: vi.fn(),
  removeWorkspace: vi.fn(),
  loadScaffoldManifest: vi.fn(),
  resolveSecrets: vi.fn(),
}));

vi.mock('../services/buildSandbox.js', () => ({
  buildProject: mocks.buildProject,
  createIsolatedPublishWorkspace: mocks.createWorkspace,
  removeIsolatedPublishWorkspace: mocks.removeWorkspace,
  sanitizePublicBuildEnv: (value: Record<string, string>) => value,
}));
const scaffoldRoot = vi.hoisted(() => ({ dir: '' }));
vi.mock('../agent/scaffoldManifest.js', () => ({
  isKnownScaffoldId: (id: string) => ['scaffold-react', 'scaffold-game', 'scaffold-vanilla', 'scaffold-next'].includes(id),
  loadScaffoldManifest: mocks.loadScaffoldManifest,
  resolveScaffoldRoots: () => ({ scaffoldRoot: scaffoldRoot.dir, presetRoot: null }),
}));
vi.mock('../services/projectSecretsService.js', () => ({ resolveSecretsForSandbox: mocks.resolveSecrets }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { isStaticPublishPath, precheckCodebaseOutput, prepareCodebaseOutput } from '../services/publishBuild.js';

const temps: string[] = [];
async function tempDir(prefix = 'publish-build-test-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

async function writeTree(root: string, files: Record<string, string>) {
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), content);
  }
}

async function listTree(root: string, base = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(root, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await listTree(root, rel));
    else out.push(rel);
  }
  return out.sort();
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.resolveSecrets.mockResolvedValue({});
  mocks.removeWorkspace.mockImplementation(async (dir: string) => rm(dir, { recursive: true, force: true }));
});

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('isStaticPublishPath', () => {
  it.each([
    'index.html', 'about/index.html', 'styles/app.css', 'src/main.js', 'src/game.mjs', 'data/levels.json',
    'assets/hero.png', 'assets/photo.JPG', 'fonts/inter.woff2', 'audio/jump.mp3', 'audio/theme.ogg', 'video/intro.mp4',
    'wasm/physics.wasm', 'models/ship.glb', 'models/ship.gltf', 'robots.txt', 'sitemap.xml', 'site.webmanifest',
    'favicon.ico', 'icon.svg', '.well-known/farcaster.json',
  ])('ships %s', (rel) => {
    expect(isStaticPublishPath(rel)).toBe(true);
  });

  it.each([
    'package.json', 'package-lock.json', 'README.md', 'DESIGN.md', 'ART.md', '.codebase/scaffold-manifest.json',
    '.env', '.env.production', 'node_modules/x/index.js', 'tests/app.test.js', 'src/app.test.js', 'src/app.spec.mjs',
    '__tests__/a.js', 'server/index.js', 'backend/api.js', 'vite.config.js', 'tailwind.config.mjs', 'tsconfig.json',
    'jsconfig.json', '.gitignore', '.github/workflows/ci.json', 'src/.hidden.js', 'LICENSE', 'types/globals.d.ts',
    'server.ts', 'notes.txt.bak',
  ])('withholds %s', (rel) => {
    expect(isStaticPublishPath(rel)).toBe(false);
  });
});

describe('prepareCodebaseOutput — static scaffolds', () => {
  it('stages only the allowlisted site files from the project', async () => {
    const projectDir = await tempDir();
    await writeTree(projectDir, {
      'index.html': '<h1>Game</h1>',
      'src/main.js': 'start()',
      'assets/sprite.png': 'png',
      '.well-known/farcaster.json': '{}',
      'package.json': '{}',
      'DESIGN.md': '# design',
      'server/index.js': 'listen()',
      '.env': 'SECRET=1',
      '.codebase/scaffold-manifest.json': '{}',
      'vite.config.js': 'export default {}',
    });
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: null, buildOutput: null });

    const staged = await prepareCodebaseOutput({ project: { scaffoldId: 'scaffold-game' }, projectId: 'p1', projectDir });

    expect(staged.refusal).toBeUndefined();
    expect(path.basename(staged.workspace)).toMatch(/^codebase-publish-/);
    expect(staged.publishRoot).toBe(staged.workspace);
    expect(await listTree(staged.publishRoot)).toEqual([
      '.well-known/farcaster.json', 'assets/sprite.png', 'index.html', 'src/main.js',
    ]);
    expect(mocks.buildProject).not.toHaveBeenCalled();
    temps.push(staged.workspace);
  });

  it('never follows a symlink out of the project', async () => {
    const outside = await tempDir();
    await writeTree(outside, { 'secret.json': '{"k":1}' });
    const projectDir = await tempDir();
    await writeTree(projectDir, { 'index.html': '<h1>x</h1>' });
    await symlink(path.join(outside, 'secret.json'), path.join(projectDir, 'data.json'));
    await symlink(outside, path.join(projectDir, 'linked'));
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: null });

    const staged = await prepareCodebaseOutput({ project: { scaffoldId: 'scaffold-vanilla' }, projectId: 'p1', projectDir });
    temps.push(staged.workspace);

    expect(await listTree(staged.publishRoot)).toEqual(['index.html']);
  });

  it('refuses a static project with no index.html', async () => {
    const projectDir = await tempDir();
    await writeTree(projectDir, { 'src/main.js': 'x' });
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: null });

    const staged = await prepareCodebaseOutput({ project: { scaffoldId: 'scaffold-vanilla' }, projectId: 'p1', projectDir });

    expect(staged.refusal).toMatchObject({ status: 400, body: { code: 'NO_PUBLISHABLE_OUTPUT' } });
    expect(mocks.removeWorkspace).toHaveBeenCalled();
  });
});

describe('prepareCodebaseOutput — built scaffolds', () => {
  async function workspaceWith(files: Record<string, string>) {
    const workspace = await tempDir('codebase-publish-');
    await writeTree(workspace, files);
    mocks.createWorkspace.mockResolvedValue(workspace);
    return workspace;
  }

  it('runs a fresh production build in an isolated copy and publishes the manifest output', async () => {
    const workspace = await workspaceWith({ 'src/main.tsx': 'x' });
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: 'npm run build', buildOutput: 'dist' });
    mocks.resolveSecrets.mockResolvedValue({ VITE_API_URL: 'https://api.example' });
    mocks.buildProject.mockImplementation(async (dir: string) => {
      await writeTree(dir, { 'dist/index.html': '<div id=root>', 'dist/assets/app.js': 'x' });
      return { success: true };
    });

    const staged = await prepareCodebaseOutput({ project: { scaffoldId: 'scaffold-react' }, projectId: 'p1', projectDir: '/projects/p1' });

    expect(mocks.createWorkspace).toHaveBeenCalledWith('/projects/p1');
    expect(mocks.buildProject).toHaveBeenCalledWith(workspace, expect.objectContaining({
      forceProductionBuild: true,
      buildEnv: { VITE_API_URL: 'https://api.example' },
    }));
    expect(staged).toEqual({ workspace, publishRoot: path.join(workspace, 'dist'), checklistDir: workspace });
  });

  it('fails the publish with the build error instead of publishing a stale dist', async () => {
    await workspaceWith({ 'dist/index.html': 'stale' });
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: 'npm run build', buildOutput: 'dist' });
    mocks.buildProject.mockResolvedValue({ success: false, error: 'src/App.tsx(3,1): error TS2304' });

    const staged = await prepareCodebaseOutput({ project: { scaffoldId: 'scaffold-react' }, projectId: 'p1', projectDir: '/projects/p1' });

    expect(staged.refusal).toMatchObject({
      status: 400,
      body: { code: 'BUILD_FAILED', error: expect.stringMatching(/production build failed/i), buildError: expect.stringContaining('TS2304') },
    });
    expect(mocks.removeWorkspace).toHaveBeenCalled();
  });

  it('refuses a build that produced no index.html in its output', async () => {
    await workspaceWith({});
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: 'npm run build', buildOutput: 'dist' });
    mocks.buildProject.mockResolvedValue({ success: true });

    const staged = await prepareCodebaseOutput({ project: { scaffoldId: 'scaffold-react' }, projectId: 'p1', projectDir: '/projects/p1' });

    expect(staged.refusal).toMatchObject({ status: 400, body: { code: 'NO_PUBLISHABLE_OUTPUT' } });
  });

  it('builds a project of unknown scaffold when its package.json has a build script', async () => {
    const projectDir = await tempDir();
    await writeTree(projectDir, { 'package.json': JSON.stringify({ scripts: { build: 'vite build' } }) });
    const workspace = await workspaceWith({});
    mocks.buildProject.mockImplementation(async (dir: string) => {
      await writeTree(dir, { 'build/index.html': '<h1>x</h1>' });
      return { success: true };
    });

    const staged = await prepareCodebaseOutput({ project: {}, projectId: 'p1', projectDir });

    expect(mocks.loadScaffoldManifest).not.toHaveBeenCalled();
    expect(staged.publishRoot).toBe(path.join(workspace, 'build'));
    expect((await stat(path.join(staged.publishRoot, 'index.html'))).isFile()).toBe(true);
  });
});

describe('prepareCodebaseOutput — Next.js', () => {
  const NEXT_MANIFEST = { buildCommand: 'npm run build', buildOutput: 'out', projectType: 'nextjs' };

  it('refuses an app that uses server features, naming each file, before building', async () => {
    const projectDir = await tempDir();
    await writeTree(projectDir, {
      'package.json': JSON.stringify({ dependencies: { next: '15.0.0' } }),
      'app/page.tsx': 'export default function Page() { return null }',
      'app/api/hello/route.ts': 'export async function GET(request: Request) { return Response.json({}) }',
      'app/actions.ts': '"use server"\nexport async function save() {}',
      'app/account/page.tsx': 'import { cookies } from "next/headers"\nexport default async function A() { return null }',
      'middleware.ts': 'export function middleware() {}',
      'node_modules/next/dist/server/route.ts': 'ignored',
    });
    mocks.loadScaffoldManifest.mockResolvedValue(NEXT_MANIFEST);

    const staged = await prepareCodebaseOutput({ project: { scaffoldId: 'scaffold-next' }, projectId: 'p1', projectDir });

    expect(staged.refusal.status).toBe(422);
    expect(staged.refusal.body.code).toBe('NEXT_SERVER_FEATURES');
    expect(staged.refusal.body.error).toMatch(/^This Next\.js app uses server features \(.+\) and cannot be published as a static site yet/);
    expect(staged.refusal.body.files).toEqual([
      { file: 'app/account/page.tsx', feature: 'next/headers' },
      { file: 'app/actions.ts', feature: 'server action' },
      { file: 'app/api/hello/route.ts', feature: 'route handler' },
      { file: 'middleware.ts', feature: 'middleware' },
    ]);
    expect(mocks.createWorkspace).not.toHaveBeenCalled();
    expect(mocks.buildProject).not.toHaveBeenCalled();
  });

  it('builds a static Next app with the scaffold\'s own next.config and publishes out/', async () => {
    const projectDir = await tempDir();
    await writeTree(projectDir, { 'app/page.tsx': 'export default function Page() { return null }' });
    scaffoldRoot.dir = await tempDir();
    await writeTree(scaffoldRoot.dir, { 'next.config.ts': 'export default { output: "export" }' });
    const workspace = await tempDir('codebase-publish-');
    await writeTree(workspace, { 'next.config.ts': 'export default {}', 'app/page.tsx': 'x' });
    mocks.createWorkspace.mockResolvedValue(workspace);
    mocks.loadScaffoldManifest.mockResolvedValue(NEXT_MANIFEST);
    mocks.buildProject.mockImplementation(async (dir: string) => {
      await writeTree(dir, { 'out/index.html': '<h1>x</h1>' });
      return { success: true };
    });

    const staged = await prepareCodebaseOutput({ project: { scaffoldId: 'scaffold-next' }, projectId: 'p1', projectDir });

    expect(staged.publishRoot).toBe(path.join(workspace, 'out'));
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(path.join(workspace, 'next.config.ts'), 'utf-8')).toBe('export default { output: "export" }');
  });
});

describe('precheckCodebaseOutput', () => {
  it('refuses a static site with no root index.html without staging anything', async () => {
    const projectDir = await tempDir();
    await writeTree(projectDir, { 'pages/about.html': '<h1>About</h1>' });
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: null });

    const checked = await precheckCodebaseOutput({ project: { scaffoldId: 'scaffold-vanilla' }, projectDir });

    expect(checked?.refusal).toMatchObject({ status: 400, body: { code: 'NO_PUBLISHABLE_OUTPUT' } });
  });

  it('passes a static site with an index.html', async () => {
    const projectDir = await tempDir();
    await writeTree(projectDir, { 'index.html': '<h1>Hi</h1>' });
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: null });
    expect(await precheckCodebaseOutput({ project: { scaffoldId: 'scaffold-vanilla' }, projectDir })).toBeNull();
  });

  it('refuses a Next app that needs a server before any build', async () => {
    const projectDir = await tempDir();
    await writeTree(projectDir, { 'app/api/x/route.ts': 'export async function GET() {}' });
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: 'npm run build', buildOutput: 'out', projectType: 'nextjs' });

    const checked = await precheckCodebaseOutput({ project: { scaffoldId: 'scaffold-next' }, projectDir });

    expect(checked?.refusal).toMatchObject({ status: 422, body: { code: 'NEXT_SERVER_FEATURES', files: [{ file: 'app/api/x/route.ts', feature: 'route handler' }] } });
    expect(mocks.buildProject).not.toHaveBeenCalled();
  });

  it('leaves a buildable project to the background build', async () => {
    const projectDir = await tempDir();
    mocks.loadScaffoldManifest.mockResolvedValue({ buildCommand: 'npm run build', buildOutput: 'dist', projectType: 'react' });
    expect(await precheckCodebaseOutput({ project: { scaffoldId: 'scaffold-react' }, projectDir })).toBeNull();
    expect(mocks.createWorkspace).not.toHaveBeenCalled();
  });
});
