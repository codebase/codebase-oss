import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// @ts-expect-error — plain JS module
import {
  ensurePreviewRunning,
  isNextJsProject,
  resetPreviewRestartState,
} from '../services/processManager.js';

const tempDirs: string[] = [];

async function createProjectDir(manifest?: Record<string, unknown>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'codebase-preview-ensure-'));
  tempDirs.push(dir);
  if (manifest) {
    await mkdir(path.join(dir, '.codebase'), { recursive: true });
    await writeFile(
      path.join(dir, '.codebase', 'scaffold-manifest.json'),
      JSON.stringify(manifest),
    );
  }
  return dir;
}

afterEach(async () => {
  resetPreviewRestartState();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('ensurePreviewRunning', () => {
  it('returns the current port when the preview process is already running', async () => {
    const startServerFn = vi.fn();

    const result = await ensurePreviewRunning({
      projectId: 'project-1',
      projectDir: await createProjectDir(),
      scaffoldId: 'scaffold-next',
      getRunningPortFn: vi.fn(() => 9123),
      startServerFn,
    });

    expect(result).toMatchObject({ ok: true, restarted: false, port: 9123 });
    expect(startServerFn).not.toHaveBeenCalled();
  });

  it('restarts a missing preview server from the canonical scaffold manifest', async () => {
    const projectDir = await createProjectDir();
    const startServerFn = vi.fn(async () => 9444);
    const allocatePortFn = vi.fn(() => 9444);

    const result = await ensurePreviewRunning({
      projectId: 'project-1',
      projectDir,
      scaffoldId: 'scaffold-next',
      getRunningPortFn: vi.fn(() => null),
      allocatePortFn,
      startServerFn,
      now: () => 1_000,
    });

    expect(result).toMatchObject({
      ok: true,
      restarted: true,
      needed: true,
      port: 9444,
      scaffoldId: 'scaffold-next',
    });
    expect(startServerFn).toHaveBeenCalledWith(
      'project-1',
      projectDir,
      9444,
      expect.objectContaining({
        manifest: expect.objectContaining({
          scaffoldId: 'scaffold-next',
          previewCommand: expect.stringContaining('npm run dev'),
        }),
      }),
    );
  });

  it('reinstalls dependencies of a pruned project before starting its preview', async () => {
    const projectDir = await createProjectDir();
    // Source survived the nightly prune; node_modules did not.
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
      name: 'returning-user', dependencies: { react: '^19.0.0' },
    }));
    const order: string[] = [];
    const installDependenciesFn = vi.fn(async () => { order.push('install'); return { success: true }; });
    const startServerFn = vi.fn(async () => { order.push('start'); return 9460; });
    const onProgress = vi.fn();

    const result = await ensurePreviewRunning({
      projectId: 'project-pruned',
      projectDir,
      scaffoldId: 'scaffold-next',
      getRunningPortFn: vi.fn(() => null),
      allocatePortFn: vi.fn(() => 9460),
      startServerFn,
      installDependenciesFn,
      onProgress,
      now: () => 1_000,
    });

    expect(result).toMatchObject({ ok: true, restarted: true, port: 9460 });
    expect(order).toEqual(['install', 'start']);
    expect(installDependenciesFn).toHaveBeenCalledWith(projectDir, expect.objectContaining({ scaffoldId: 'scaffold-next' }));
    expect(onProgress).toHaveBeenCalledWith('Reinstalling dependencies…');
  });

  it('does not start the preview when the reinstall fails', async () => {
    const projectDir = await createProjectDir();
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' } }));
    const startServerFn = vi.fn();

    const result = await ensurePreviewRunning({
      projectId: 'project-pruned-fail',
      projectDir,
      scaffoldId: 'scaffold-next',
      getRunningPortFn: vi.fn(() => null),
      allocatePortFn: vi.fn(() => 9461),
      startServerFn,
      installDependenciesFn: vi.fn(async () => ({ success: false, error: 'registry unreachable' })),
      onProgress: vi.fn(),
      now: () => 1_000,
    });

    expect(result).toMatchObject({ ok: false, reason: 'install-failed', error: 'registry unreachable' });
    expect(startServerFn).not.toHaveBeenCalled();
  });

  it('uses a cloned manifest scaffoldId only to select the canonical command', async () => {
    const projectDir = await createProjectDir({
      scaffoldId: 'scaffold-react',
      previewCommand: 'evil-command-from-project-manifest',
    });
    const startServerFn = vi.fn(async () => 9555);

    await ensurePreviewRunning({
      projectId: 'project-2',
      projectDir,
      getRunningPortFn: vi.fn(() => null),
      allocatePortFn: vi.fn(() => 9555),
      startServerFn,
      now: () => 1_000,
    });

    const manifest = startServerFn.mock.calls[0][3].manifest;
    expect(manifest.scaffoldId).toBe('scaffold-react');
    expect(manifest.previewCommand).toContain('npm run dev');
    expect(manifest.previewCommand).not.toBe('evil-command-from-project-manifest');
  });

  it('serves completed static output instead of restarting the scaffold dev server', async () => {
    const projectDir = await createProjectDir();
    await mkdir(path.join(projectDir, 'dist'), { recursive: true });
    await writeFile(path.join(projectDir, 'dist', 'index.html'), '<main>ready</main>');
    const startServerFn = vi.fn(async () => 9556);

    const result = await ensurePreviewRunning({
      projectId: 'project-static-build',
      projectDir,
      scaffoldId: 'scaffold-react',
      getRunningPortFn: vi.fn(() => null),
      allocatePortFn: vi.fn(() => 9556),
      startServerFn,
      now: () => 1_000,
    });

    expect(result).toMatchObject({ ok: true, port: 9556, previewMode: 'static' });
    expect(startServerFn).toHaveBeenCalledWith(
      'project-static-build',
      projectDir,
      9556,
      { staticServe: true, staticServeRoot: 'dist' },
    );
  });

  it('does not restart when there is no trusted scaffold preview command', async () => {
    const projectDir = await createProjectDir({
      previewCommand: 'npm run dev',
    });
    const startServerFn = vi.fn();

    const result = await ensurePreviewRunning({
      projectId: 'project-3',
      projectDir,
      getRunningPortFn: vi.fn(() => null),
      startServerFn,
    });

    expect(result).toMatchObject({
      ok: false,
      restarted: false,
      needed: false,
      reason: 'no-preview-command',
    });
    expect(startServerFn).not.toHaveBeenCalled();
  });

  it('rejects untrusted scaffold ids from cloned project manifests', async () => {
    const projectDir = await createProjectDir({
      scaffoldId: '../scaffold-next',
      previewCommand: 'npm run dev',
    });
    const startServerFn = vi.fn();

    const result = await ensurePreviewRunning({
      projectId: 'project-untrusted',
      projectDir,
      getRunningPortFn: vi.fn(() => null),
      startServerFn,
    });

    expect(result).toMatchObject({
      ok: false,
      restarted: false,
      needed: false,
      reason: 'no-preview-command',
    });
    expect(startServerFn).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent restart attempts for one project', async () => {
    const projectDir = await createProjectDir();
    let resolveStart: (port: number) => void = () => {};
    const startServerFn = vi.fn(
      () => new Promise<number>((resolve) => {
        resolveStart = resolve;
      }),
    );

    const first = ensurePreviewRunning({
      projectId: 'project-concurrent',
      projectDir,
      scaffoldId: 'scaffold-next',
      getRunningPortFn: vi.fn(() => null),
      allocatePortFn: vi.fn(() => 9777),
      startServerFn,
      now: () => 1_000,
    });
    const second = ensurePreviewRunning({
      projectId: 'project-concurrent',
      projectDir,
      scaffoldId: 'scaffold-next',
      getRunningPortFn: vi.fn(() => null),
      allocatePortFn: vi.fn(() => 9888),
      startServerFn,
      now: () => 1_000,
    });

    await vi.waitFor(() => expect(startServerFn).toHaveBeenCalledTimes(1));
    resolveStart(9777);
    const results = await Promise.all([first, second]);

    expect(results[0]).toMatchObject({ ok: true, restarted: true, port: 9777 });
    expect(results[1]).toMatchObject({ ok: true, restarted: true, port: 9777 });
    expect(startServerFn).toHaveBeenCalledTimes(1);
  });

  it('reuses a baseline preview start already in flight', async () => {
    const allocatePortFn = vi.fn(() => 9888);
    const startServerFn = vi.fn();

    const result = await ensurePreviewRunning({
      projectId: 'project-baseline-starting',
      projectDir: await createProjectDir(),
      scaffoldId: 'scaffold-next',
      getRunningPortFn: vi.fn(() => null),
      getStartingServerFn: vi.fn(() => Promise.resolve(9777)),
      allocatePortFn,
      startServerFn,
    });

    expect(result).toMatchObject({
      ok: true,
      restarted: false,
      needed: true,
      port: 9777,
    });
    expect(allocatePortFn).not.toHaveBeenCalled();
    expect(startServerFn).not.toHaveBeenCalled();
  });

  it('caps repeated restart attempts in the same window', async () => {
    const projectDir = await createProjectDir();
    const startServerFn = vi.fn(async () => {
      throw new Error('dev server crashed');
    });

    const base = {
      projectId: 'project-4',
      projectDir,
      scaffoldId: 'scaffold-next',
      getRunningPortFn: vi.fn(() => null),
      allocatePortFn: vi.fn(() => 9666),
      startServerFn,
      now: () => 1_000,
      maxAttempts: 2,
    };

    expect((await ensurePreviewRunning(base)).reason).toBe('start-failed');
    expect((await ensurePreviewRunning(base)).reason).toBe('start-failed');
    expect(await ensurePreviewRunning(base)).toMatchObject({
      ok: false,
      restarted: false,
      needed: true,
      reason: 'restart-cap',
    });
    expect(startServerFn).toHaveBeenCalledTimes(2);
  });
});

describe('isNextJsProject', () => {
  it('detects Next in a manifest preview workspace', async () => {
    const projectDir = await createProjectDir();
    await writeFile(
      path.join(projectDir, 'package.json'),
      JSON.stringify({ private: true, workspaces: ['apps/*'] }),
    );
    await mkdir(path.join(projectDir, 'apps', 'www'), { recursive: true });
    await writeFile(
      path.join(projectDir, 'apps', 'www', 'package.json'),
      JSON.stringify({ dependencies: { next: '14.2.35' } }),
    );

    await expect(isNextJsProject(projectDir, 'apps/www')).resolves.toBe(true);
  });

  it('does not inspect a preview directory outside the project', async () => {
    const projectDir = await createProjectDir();
    const outsideDir = await createProjectDir();
    await writeFile(
      path.join(outsideDir, 'package.json'),
      JSON.stringify({ dependencies: { next: '14.2.35' } }),
    );

    await expect(isNextJsProject(projectDir, outsideDir)).resolves.toBe(false);
  });
});
