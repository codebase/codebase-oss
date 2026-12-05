#!/usr/bin/env node
/**
 * Scaffold catalog integrity — zero-dependency, so it runs with no install.
 *
 * This replaces scaffold-routing.test.mjs. That file asserted regex outcomes
 * ("does 'a shmup' match the shooter pattern"), and the regex is gone: routing
 * is an LLM decision now, so those assertions would be testing a prompt.
 *
 * What IS worth pinning without a model in the loop is that the catalog the
 * model reads describes reality — every id exists on disk, every entry says
 * both what it is and is not for, and the tier claim matches the manifest.
 * The model-facing behaviour is covered in backend/tests/scaffoldRouter.test.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { SCAFFOLD_CATALOG, catalogPromptBlock, isRoutableScaffold } =
  await import(path.join(ROOT, 'backend/services/scaffoldCatalog.js'));
const { resolveScaffoldSource, presetScaffoldIds, isPresetBaseDir } =
  await import(path.join(ROOT, 'backend/services/scaffoldPresets.js'));

/** The base manifest a routing id is served from (a preset shares its base's). */
const manifestOf = (id) => JSON.parse(fs.readFileSync(
  path.join(ROOT, 'scaffolding', resolveScaffoldSource(id).dir, '.codebase', 'scaffold-manifest.json'), 'utf8'));

test('every catalog entry exists on disk with a matching manifest', () => {
  for (const entry of SCAFFOLD_CATALOG) {
    const { dir, preset } = resolveScaffoldSource(entry.id);
    assert.ok(fs.existsSync(path.join(ROOT, 'scaffolding', dir)), `${entry.id} has no directory`);
    if (preset) {
      // A preset is a file set inside its base, and the base must claim it.
      assert.ok(preset in (manifestOf(entry.id).presets ?? {}), `${dir} manifest does not list preset ${preset}`);
      assert.ok(fs.existsSync(path.join(ROOT, 'scaffolding', dir, 'presets', preset, 'src', 'main.js')),
        `${entry.id}: presets/${preset}/src/main.js missing`);
    } else {
      assert.equal(manifestOf(entry.id).scaffoldId, entry.id);
    }
  }
});

test('the tier claim matches how the scaffold actually builds', () => {
  for (const entry of SCAFFOLD_CATALOG) {
    // 'bundled' promises the user a slower first build — it must be true.
    assert.equal(manifestOf(entry.id).needsInstall, entry.tier === 'bundled',
      `${entry.id}: tier "${entry.tier}" contradicts needsInstall`);
  }
});

test('every entry says what it is NOT for', () => {
  // The `avoid` field is what separates scaffolds whose positive descriptions
  // overlap (3D arena vs 3D physics vs 3D voxel). An entry without a real one
  // is the single most likely cause of a misroute.
  for (const entry of SCAFFOLD_CATALOG) {
    assert.ok(entry.use.length > 30, `${entry.id}: "use" is too thin to route on`);
    assert.ok(entry.avoid.length > 10, `${entry.id}: "avoid" is too thin to route on`);
  }
});

test('ids are unique and routable', () => {
  const ids = SCAFFOLD_CATALOG.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate id in catalog');
  for (const id of ids) assert.ok(isRoutableScaffold(id));
  assert.ok(!isRoutableScaffold('scaffold-nope'));
});

test('the Base scaffold is never routable', () => {
  // Pin-only; the router must not be able to select it from a prompt.
  assert.ok(!isRoutableScaffold('scaffold-base'), 'scaffold-base must not be routable');
});

test('the prompt block carries every scaffold and both its rules', () => {
  const block = catalogPromptBlock();
  for (const entry of SCAFFOLD_CATALOG) {
    assert.ok(block.includes(entry.id), `${entry.id} missing from router prompt`);
    assert.ok(block.includes(entry.use), `${entry.id} "use" missing from router prompt`);
    assert.ok(block.includes(entry.avoid), `${entry.id} "avoid" missing from router prompt`);
  }
});

test('every game scaffold on disk is in the catalog', () => {
  // A scaffold the router cannot see is unreachable however good it is.
  const onDisk = fs.readdirSync(path.join(ROOT, 'scaffolding'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^scaffold-(2d|3d|game)/.test(e.name))
    .map((e) => e.name)
    // A preset base is reachable only through its presets' routing ids.
    .flatMap((id) => (isPresetBaseDir(id) ? presetScaffoldIds(id) : [id]));
  const known = new Set(SCAFFOLD_CATALOG.map((e) => e.id));
  for (const id of onDisk) {
    assert.ok(known.has(id), `${id} exists on disk but is missing from the catalog`);
  }
});
