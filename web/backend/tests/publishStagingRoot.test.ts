/**
 * Publish builds mount their isolated copy into the build sandbox, and the
 * root-owned gate (validate_project_mount) refuses any `-v` source that does
 * not resolve under /srv/codebase/generated-projects. Staging in os.tmpdir()
 * got every React/Next/Base publish denied in production on 2026-10-06.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error JS module without types
import { createIsolatedPublishWorkspace, removeIsolatedPublishWorkspace } from '../services/buildSandbox.js';
// @ts-expect-error JS module without types
import { PUBLISH_STAGING_DIRNAME, resolvePublishStagingDir } from '../lib/projectPaths.js';

let root: string;
const saved = process.env.GENERATED_PROJECTS_DIR;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gp-root-')));
  process.env.GENERATED_PROJECTS_DIR = root;
});
afterEach(async () => {
  if (saved === undefined) delete process.env.GENERATED_PROJECTS_DIR; else process.env.GENERATED_PROJECTS_DIR = saved;
  await rm(root, { recursive: true, force: true });
});

// The gate's rule, ported: realpath of the mount source must sit under the root.
const gateAllows = async (source: string) => (await realpath(source)).startsWith(`${root}/`);

describe('publish staging', () => {
  it('stages the isolated publish copy under the generated-projects root, where the gate allows the mount', async () => {
    const project = path.join(root, 'user@example.com', 'app-1');
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, 'package.json'), '{}');
    const workspace = await createIsolatedPublishWorkspace(project);
    try {
      expect(path.dirname(workspace)).toBe(path.join(root, PUBLISH_STAGING_DIRNAME));
      expect(await gateAllows(workspace)).toBe(true);
      expect(workspace.startsWith(os.tmpdir() + path.sep) && !workspace.startsWith(root)).toBe(false);
    } finally {
      await removeIsolatedPublishWorkspace(workspace);
    }
  });

  it('keeps the staging folder hidden from project scans', () => {
    expect(PUBLISH_STAGING_DIRNAME.startsWith('.')).toBe(true);
    expect(resolvePublishStagingDir()).toBe(path.join(root, PUBLISH_STAGING_DIRNAME));
  });
});
