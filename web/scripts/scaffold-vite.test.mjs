#!/usr/bin/env node
/**
 * Vite-tier game scaffold invariants + shared-file drift guard.
 *
 * The Vite tier (scaffold-3d-physics, scaffold-3d-tps, scaffold-2d-platformer)
 * trades the zero-build tier's import map for npm + a bundler, which buys
 * cannon-es physics, three/addons postprocessing and Phaser. This test pins the
 * invariants that make that tier work and cannot be caught by `vite build`:
 * base:'./', no import map, no CDN, no binary assets, and one copy of the
 * shared infrastructure, received from the kit (web/scaffolding/_kit) by every
 * scaffold that uses it.
 *
 * Zero-dependency (node:test) so it runs with no install.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveScaffoldFile } from '../backend/agent/scaffoldManifest.js';

const SCAFFOLDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scaffolding');
const VITE_FRAMEWORKS = new Set(['threejs-vite', 'phaser-vite']);
/** Where a project file of `id` comes from: the scaffold directory or the kit. */
const sourceOf = (id, f) => resolveScaffoldFile({ scaffoldRoot: path.join(SCAFFOLDS, id), manifest: manifestOf(id) }, f);

function manifestOf(id) {
  try {
    return JSON.parse(fs.readFileSync(
      path.join(SCAFFOLDS, id, '.codebase', 'scaffold-manifest.json'), 'utf8',
    ));
  } catch { return null; }
}

