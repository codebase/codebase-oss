import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promises as fs } from 'node:fs';

import { archiveIdleGeneratedProjects } from './archive-idle-generated-projects.mjs';

const DAY = 24 * 60 * 60 * 1000;

async function touchAll(dir, when) {
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      await fs.utimes(full, when, when);
    }
    await fs.utimes(current, when, when);
  }
}

async function fixture() {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-archive-'));
  const root = path.join(parent, 'generated-projects');
  const mk = async (rel, content = 'x\n') => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  // idle customer project: source + node_modules + .next
  await mk('customer/idle/src/App.tsx');
  await mk('customer/idle/package.json', '{}');
  await mk('customer/idle/node_modules/react/index.js', 'x'.repeat(1000));
  await mk('customer/idle/.next/BUILD_ID');
  // recently edited project with artifacts — must be left alone
  await mk('customer/active/src/App.tsx');
  await mk('customer/active/node_modules/react/index.js');
  // idle project with a directory that merely LOOKS like an artifact name in source
  await mk('customer/idle-nested/src/dist/keep.js');
  await mk('customer/idle-nested/node_modules/x/index.js');
  return { parent, root };
}

test('dry-run lists idle artifacts with sizes and deletes nothing', async () => {
  const { parent, root } = await fixture();
  try {
    const now = Date.now();
    await touchAll(path.join(root, 'customer', 'idle'), new Date(now - 30 * DAY));
    await touchAll(path.join(root, 'customer', 'idle-nested'), new Date(now - 30 * DAY));

    const result = await archiveIdleGeneratedProjects({ root, idleDays: 14 }, { now });

    assert.equal(result.mode, 'dry-run');
    assert.deepEqual(result.candidates.map((c) => c.name).sort(), ['idle', 'idle-nested']);
    const idle = result.candidates.find((c) => c.name === 'idle');
    assert.deepEqual(idle.artifacts.sort(), ['.next', 'node_modules']);
    assert.ok(idle.bytes >= 1000);
    assert.equal(result.removed.length, 0);
    await fs.access(path.join(root, 'customer', 'idle', 'node_modules', 'react', 'index.js'));
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('apply removes only artifact directories and never source', async () => {
  const { parent, root } = await fixture();
  try {
    const now = Date.now();
    await touchAll(path.join(root, 'customer', 'idle'), new Date(now - 30 * DAY));
    await touchAll(path.join(root, 'customer', 'idle-nested'), new Date(now - 30 * DAY));

    const result = await archiveIdleGeneratedProjects({ root, idleDays: 14, apply: true }, { now });

    assert.equal(result.mode, 'apply');
    assert.equal(result.removed.length, 3);
    assert.ok(result.reclaimedBytes >= 1000);
    // source intact
    await fs.access(path.join(root, 'customer', 'idle', 'src', 'App.tsx'));
    await fs.access(path.join(root, 'customer', 'idle', 'package.json'));
    // a "dist" nested under src is source, not an artifact
    await fs.access(path.join(root, 'customer', 'idle-nested', 'src', 'dist', 'keep.js'));
    // artifacts gone
    await assert.rejects(fs.access(path.join(root, 'customer', 'idle', 'node_modules')));
    await assert.rejects(fs.access(path.join(root, 'customer', 'idle', '.next')));
    // active project untouched
    await fs.access(path.join(root, 'customer', 'active', 'node_modules', 'react', 'index.js'));
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('a recent edit to source keeps an old node_modules alive', async () => {
  const { parent, root } = await fixture();
  try {
    const now = Date.now();
    await touchAll(path.join(root, 'customer', 'idle'), new Date(now - 30 * DAY));
    // The customer just edited a file; the build cache is stale but the project is not idle.
    await fs.utimes(path.join(root, 'customer', 'idle', 'package.json'), new Date(now), new Date(now));

    const result = await archiveIdleGeneratedProjects({ root, idleDays: 14 }, { now });
    assert.ok(!result.candidates.some((c) => c.name === 'idle'));
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('--node-modules-idle-days drops node_modules before the build output', async () => {
  const { parent, root } = await fixture();
  try {
    const now = Date.now();
    await touchAll(path.join(root, 'customer', 'idle'), new Date(now - 3 * DAY));

    const result = await archiveIdleGeneratedProjects(
      { root, idleDays: 7, nodeModulesIdleDays: 2, apply: true },
      { now },
    );

    const idle = result.candidates.find((c) => c.name === 'idle');
    assert.deepEqual(idle.artifacts, ['node_modules']);
    await assert.rejects(fs.access(path.join(root, 'customer', 'idle', 'node_modules')));
    await fs.access(path.join(root, 'customer', 'idle', '.next', 'BUILD_ID'));
    await fs.access(path.join(root, 'customer', 'idle', 'src', 'App.tsx'));
    // the recently edited project keeps everything
    await fs.access(path.join(root, 'customer', 'active', 'node_modules', 'react', 'index.js'));
    await assert.rejects(
      archiveIdleGeneratedProjects({ root, idleDays: 7, nodeModulesIdleDays: 0 }),
      /node-modules-idle-days/,
    );
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('never follows symlinks out of the root', async () => {
  const { parent, root } = await fixture();
  try {
    const now = Date.now();
    const outside = path.join(parent, 'outside');
    await fs.mkdir(path.join(outside, 'node_modules'), { recursive: true });
    await fs.writeFile(path.join(outside, 'node_modules', 'keep.js'), 'x');
    await fs.symlink(outside, path.join(root, 'customer', 'linked'));
    await fs.symlink(outside, path.join(root, 'customer', 'idle', 'dist'));
    await touchAll(path.join(root, 'customer', 'idle'), new Date(now - 30 * DAY));
    await fs.utimes(path.join(root, 'customer', 'linked'), new Date(now - 30 * DAY), new Date(now - 30 * DAY));

    const result = await archiveIdleGeneratedProjects({ root, idleDays: 14, apply: true }, { now });

    assert.ok(!result.candidates.some((c) => c.name === 'linked'));
    await fs.access(path.join(outside, 'node_modules', 'keep.js'));
    await fs.lstat(path.join(root, 'customer', 'idle', 'dist')); // symlink itself left in place
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('refuses a root that is not a generated-projects directory', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-archive-bad-'));
  try {
    await assert.rejects(
      archiveIdleGeneratedProjects({ root: parent, idleDays: 14 }),
      /not a generated-projects directory/,
    );
    await assert.rejects(archiveIdleGeneratedProjects({ root: parent, idleDays: 0 }), /idle-days/);
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});
