import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import {
  createSnapshot,
  readSnapshotFile,
  verifySnapshotFile,
} from '../services/galleryService.js';
import { projectService } from '../services/projectService.js';

const cleanup: string[] = [];

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((dir) => fs.remove(dir)));
});

describe('gallery snapshot sanitization', () => {
  it('copies app source while excluding private build and agent state', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-source-'));
    const snapshot = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-snapshot-'));
    cleanup.push(root, snapshot);

    await fs.outputFile(path.join(root, 'index.html'), '<h1>Public app</h1>');
    await fs.outputFile(path.join(root, 'src', 'app.js'), 'console.log("ok")');
    await fs.outputFile(path.join(root, '.env.local'), 'SECRET=do-not-publish');
    await fs.outputFile(path.join(root, '.codebase', 'receipt.json'), '{}');
    await fs.outputFile(path.join(root, 'CONVERSATION.md'), 'private transcript');
    await fs.outputFile(path.join(root, 'src', '.env'), 'NESTED_SECRET=hidden');
    await fs.outputFile(path.join(root, 'node_modules', 'pkg', 'index.js'), 'private');

    await createSnapshot(root, snapshot);

    await expect(fs.readFile(path.join(snapshot, 'index.html'), 'utf8')).resolves.toContain('Public app');
    await expect(fs.readFile(path.join(snapshot, 'src', 'app.js'), 'utf8')).resolves.toContain('ok');
    await expect(fs.pathExists(path.join(snapshot, '.env.local'))).resolves.toBe(false);
    await expect(fs.pathExists(path.join(snapshot, '.codebase'))).resolves.toBe(false);
    await expect(fs.pathExists(path.join(snapshot, 'CONVERSATION.md'))).resolves.toBe(false);
    await expect(fs.pathExists(path.join(snapshot, 'src', '.env'))).resolves.toBe(false);
    await expect(fs.pathExists(path.join(snapshot, 'node_modules'))).resolves.toBe(false);
  });

  it('replaces old snapshot contents instead of leaving stale files', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-source-'));
    const snapshot = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-snapshot-'));
    cleanup.push(root, snapshot);
    await fs.outputFile(path.join(root, 'index.html'), 'fresh');
    await fs.outputFile(path.join(snapshot, 'stale.js'), 'stale');

    await createSnapshot(root, snapshot);

    await expect(fs.pathExists(path.join(snapshot, 'stale.js'))).resolves.toBe(false);
  });

  it('preserves binary assets and rejects sibling-prefix traversal', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-storage-'));
    cleanup.push(root);
    const originalBase = projectService.baseOutputDir;
    projectService.baseOutputDir = root;

    try {
      const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
      await fs.outputFile(path.join(root, '__gallery__', 'project', 'asset.png'), bytes);
      await fs.outputFile(path.join(root, '__gallery__', 'project-private', 'secret.txt'), 'private');

      await expect(readSnapshotFile('project', 'asset.png')).resolves.toEqual(bytes);
      await expect(readSnapshotFile('project', '../project-private/secret.txt'))
        .rejects.toThrow('Path traversal detected');
    } finally {
      projectService.baseOutputDir = originalBase;
    }
  });

  it('verifies the persisted snapshot bytes instead of trusting metadata alone', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-storage-'));
    cleanup.push(root);
    const originalBase = projectService.baseOutputDir;
    projectService.baseOutputDir = root;

    try {
      await fs.outputFile(path.join(root, '__gallery__', 'project', 'index.html'), '<h1>Ready</h1>');
      await expect(verifySnapshotFile('project', 'index.html', '<h1>Ready</h1>'))
        .resolves.toEqual({ projectId: 'project', filePath: 'index.html', bytes: 14 });
      await expect(verifySnapshotFile('project', 'index.html', '<h1>Stale</h1>'))
        .rejects.toThrow('Gallery snapshot content mismatch');
    } finally {
      projectService.baseOutputDir = originalBase;
    }
  });
});
