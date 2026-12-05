import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { resolveStaticRequestPath } from '../services/staticPreviewPaths.js';

describe('static preview path resolution', () => {
  let root = '';

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it('never serves the SPA document for a missing module or asset', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'static-preview-path-'));
    await writeFile(path.join(root, 'index.html'), '<h1>App</h1>');

    await expect(resolveStaticRequestPath(root, '/src/pages/cases.js')).resolves.toBeNull();
    await expect(resolveStaticRequestPath(root, '/styles/missing.css')).resolves.toBeNull();
    await expect(resolveStaticRequestPath(root, '/src/%E0%A4%A.js')).resolves.toBeNull();
  });

  it('serves existing assets and keeps SPA fallback for extensionless routes', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'static-preview-path-'));
    await mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'index.html'), '<h1>App</h1>');
    await writeFile(path.join(root, 'src', 'main.js'), 'export {};');

    await expect(resolveStaticRequestPath(root, '/src/main.js'))
      .resolves.toBe(await realpath(path.join(root, 'src', 'main.js')));
    await expect(resolveStaticRequestPath(root, '/cases/new'))
      .resolves.toBe(await realpath(path.join(root, 'index.html')));
  });
});
