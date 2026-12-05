#!/usr/bin/env node
/**
 * scaffold-2d-shooter invariants + shared-module drift guard.
 *
 * The 2D shooter shares its synth-SFX and persistence modules with
 * scaffold-game (both are 2D, engine-agnostic). They live once in the kit
 * (web/scaffolding/_kit) and are copied in when a project is created; this
 * test pins that both scaffolds receive the same bytes. Zero-dependency
 * (node:test) so it runs with no install.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveScaffoldFile } from '../backend/agent/scaffoldManifest.js';

const SCAFFOLDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scaffolding');
const DIR = path.join(SCAFFOLDS, 'scaffold-2d-shooter');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(DIR, f));
const manifestOf = (id) => JSON.parse(fs.readFileSync(path.join(SCAFFOLDS, id, '.codebase', 'scaffold-manifest.json'), 'utf8'));
/** Where a project file of `id` comes from (scaffold directory or kit). */
const sourceOf = (id, f) => resolveScaffoldFile({ scaffoldRoot: path.join(SCAFFOLDS, id), manifest: manifestOf(id) }, f);

test('scaffold-2d-shooter: manifest is coherent', () => {
  const manifest = JSON.parse(read('.codebase/scaffold-manifest.json'));
  assert.equal(manifest.scaffoldId, 'scaffold-2d-shooter');
  assert.equal(manifest.framework, 'vanilla-html-js');
  assert.equal(manifest.previewMode, 'static');
  for (const f of manifest.entryFiles) {
    if (/[*?[\]{}]/.test(f)) continue;
    assert.ok(sourceOf('scaffold-2d-shooter', f), `entryFile missing on disk and in the kit: ${f}`);
  }
});

test('scaffold-2d-shooter: no libraries, no import map, no vendor', () => {
  const html = read('index.html');
  assert.ok(!/type=["']importmap["']/.test(html), 'a hand-rolled canvas game needs no import map');
  assert.ok(!exists('vendor'), 'no vendored engine — the engine is hand-rolled');
  assert.match(html, /src\/main\.js/, 'index.html must load src/main.js');
});

test('scaffold-2d-shooter: zero binary assets', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    if (['node_modules', '.git'].includes(e.name)) return [];
    const p = path.join(d, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
  const bad = walk(DIR).filter((f) => /\.(png|jpe?g|gif|webp|mp3|wav|ogg|glb|gltf)$/i.test(f));
  assert.deepEqual(bad, [], 'no binary assets allowed in a procedural scaffold');
});

test('scaffold-2d-shooter: receives the same sfx.js + hiscore.js as scaffold-game', () => {
  for (const f of ['src/sfx.js', 'src/hiscore.js']) {
    const shooter = sourceOf('scaffold-2d-shooter', f);
    const game = sourceOf('scaffold-game', f);
    assert.ok(shooter && game, `${f} must materialise in both scaffolds`);
    assert.ok(fs.readFileSync(shooter).equals(fs.readFileSync(game)), `${f} differs between the shooter and scaffold-game — share one kit file`);
  }
});

test('scaffold-2d-shooter: every src module is type-checked and uses no bare imports', () => {
  const srcDir = path.join(DIR, 'src');
  const importRe = /(?:import\s+(?:[^'"]+?\s+from\s+)?|import\s*\()\s*['"]([^'"]+)['"]/g;
  for (const name of fs.readdirSync(srcDir).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(srcDir, name), 'utf8');
    assert.equal(src.trimStart().slice(0, 12), '// @ts-check', `${name} must start with // @ts-check`);
    for (const m of src.matchAll(importRe)) {
      assert.ok(/^\.{1,2}\//.test(m[1]), `${name} has a non-relative import "${m[1]}" — this scaffold has no libraries`);
    }
  }
});
