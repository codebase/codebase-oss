/**
 * commitAndRebuildAfterRepair: the controlled post-repair build / live Next
 * typecheck and the bookkeeping (lastBuildError, commits) around it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const h = vi.hoisted(() => ({
  commits: [] as string[],
  build: null as null | (() => Promise<unknown>),
  typecheck: null as null | (() => Promise<unknown>),
  calls: [] as string[],
}));

vi.mock('../agent/buildHelpers.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  refreshProjectFiles: vi.fn(async () => []),
  gitCommit: vi.fn(async (_dir: string, message: string) => { h.commits.push(message); }),
}));

vi.mock('../agent/repair/checks.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runRepairBuild: () => { h.calls.push('build'); return h.build!(); },
  runControlledLiveNextTypecheck: () => { h.calls.push('typecheck'); return h.typecheck!(); },
}));

vi.mock('../services/processManager.js', () => ({
  startServer: vi.fn(async (_id: string, _dir: string, port: number) => { h.calls.push('start'); return port; }),
  stopServer: vi.fn(async () => { h.calls.push('stop'); }),
}));

vi.mock('../agent/scaffoldManifest.js', async (importOriginal) => ({
  // The scaffold registry imports the real loader's roots at module load.
  ...(await importOriginal<Record<string, unknown>>()),
  loadScaffoldManifest: vi.fn(async (id: string) => ({ id, previewCwd: '.' })),
}));

// @ts-expect-error — plain JS module
const { commitAndRebuildAfterRepair } = await import('../agent/repair/postRepair.js');

async function projectWithBuildScript() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'post-repair-'));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'x' } }));
  return dir;
}

async function runPostRepair(session: Record<string, unknown>) {
  const projectDir = await projectWithBuildScript();
  const state = { session, sendAll: () => {}, projectDir, projectId: 'p1', repairAttempt: 1 };
  try {
    await commitAndRebuildAfterRepair(state, {
      deterministic: { applied: false },
      nextAppRoutesBeforeRepair: null,
      repairResult: { fileCount: 1 },
    });
  } finally {
    await fs.rm(projectDir, { recursive: true, force: true });
  }
}

beforeEach(() => {
  h.commits.length = 0;
  h.calls.length = 0;
  h.build = async () => ({ stdout: '' });
  h.typecheck = async () => ({ changed: false });
});

describe('commitAndRebuildAfterRepair', () => {
  it('records a rebuild failure that carries no output instead of keeping the stale error', async () => {
    h.build = () => Promise.reject(Object.assign(new Error(''), { stderr: undefined, stdout: undefined }));
    const session: Record<string, unknown> = { projectType: 'built-frontend', lastBuildError: 'stale error' };
    await runPostRepair(session);
    expect(session.lastBuildError).not.toBe('stale error');
    expect(session.lastBuildError).toBe('npm run build failed without output');
  });

  it('records a non-Error rebuild rejection', async () => {
    h.build = () => Promise.reject(undefined);
    const session: Record<string, unknown> = { projectType: 'built-frontend', lastBuildError: 'stale error' };
    await runPostRepair(session);
    expect(session.lastBuildError).toBe('npm run build failed without output');
  });

  it('names the controlled build in the post-repair commit', async () => {
    await runPostRepair({ projectType: 'built-frontend' });
    expect(h.calls).toEqual(['build']);
    expect(h.commits).toEqual(['repair-1: fix validation warnings', 'repair-1: npm run build']);
  });

  it('names the live Next typecheck in the post-repair commit', async () => {
    await runPostRepair({ projectType: 'nextjs', devServerPort: 4000 });
    expect(h.calls).toEqual(['typecheck']);
    expect(h.commits).toEqual(['repair-1: fix validation warnings', 'repair-1: tsc --noEmit']);
  });

  it.each(['ENOENT', 'EACCES'])('falls back to the controlled rebuild when tsc cannot spawn (%s)', async (code) => {
    const tsc = '/proj/node_modules/.bin/tsc';
    h.typecheck = () => Promise.reject(Object.assign(new Error(`spawn ${tsc} ${code}`), {
      code, errno: -2, syscall: `spawn ${tsc}`, path: tsc, spawnargs: ['--noEmit'],
    }));
    const session: Record<string, unknown> = { projectType: 'nextjs', devServerPort: 4000, lastBuildError: 'Type error: x' };
    await runPostRepair(session);
    expect(h.calls).toEqual(['typecheck', 'stop', 'build', 'start']);
    expect(session.lastBuildError).toBeNull();
    expect(h.commits.at(-1)).toBe('repair-1: npm run build');
  });

  it('feeds the fallback rebuild failure, not the spawn error, to the next pass', async () => {
    const tsc = '/proj/node_modules/.bin/tsc';
    h.typecheck = () => Promise.reject(Object.assign(new Error(`spawn ${tsc} ENOENT`), {
      code: 'ENOENT', syscall: `spawn ${tsc}`, path: tsc,
    }));
    h.build = () => Promise.reject(Object.assign(new Error('Command failed'), { stderr: 'app/page.tsx: Type error: y' }));
    const session: Record<string, unknown> = { projectType: 'nextjs', devServerPort: 4000 };
    await runPostRepair(session);
    expect(session.lastBuildError).toBe('app/page.tsx: Type error: y');
  });

  it('still feeds a real typecheck failure to the model', async () => {
    h.typecheck = () => Promise.reject(Object.assign(new Error('Command failed: tsc --noEmit'), {
      code: 2, stdout: 'app/page.tsx(1,7): error TS2322',
    }));
    const session: Record<string, unknown> = { projectType: 'nextjs', devServerPort: 4000 };
    await runPostRepair(session);
    expect(h.calls).toEqual(['typecheck']);
    expect(session.lastBuildError).toBe('app/page.tsx(1,7): error TS2322');
  });

  it('keeps the tail of real build output', async () => {
    h.build = () => Promise.reject(Object.assign(new Error('Command failed'), { stderr: 'src/a.ts(1,1): error TS2304' }));
    const session: Record<string, unknown> = { projectType: 'built-frontend', lastBuildError: 'stale error' };
    await runPostRepair(session);
    expect(session.lastBuildError).toBe('src/a.ts(1,1): error TS2304');
  });
});
