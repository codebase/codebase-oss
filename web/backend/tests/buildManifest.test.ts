import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeBuildManifest, MANIFEST_RELATIVE_PATH } from '../agent/build/buildManifest.js';

let projectDir: string;

beforeEach(async () => {
  projectDir = await mkdtemp(path.join(tmpdir(), 'manifest-test-'));
  await writeFile(path.join(projectDir, 'index.html'), '<h1>hi</h1>');
  await mkdir(path.join(projectDir, 'src'));
  await writeFile(path.join(projectDir, 'src', 'app.js'), 'console.log(1)');
  // Dirs that must never be hashed into the manifest.
  await mkdir(path.join(projectDir, 'node_modules', 'x'), { recursive: true });
  await writeFile(path.join(projectDir, 'node_modules', 'x', 'big.js'), 'x'.repeat(100));
  await mkdir(path.join(projectDir, '.git'));
  await writeFile(path.join(projectDir, '.git', 'HEAD'), 'ref: main');
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
});

const session = () => ({
  projectDir,
  sessionId: 'sess-1',
  projectId: 'proj-1',
  scaffoldId: 'nextjs-app',
  projectType: 'nextjs',
  model: 'test-model',
  currentRoutingReceipt: {
    tier: 'best',
    model: 'test-model',
    provider: 'test-provider',
    reason: 'initial-complex-build',
  },
});

describe('writeBuildManifest', () => {
  it('records files, hashes, metadata, and publish eligibility', async () => {
    const events: Array<[string, Record<string, unknown>]> = [];
    const manifest = await writeBuildManifest({
      session: session(),
      validationResult: { valid: true, rolledBack: false, repairAttempts: 1 },
      sendAll: (type: string, payload: Record<string, unknown>) => events.push([type, payload]),
    });

    expect(manifest).not.toBeNull();
    expect(manifest!.publishEligible).toBe(true);
    expect(manifest!.repairAttempts).toBe(1);
    expect(manifest!.scaffoldId).toBe('nextjs-app');
    expect(manifest!.model).toBe('test-model');
    expect(manifest!.routing).toMatchObject({
      tier: 'best',
      reason: 'initial-complex-build',
    });
    expect(manifest!.previewPath).toBe('/preview/proj-1/');

    const paths = manifest!.files.map((f: { path: string }) => f.path);
    expect(paths).toContain('index.html');
    expect(paths).toContain(path.join('src', 'app.js'));
    expect(paths.some((p: string) => p.includes('node_modules'))).toBe(false);
    expect(paths.some((p: string) => p.includes('.git'))).toBe(false);

    const indexEntry = manifest!.files.find((f: { path: string }) => f.path === 'index.html')!;
    const expectedHash = createHash('sha256').update('<h1>hi</h1>').digest('hex');
    expect(indexEntry.sha256).toBe(expectedHash);

    // Persisted to disk under .codebase/, and the emitted audit event
    // carries the summary without the file list.
    const onDisk = JSON.parse(
      await readFile(path.join(projectDir, MANIFEST_RELATIVE_PATH), 'utf-8'),
    );
    expect(onDisk.fileCount).toBe(manifest!.fileCount);
    expect(events).toHaveLength(1);
    expect(events[0]![0]).toBe('build-manifest');
    expect(events[0]![1]).not.toHaveProperty('files');
    expect(events[0]![1]).toMatchObject({ publishEligible: true, projectId: 'proj-1' });
  });

  it('marks rolled-back builds as not publish-eligible', async () => {
    const manifest = await writeBuildManifest({
      session: session(),
      validationResult: { valid: false, rolledBack: true, repairAttempts: 2 },
      sendAll: () => {},
    });
    expect(manifest!.publishEligible).toBe(false);
    expect(manifest!.rolledBack).toBe(true);
  });

  it('never throws when the project dir is missing', async () => {
    const manifest = await writeBuildManifest({
      session: { ...session(), projectDir: path.join(projectDir, 'does-not-exist') },
      validationResult: { valid: true, rolledBack: false, repairAttempts: 0 },
      sendAll: () => {},
    });
    expect(manifest).toBeNull();
  });
});
