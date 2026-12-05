#!/usr/bin/env node
/**
 * Instant-tier 3D scaffold invariants.
 *
 * scaffold-3d is ONE engine (kernel, input, SFX, persistence, vendored Three.js,
 * checker, types, docs) plus `presets/<genre>/` overlays that each hold only what
 * differs per genre: index.html, src/main.js and DESIGN.md. A project is created
 * by copying the base minus presets/, overlaying one preset and copying in the
 * shared kit files the manifest lists (web/scaffolding/_kit). This test pins
 * that layout — every preset is a complete shell over the shared engine, the
 * shared engine carries nothing genre-specific, and the vendored build is a
 * release, not a dev snapshot.
 *
 * Zero-dependency (node:test) so it runs with no install, like scaffold-preview.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCAFFOLDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scaffolding');
const BASE = path.join(SCAFFOLDS, 'scaffold-3d');
const { SCAFFOLD_PRESETS, presetScaffoldIds } =
  await import(path.resolve(SCAFFOLDS, '..', 'backend/services/scaffoldPresets.js'));
const { resolveScaffoldFile } =
  await import(path.resolve(SCAFFOLDS, '..', 'backend/agent/scaffoldManifest.js'));
const read = (f) => fs.readFileSync(path.join(BASE, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(BASE, f));
const manifest = JSON.parse(read('.codebase/scaffold-manifest.json'));
/** Where a project file comes from: the base directory or the shared kit. */
const sourceOf = (f) => resolveScaffoldFile({ scaffoldRoot: BASE, manifest }, f);

/** What a preset overlay is allowed to contain — anything else belongs in the base. */
const PRESET_FILES = ['.codebase/ORIENTATION.md', 'DESIGN.md', 'index.html', 'src/main.js'];

/** Files every preset's project receives from the base directory or the kit. */
const SHARED_FILES = [
  'src/engine.js',
  'src/input.js',
  'src/sfx.js',
  'src/hiscore.js',
  '.codebase/codebase-check.mjs',
  '.codebase/scaffold-manifest.json',
  'types/three.d.ts',
  'tsconfig.json',
  'package.json',
  'styles/game.css',
  'vendor/three.module.js',
  'vendor/three.core.js',
  'vendor/LICENSE',
  'AGENTS.md',
  'ART.md',
  'CONTEXT.md',
  'README.md',
  'RULES.md',
  'src/AGENTS.md',
  'vendor/AGENTS.md',
];

const presetDirs = fs.readdirSync(path.join(BASE, 'presets'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  if (['node_modules', '.git'].includes(e.name)) return [];
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : [p];
});

test('the base manifest is the shared engine, not a playable scaffold', () => {
  assert.equal(manifest.scaffoldId, 'scaffold-3d', 'scaffoldId must match the directory');
  assert.equal(manifest.framework, 'threejs-vanilla');
  assert.equal(manifest.previewMode, 'static');
  assert.equal(manifest.needsInstall, false);
  assert.deepEqual(Object.keys(manifest.presets).sort(), presetDirs, 'manifest.presets must list exactly the presets/ directories');
  assert.ok(presetDirs.length >= 2, 'expected several presets');
  assert.ok(manifest.guardedFiles.includes('vendor/**'), 'vendor/** must be guarded');
  // The shell lives in the presets; the base must not carry a stray copy that a
  // project would silently inherit instead of the preset's.
  for (const f of ['index.html', 'src/main.js']) {
    assert.ok(!exists(f), `${f} belongs in presets/<genre>/, not the base`);
  }
});

test('the routing table and the presets on disk agree', () => {
  // scaffoldPresets.js is the one place that maps routing ids to presets; a
  // preset it names must exist, and a preset on disk must be reachable by an id.
  const mapped = presetScaffoldIds('scaffold-3d').map((id) => SCAFFOLD_PRESETS[id].preset).sort();
  assert.deepEqual(mapped, presetDirs, 'scaffoldPresets.js and presets/ have drifted');
  for (const id of presetScaffoldIds('scaffold-3d')) {
    assert.equal(id, `scaffold-3d-${SCAFFOLD_PRESETS[id].preset}`, 'routing ids follow scaffold-3d-<preset>');
  }
});

