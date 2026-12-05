import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { provenDirectories, recordHealth, stampManifest } from './stamp-manifest.mjs';

const ok = { ok: true };
const skipped = { ok: true, skipped: 'no Chromium' };
const resolve = (id) => (id.startsWith('scaffold-3d-') && !['scaffold-3d-physics'].includes(id)
  ? { dir: 'scaffold-3d', preset: id.slice('scaffold-3d-'.length) }
  : { dir: id, preset: null });

test('stampManifest sets the three fields and leaves the rest alone', () => {
  const out = stampManifest({ scaffoldId: 'x', lastTestedAt: null }, { at: 'T', sha: 'abc', stages: ['typecheck', 'check'] });
  assert.deepEqual(out, { scaffoldId: 'x', lastTestedAt: 'T', lastTestedSha: 'abc', lastTestedStages: ['check', 'typecheck'] });
});

test('a skipped stage is not claimed as tested, and a failed scaffold is not stamped', () => {
  const proven = provenDirectories([
    { id: 'scaffold-vanilla', ok: true, stages: { check: ok, play: skipped } },
    { id: 'scaffold-react', ok: false, stages: { install: ok, build: { ok: false } } },
  ], resolve);
  assert.deepEqual(proven, [{ dir: 'scaffold-vanilla', stages: ['check'], ids: ['scaffold-vanilla'] }]);
});

test('a shared base is proven only by the stages every preset passed', () => {
  const proven = provenDirectories([
    { id: 'scaffold-3d-arena', ok: true, stages: { check: ok, typecheck: ok } },
    { id: 'scaffold-3d-fps', ok: true, stages: { check: ok, typecheck: skipped } },
  ], resolve);
  assert.deepEqual(proven, [{ dir: 'scaffold-3d', stages: ['check'], ids: ['scaffold-3d-arena', 'scaffold-3d-fps'] }]);
  assert.deepEqual(provenDirectories([
    { id: 'scaffold-3d-arena', ok: true, stages: { check: ok } },
    { id: 'scaffold-3d-fps', ok: false, stages: { check: { ok: false } } },
  ], resolve), []);
});

test('recordHealth writes stamps, but not to a base whose presets were not all run', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-'));
  try {
    for (const dir of ['scaffold-vanilla', 'scaffold-3d']) {
      fs.mkdirSync(path.join(root, dir, '.codebase'), { recursive: true });
      fs.writeFileSync(path.join(root, dir, '.codebase', 'scaffold-manifest.json'), JSON.stringify({ scaffoldId: dir, lastTestedAt: null, lastTestedSha: null }));
    }
    const written = recordHealth([
      { id: 'scaffold-vanilla', ok: true, stages: { check: ok } },
      { id: 'scaffold-3d-arena', ok: true, stages: { check: ok } },
    ], { root, resolve, at: 'T', sha: 'abc', allPresets: (dir) => (dir === 'scaffold-3d' ? ['arena', 'fps'] : []) });
    assert.deepEqual(written, [path.join(root, 'scaffold-vanilla', '.codebase', 'scaffold-manifest.json')]);
    const vanilla = JSON.parse(fs.readFileSync(written[0], 'utf8'));
    assert.equal(vanilla.lastTestedAt, 'T');
    assert.equal(vanilla.lastTestedSha, 'abc');
    assert.deepEqual(vanilla.lastTestedStages, ['check']);
    assert.ok(fs.readFileSync(written[0], 'utf8').endsWith('\n'));
    const base = JSON.parse(fs.readFileSync(path.join(root, 'scaffold-3d', '.codebase', 'scaffold-manifest.json'), 'utf8'));
    assert.equal(base.lastTestedAt, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