const all = fs.readdirSync(SCAFFOLDS, { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name.startsWith('scaffold-'))
  .map((e) => e.name)
  .sort();
const viteScaffolds = all.filter((id) => VITE_FRAMEWORKS.has(manifestOf(id)?.framework));
// The three-based subset shares the kernel and the physics world.
const threeVite = viteScaffolds.filter((id) => manifestOf(id).framework === 'threejs-vite');

// Files every three.js Vite project must receive with identical bytes. A
// project is standalone (nothing imports from the scaffolding tree at
// runtime), so the shared modules come from the kit at materialisation.
const SHARED_IDENTICAL = [
  'src/engine.js',
  'src/physics.js',
  'src/input.js',
  'src/sfx.js',
  'src/hiscore.js',
  'ART.md',
  'tsconfig.json',
];

test('the Vite tier exists', () => {
  assert.ok(viteScaffolds.length >= 1, 'expected at least one threejs-vite/phaser-vite scaffold');
});

for (const id of viteScaffolds) {
  const dir = path.join(SCAFFOLDS, id);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const exists = (f) => fs.existsSync(path.join(dir, f));

  test(`${id}: manifest is coherent`, () => {
    const m = manifestOf(id);
    assert.equal(m.scaffoldId, id, 'scaffoldId must match directory');
    assert.equal(m.previewMode, 'static');
    assert.equal(m.buildOutput, 'dist');
    assert.equal(m.expectedEntry, 'dist/index.html');
    assert.equal(m.needsInstall, true, 'the Vite tier installs from npm');
    assert.equal(m.buildCommand, 'npm run build');
    for (const f of m.entryFiles) {
      if (/[*?[\]{}]/.test(f)) continue;
      assert.ok(sourceOf(id, f), `entryFile missing on disk and in the kit: ${f}`);
    }
    for (const g of ['vite.config.js', 'package.json']) {
      assert.ok(m.guardedFiles.includes(g), `${g} must be guarded`);
    }
  });

  test(`${id}: bundler wiring is correct`, () => {
    const vite = read('vite.config.js');
    assert.match(vite, /base:\s*['"]\.\/['"]/,
      "vite.config.js must set base:'./' — the preview serves dist/ from a nested path");
    assert.match(vite, /outDir:\s*['"]dist['"]/);

    const html = read('index.html');
    assert.doesNotMatch(html, /type=["']importmap["']/i,
      'an import map shadows the bundler — that belongs to the zero-build tier');
    assert.match(html, /<script[^>]*type=["']module["'][^>]*src=["']\/src\/main\.js["']/,
      'index.html must load /src/main.js as the Vite entry');
    assert.doesNotMatch(html, /<script[^>]+src=["']https?:\/\//i, 'no CDN scripts');
  });

  test(`${id}: package.json declares a real build`, () => {
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.scripts.build, 'vite build');
    assert.equal(pkg.scripts['codebase:check'], 'node .codebase/codebase-check.mjs');
    assert.ok(Object.keys(pkg.dependencies || {}).length > 0,
      'the whole point of this tier is npm dependencies');
    assert.ok(pkg.devDependencies?.vite, 'vite must be a devDependency');
  });

  test(`${id}: zero binary assets`, () => {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      if (['node_modules', 'dist', '.git'].includes(e.name)) return [];
      const p = path.join(d, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });
    const bad = walk(dir).filter((f) => /\.(png|jpe?g|gif|webp|mp3|wav|ogg|glb|gltf|fbx)$/i.test(f));
    assert.deepEqual(bad, [], 'no binary assets allowed — this tier is procedural');
  });

  test(`${id}: ships the full doc rail`, () => {
    for (const doc of ['AGENTS.md', 'RULES.md', 'CONTEXT.md', 'DESIGN.md']) {
      assert.ok(exists(doc), `missing ${doc}`);
    }
    assert.match(read('RULES.md'), /Creative Latitude/,
      'RULES.md must tell the model which constraints are taste and which are enforced');
  });
}

test('shared three.js Vite infrastructure materialises identically (no drift)', () => {
  if (threeVite.length < 2) return;
  for (const f of SHARED_IDENTICAL) {
    // Not every scaffold carries every shared file — scaffold-3d-voxel has no
    // physics.js because a grid IS its collision system. Compare across the
    // scaffolds that do have it rather than forcing files nobody needs.
    const owners = threeVite.map((id) => [id, sourceOf(id, f)]).filter(([, src]) => src);
    if (owners.length < 2) continue;
    const [[base, baseSrc], ...rest] = owners;
    const ref = fs.readFileSync(baseSrc);
    for (const [other, otherSrc] of rest) {
      assert.ok(ref.equals(fs.readFileSync(otherSrc)), `${f} drifted between ${base} and ${other}`);
    }
  }
});

test('every Vite-tier scaffold runs the shared check runner through the identical stub', () => {
  // The checkers used to be five copies that drifted apart; now each is a
  // stub over the kit runner and the rules it runs are data in the manifest.
  const [first, ...rest] = viteScaffolds;
  const stub = fs.readFileSync(path.join(SCAFFOLDS, first, '.codebase', 'codebase-check.mjs'));
  assert.match(stub.toString(), /from '\.\/check\/runner\.mjs'/);
  for (const id of rest) {
    assert.ok(stub.equals(fs.readFileSync(path.join(SCAFFOLDS, id, '.codebase', 'codebase-check.mjs'))), `${id}: checker stub differs from ${first}`);
  }
  for (const id of viteScaffolds) {
    const rules = manifestOf(id).check?.rules ?? [];
    assert.ok(rules.some((r) => r.id === 'vite-build'), `${id} must run the vite-build rule`);
    assert.ok(rules.some((r) => r.id === 'bare-imports' && r.options?.mode === 'package'), `${id} must resolve bare imports against package.json`);
  }
});

test('every Vite-tier scaffold is in the registry as a built frontend', async () => {
  // The registry is the engine's only view of a scaffold; a manifest it
  // rejects would have failed at import, so reaching here means it loaded.
  const { getScaffold } = await import(path.resolve(SCAFFOLDS, '..', 'backend/services/scaffoldRegistry.js'));
  for (const id of viteScaffolds) {
    const entry = getScaffold(id);
    assert.ok(entry, `${id} is not in the scaffold registry`);
    assert.equal(entry.manifest.projectType, 'built-frontend', `${id} must be validated as bundler output`);
    assert.equal(entry.manifest.routing.tier, 'bundled');
  }
});