test('the base ships every shared file, from its directory or the kit', () => {
  for (const f of SHARED_FILES) assert.ok(sourceOf(f), `shared file missing: ${f}`);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['codebase:check'], 'node .codebase/codebase-check.mjs');
  assert.deepEqual(pkg.dependencies ?? {}, {}, 'the instant tier has no npm dependencies');
});

test('the vendored engine is a Three.js release build, and the two files pair up', () => {
  const core = read('vendor/three.core.js');
  const rev = core.match(/const REVISION = '([^']+)'/);
  assert.ok(rev, 'three.core.js must declare REVISION');
  assert.match(rev[1], /^\d+$/, `vendored REVISION "${rev[1]}" is not a release (dev builds end in "dev")`);
  assert.match(read('vendor/three.module.js'), /from '\.\/three\.core\.js'/, 'three.module.js must import the sibling three.core.js');
  assert.match(read('vendor/AGENTS.md'), new RegExp(`r${rev[1]}\\b`), 'vendor/AGENTS.md must name the vendored revision');
});

test('every entryFile resolves against the base or every preset', () => {
  for (const f of manifest.entryFiles) {
    if (/[*?[\]{}]/.test(f)) continue;
    const ok = sourceOf(f) || presetDirs.every((p) => exists(path.join('presets', p, f)));
    assert.ok(ok, `entryFile ${f} is missing from the base, the kit and at least one preset`);
  }
});

for (const preset of presetDirs) {
  const dir = path.join(BASE, 'presets', preset);
  const readP = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

  test(`preset ${preset}: carries exactly the genre-specific files`, () => {
    const files = walk(dir).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();
    assert.deepEqual(files, PRESET_FILES, 'a preset is a shell + reference game + design doc + orientation, nothing else');
  });

  test(`preset ${preset}: index.html resolves three via a local import map and loads src/main.js`, () => {
    const html = readP('index.html');
    const m = html.match(/<script[^>]*type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
    assert.ok(m, 'index.html must declare an import map');
    const map = JSON.parse(m[1]);
    assert.ok(map.imports && map.imports.three, 'import map must map "three"');
    assert.ok(!/^https?:\/\//.test(map.imports.three), '"three" must map to a local file, not a CDN');
    assert.ok(exists(map.imports.three.replace(/^\.\//, '')), `import map target ${map.imports.three} must exist in the base`);
    assert.match(html, /src\/main\.js/, 'index.html must load src/main.js');
    assert.match(html, /styles\/game\.css/, 'index.html must load the shared stylesheet');
  });

  test(`preset ${preset}: main.js is type-checked and imports only the shared engine modules`, () => {
    const src = readP('src/main.js');
    assert.equal(src.trimStart().slice(0, 12), '// @ts-check');
    for (const m of src.matchAll(/from\s+'([^']+)'/g)) {
      const spec = m[1];
      if (spec === 'three') continue;
      assert.match(spec, /^\.\//, `bare import "${spec}" is not in the import map`);
      assert.ok(sourceOf(path.posix.join('src', spec)), `${spec} must come from the shared src/ or the kit`);
    }
  });
}

test('zero binary assets anywhere in the scaffold', () => {
  const bad = walk(BASE)
    .filter((f) => !f.includes(`${path.sep}vendor${path.sep}`))
    .filter((f) => /\.(png|jpe?g|gif|webp|mp3|wav|ogg|glb|gltf|fbx)$/i.test(f));
  assert.deepEqual(bad, [], 'no binary assets allowed in a procedural scaffold');
});

test('no other instant-tier 3D scaffold directory exists — presets are files, not scaffolds', () => {
  const strays = fs.readdirSync(SCAFFOLDS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^scaffold-3d-/.test(e.name))
    .map((e) => e.name)
    .filter((id) => {
      try {
        return JSON.parse(fs.readFileSync(
          path.join(SCAFFOLDS, id, '.codebase', 'scaffold-manifest.json'), 'utf8',
        )).framework === 'threejs-vanilla';
      } catch { return false; }
    });
  assert.deepEqual(strays, [], 'a threejs-vanilla game belongs under scaffold-3d/presets/');
});
