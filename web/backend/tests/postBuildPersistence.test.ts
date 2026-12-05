import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const putObjectMock = vi.fn();
const isStorageAvailableMock = vi.fn();

vi.mock('../lib/storage.js', () => ({
  putObject: (...args: unknown[]) => putObjectMock(...args),
  isStorageAvailable: (...args: unknown[]) => isStorageAvailableMock(...args),
}));

vi.mock('../agent/sessionManager.js', () => ({
  persistSession: vi.fn(),
}));

vi.mock('../agent/sessionLogShadowWriter.js', () => ({
  shadowBuildLedger: vi.fn(),
}));

vi.mock('../glue/glueClient.js', () => ({
  glueBuildComplete: vi.fn(),
  isGlueAvailable: vi.fn(() => false),
}));

function logger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

describe('postBuildPersistence object storage sync', () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'post-build-persistence-'));
    await mkdir(path.join(projectDir, 'dist'), { recursive: true });
    await mkdir(path.join(projectDir, '.codebase'), { recursive: true });
    await mkdir(path.join(projectDir, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(path.join(projectDir, 'index.html'), '<main>ok</main>');
    await writeFile(path.join(projectDir, 'dist', 'app.js'), 'console.log("ok");');
    await writeFile(path.join(projectDir, '.codebase', 'internal.json'), '{}');
    await writeFile(path.join(projectDir, 'node_modules', 'pkg', 'index.js'), 'module.exports = {};');
    putObjectMock.mockReset();
    isStorageAvailableMock.mockReset();
    isStorageAvailableMock.mockResolvedValue(true);
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  it('syncs generated project files to user/project object-storage prefix', async () => {
    const { syncProjectToStorage } = await import('../agent/nativeStream/postBuildPersistence.js');
    const log = logger();

    await syncProjectToStorage({
      session: { sessionId: 'session-1', userId: 'user-1' },
      projectDir,
      files: [{ name: 'index.html' }],
      log,
    });

    const prefix = `user-1/${path.basename(projectDir)}/`;
    const keys = putObjectMock.mock.calls.map(([key]) => key);
    expect(keys).toEqual(expect.arrayContaining([
      `${prefix}index.html`,
      `${prefix}dist/app.js`,
    ]));
    expect(keys.some((key) => String(key).includes('.codebase'))).toBe(false);
    expect(keys.some((key) => String(key).includes('node_modules'))).toBe(false);
    expect(log.info).toHaveBeenCalledWith('Project synced to S3', {
      sessionId: 'session-1',
      prefix,
    });
  });

  it('does not upload when durable object storage is unavailable', async () => {
    isStorageAvailableMock.mockResolvedValue(false);
    const { syncProjectToStorage } = await import('../agent/nativeStream/postBuildPersistence.js');

    await syncProjectToStorage({
      session: { sessionId: 'session-1', userId: 'user-1' },
      projectDir,
      files: [{ name: 'index.html' }],
      log: logger(),
    });

    expect(putObjectMock).not.toHaveBeenCalled();
  });
});
