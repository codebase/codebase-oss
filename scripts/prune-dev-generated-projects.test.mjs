import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promises as fs } from 'node:fs';

import { pruneDevGeneratedProjects } from './prune-dev-generated-projects.mjs';

const HOUR = 60 * 60 * 1000;

async function fixture() {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-retention-'));
  const root = path.join(parent, 'generated-projects');
  await fs.mkdir(path.join(root, 'admin', 'stale'), { recursive: true });
  await fs.mkdir(path.join(root, 'admin', 'fresh'), { recursive: true });
  await fs.mkdir(path.join(root, 'customer', 'untouched'), { recursive: true });
  await fs.writeFile(path.join(root, 'admin', 'stale', 'app.js'), 'old\n');
  await fs.writeFile(path.join(root, 'admin', 'fresh', 'app.js'), 'new\n');
  return { parent, root };
}

test('dry-run reports stale allowlisted projects without deleting them', async () => {
  const { parent, root } = await fixture();
  try {
    const now = Date.now();
    await fs.utimes(path.join(root, 'admin', 'stale'), new Date(now - 30 * HOUR), new Date(now - 30 * HOUR));
    const result = await pruneDevGeneratedProjects({
      root,
      namespaces: 'admin',
      olderThanHours: 24,
      apply: false,
    }, { now, environment: 'development' });

    assert.equal(result.mode, 'dry-run');
    assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['stale']);
    await fs.access(path.join(root, 'admin', 'stale', 'app.js'));
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('apply deletes only stale projects in explicit namespaces', async () => {
  const { parent, root } = await fixture();
  try {
    const now = Date.now();
    await fs.utimes(path.join(root, 'admin', 'stale'), new Date(now - 30 * HOUR), new Date(now - 30 * HOUR));
    const result = await pruneDevGeneratedProjects({
      root,
      namespaces: 'admin',
      olderThanHours: 24,
      apply: true,
    }, { now, environment: 'development' });

    assert.equal(result.candidateCount, 1);
    await assert.rejects(fs.access(path.join(root, 'admin', 'stale')), { code: 'ENOENT' });
    await fs.access(path.join(root, 'admin', 'fresh', 'app.js'));
    await fs.access(path.join(root, 'customer', 'untouched'));
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('apply refuses non-development environments', async () => {
  const { parent, root } = await fixture();
  try {
    await assert.rejects(
      pruneDevGeneratedProjects({
        root,
        namespaces: 'admin',
        olderThanHours: 24,
        apply: true,
      }, { environment: 'production' }),
      /Refusing --apply outside/,
    );
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});
