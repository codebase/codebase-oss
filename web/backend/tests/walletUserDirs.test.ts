/**
 * Wallet accounts (`x402:0x…`) must get a project folder Docker can bind-mount.
 * Production 2026-10-05: every dependency install for a wallet account failed
 * with `invalid mode: /build` because `-v <dir with ':'>:/build` misparses.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const storage = vi.hoisted(() => ({ objects: new Map<string, Buffer>() }));
vi.mock('../lib/storage.js', () => ({
  listObjects: vi.fn(async (prefix: string) => [...storage.objects.keys()].filter((k) => k.startsWith(prefix))),
  getObject: vi.fn(async (key: string) => storage.objects.get(key)),
}));

// @ts-ignore — JS module
import { ProjectService } from '../services/projectService.js';
// @ts-ignore — JS module
import { userDirName } from '../lib/projectPaths.js';
// @ts-ignore — JS module
import { writeMetadata } from '../lib/metadata.js';
// @ts-ignore — JS module
import { ownedProjectDir } from '../routes/sessions.js';
// @ts-ignore — JS module
import { isOwnProjectPath } from '../services/galleryService.js';
// @ts-ignore — JS module
import { buildAgentShellDockerArgs } from '../agent/agentShellSandbox.js';

const WALLET = 'x402:0xfc14c71745859356d23989282fbd24d9fc61c34b';
const SAFE = userDirName(WALLET);

let base: string;
let service: any;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'wallet-dirs-'));
  service = new ProjectService();
  service.baseOutputDir = base;
  storage.objects.clear();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(base, { recursive: true, force: true });
});

async function seedLegacyProject(name = 'coin-flip-1234abcd') {
  const dir = path.join(base, WALLET, name);
  fs.mkdirSync(dir, { recursive: true });
  await writeMetadata(dir, { id: '1234abcd', sessionId: 'sess-w', userId: WALLET, fullName: name, createdAt: new Date().toISOString() });
  return dir;
}

describe('project folders for wallet accounts', () => {
  it('creates new wallet projects under a colon-free folder and keeps the raw owner id', async () => {
    const project = await service.createProject('Build a coin flip game', 'sess-1', WALLET);
    expect(project.path.startsWith(path.join(base, SAFE) + path.sep)).toBe(true);
    expect(path.relative(base, project.path)).not.toContain(':');
    expect(project.userId).toBe(WALLET);
  });

  it('keeps email-owned projects exactly where they were', async () => {
    const project = await service.createProject('Build a todo app', 'sess-2', 'alice@example.com');
    expect(path.dirname(project.path)).toBe(path.join(base, 'alice@example.com'));
  });

  it('lazily migrates a legacy wallet folder when the owner lists projects', async () => {
    await seedLegacyProject();
    const projects = await service.listProjects(WALLET);
    expect(projects).toHaveLength(1);
    expect(projects[0].path).toBe(path.join(base, SAFE, 'coin-flip-1234abcd'));
    expect(fs.existsSync(path.join(base, WALLET))).toBe(false);
  });

  it('resolves stored legacy project paths onto the migrated folder', async () => {
    await seedLegacyProject();
    const expected = path.join(base, SAFE, 'coin-flip-1234abcd');
    expect(service.toAbsolutePath(`${WALLET}/coin-flip-1234abcd`)).toBe(expected);
    expect(fs.existsSync(expected)).toBe(true);
    expect(service.toRelativePath(path.join(base, WALLET, 'coin-flip-1234abcd')))
      .toBe(`${SAFE}/coin-flip-1234abcd`);
  });

  it('restores a storage-backed wallet project whose row still names the legacy folder', async () => {
    storage.objects.set(`${WALLET}/coin-flip-1234abcd/index.html`, Buffer.from('<h1>coin</h1>'));
    storage.objects.set(`${WALLET}/coin-flip-1234abcd/.codebase-metadata.json`, Buffer.from(JSON.stringify({ id: '1234abcd' })));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const restored = await service.hydrateProjectFromStorage({
      userId: WALLET, projectId: '1234abcd', projectDir: `${WALLET}/coin-flip-1234abcd`,
    });
    expect(restored?.path).toBe(path.join(base, SAFE, 'coin-flip-1234abcd'));
    expect(fs.readFileSync(path.join(restored.path, 'index.html'), 'utf8')).toBe('<h1>coin</h1>');
    expect(await service.hydrateProjectFromStorage({
      userId: 'mallory@example.com', projectId: '1234abcd', projectDir: `${WALLET}/coin-flip-1234abcd`,
    })).toBeNull();
  });
});

describe('ownership checks for wallet accounts', () => {
  it('session delete scope accepts the owner and refuses everyone else', () => {
    const own = path.join(base, SAFE, 'app-1');
    expect(ownedProjectDir(WALLET, own, base)).toBe(own);
    expect(ownedProjectDir('x402:0x0000000000000000000000000000000000000000', own, base)).toBeNull();
    expect(ownedProjectDir('alice@example.com', own, base)).toBeNull();
  });

  it('gallery publish accepts the owner folder (migrated or legacy) and refuses others', () => {
    expect(isOwnProjectPath(WALLET, path.join(base, SAFE, 'app-1'), base)).toBe(true);
    expect(isOwnProjectPath(WALLET, path.join(base, WALLET, 'app-1'), base)).toBe(true);
    expect(isOwnProjectPath(WALLET, path.join(base, 'alice@example.com', 'app-1'), base)).toBe(false);
    expect(isOwnProjectPath('alice@example.com', path.join(base, SAFE, 'app-1'), base)).toBe(false);
    expect(isOwnProjectPath('alice@example.com', path.join(base, 'alice@example.com', 'app-1'), base)).toBe(true);
  });
});

describe('agent shell sandbox mount for wallet projects', () => {
  it('bind-mounts the colon-free folder', async () => {
    const project = await service.createProject('Build a coin flip game', 'sess-3', WALLET);
    const args = buildAgentShellDockerArgs({ projectRoot: project.path, command: 'ls', containerName: 'codebase-shell-a' });
    const mount = args[args.indexOf('-v') + 1];
    expect(mount.endsWith(':/build')).toBe(true);
    expect(mount.slice(0, -':/build'.length)).not.toContain(':');
  });

  it('refuses a host path Docker would misparse instead of letting -v split it', () => {
    const legacy = path.join(base, WALLET, 'app');
    fs.mkdirSync(legacy, { recursive: true });
    expect(() => buildAgentShellDockerArgs({ projectRoot: legacy, command: 'ls' })).toThrow(/Refusing to mount/);
  });
});
