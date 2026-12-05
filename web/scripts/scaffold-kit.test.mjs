#!/usr/bin/env node
/**
 * The kit (web/scaffolding/_kit) is the single copy of everything scaffolds
 * share: the codebase:check runner and rule modules, and the helper files a
 * manifest lists under kit.files. A scaffold directory never carries a file
 * the kit will materialise for it, and no kit file has a byte-identical twin
 * anywhere in a scaffold — the drift this replaces came from exactly such
 * twins. Zero-dependency (node:test) so it runs with no install.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { KIT_ROOT, kitFilesOf } from '../backend/agent/scaffoldManifest.js';

const SCAFFOLDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scaffolding');

const scaffoldDirs = fs.readdirSync(SCAFFOLDS, { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name.startsWith('scaffold-'))
  .map((e) => e.name)
  .sort();
const manifestOf = (id) => JSON.parse(fs.readFileSync(path.join(SCAFFOLDS, id, '.codebase', 'scaffold-manifest.json'), 'utf8'));

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (['node_modules', 'dist', '.next', '.git'].includes(e.name)) return [];
  const p = path.join(dir, e.name);
  return e.isDirectory() ? walk(p) : [p];
});
const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('the kit ships the check runner', () => {
  for (const f of ['check/runner.mjs', 'check/lib.mjs', 'check/rules/manifest-integrity.mjs']) {
    assert.ok(fs.existsSync(path.join(KIT_ROOT, f)), `missing ${f}`);
  }
});

for (const id of scaffoldDirs) {
  const files = kitFilesOf(manifestOf(id));

  test(`${id}: every kit file it lists exists in the kit, and the directory carries no copy`, () => {
    for (const { from, to } of files) {
      assert.ok(fs.existsSync(path.join(KIT_ROOT, from)), `${id} lists kit file ${from}, which does not exist`);
      assert.ok(!fs.existsSync(path.join(SCAFFOLDS, id, to)), `${id} still carries ${to}; the kit copy at ${from} is the only one`);
      const presets = path.join(SCAFFOLDS, id, 'presets');
      if (fs.existsSync(presets)) {
        for (const preset of fs.readdirSync(presets)) {
          assert.ok(!fs.existsSync(path.join(presets, preset, to)), `${id}/presets/${preset} still carries ${to}`);
        }
      }
    }
  });
}

test('every scaffold ships the identical check stub and lists rules the kit has; every kit rule is used', () => {
  const rulesDir = path.join(KIT_ROOT, 'check', 'rules');
  const available = new Set(fs.readdirSync(rulesDir).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)));
  const used = new Set(['manifest-integrity']); // run implicitly by the runner
  const [first, ...rest] = scaffoldDirs;
  const stub = fs.readFileSync(path.join(SCAFFOLDS, first, '.codebase', 'codebase-check.mjs'));
  assert.match(stub.toString(), /from '\.\/check\/runner\.mjs'/, 'the stub imports the materialised runner');
  for (const id of rest) {
    assert.ok(stub.equals(fs.readFileSync(path.join(SCAFFOLDS, id, '.codebase', 'codebase-check.mjs'))), `${id}: checker stub differs from ${first}`);
  }
  for (const id of scaffoldDirs) {
    const rules = manifestOf(id).check?.rules;
    assert.ok(Array.isArray(rules) && rules.length > 0, `${id} lists no check.rules`);
    for (const rule of rules) {
      assert.ok(available.has(rule.id), `${id} lists rule "${rule.id}" but the kit has no rules/${rule.id}.mjs`);
      used.add(rule.id);
    }
  }
  assert.deepEqual([...available].filter((id) => !used.has(id)), [], 'a rule module no manifest lists is dead code');
});

test('no scaffold file is a byte-identical twin of a kit file', () => {
  const kitHashes = new Map(walk(KIT_ROOT).map((f) => [hash(f), path.relative(KIT_ROOT, f)]));
  const twins = [];
  for (const id of scaffoldDirs) {
    for (const f of walk(path.join(SCAFFOLDS, id))) {
      const twin = kitHashes.get(hash(f));
      if (twin) twins.push(`${path.relative(SCAFFOLDS, f)} duplicates _kit/${twin}`);
    }
  }
  assert.deepEqual(twins, [], 'a shared file lives once, in the kit');
});
