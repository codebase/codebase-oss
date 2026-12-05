/**
 * Scaffold registry — every manifest validates and carries every field the
 * engine reads.
 *
 * History: adding a scaffold used to require touching ~8 hardcoded lists.
 * Two real incidents came from missing one: scaffold-game was rejected at
 * clone time by projectService's private list, and scaffold-vanilla-minimal
 * silently fell back to plain vanilla in buildPreparation for months. The
 * lists are now fields in each scaffold's manifest, loaded once by
 * services/scaffoldRegistry.js, which refuses to load an invalid manifest.
 * This suite is where that refusal surfaces first.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
// @ts-expect-error JS module imported into TS test
import { scaffoldIdsOnDisk } from '../agent/scaffoldManifest.js';
// @ts-expect-error JS module imported into TS test
import { isPresetBaseDir, presetScaffoldIds } from '../services/scaffoldPresets.js';
// @ts-expect-error JS module imported into TS test
import {
  allScaffolds,
  byFamily,
  defaultScaffoldId,
  getScaffold,
  orientationOf,
  routableScaffolds,
} from '../services/scaffoldRegistry.js';

const BACKEND = path.resolve(__dirname, '..');
const SCAFFOLDS_ROOT = path.resolve(BACKEND, '..', 'scaffolding');

/** Every scaffold-* directory, including a preset base such as scaffold-3d. */
const diskDirs: string[] = readdirSync(SCAFFOLDS_ROOT, { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name.startsWith('scaffold-'))
  .map((e) => e.name);

/**
 * Every buildable routing id: a preset base contributes its preset ids
 * (scaffold-3d → scaffold-3d-arena, …) rather than its own name, because the
 * base without a preset is an engine, not a project anyone can build on.
 */
const diskScaffolds: string[] = scaffoldIdsOnDisk(SCAFFOLDS_ROOT);

describe('scaffold registry', () => {
  it('every scaffold directory ships a manifest whose id matches the directory', () => {
    for (const id of diskDirs) {
      const manifestPath = path.join(SCAFFOLDS_ROOT, id, '.codebase', 'scaffold-manifest.json');
      expect(existsSync(manifestPath), `${id} is missing .codebase/scaffold-manifest.json`).toBe(true);
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      expect(manifest.scaffoldId, `${id}: manifest scaffoldId drifted from directory name`).toBe(id);
      // A preset base declares its presets; a plain scaffold never does.
      expect(typeof manifest.presets === 'object' && manifest.presets !== null, `${id}: manifest.presets disagrees with presets/ on disk`)
        .toBe(isPresetBaseDir(id));
      if (isPresetBaseDir(id)) {
        const onDisk = readdirSync(path.join(SCAFFOLDS_ROOT, id, 'presets')).sort();
        expect(Object.keys(manifest.presets).sort()).toEqual(onDisk);
        expect(presetScaffoldIds(id).sort()).toEqual(onDisk.map((p) => `${id}-${p}`).sort());
      }
    }
  });

  it('a preset base is never itself a buildable scaffold id', () => {
    for (const dir of diskDirs.filter(isPresetBaseDir)) {
      expect(diskScaffolds, `${dir} must be expanded into its presets`).not.toContain(dir);
    }
  });

  it('loads every scaffold on disk and nothing else', async () => {
    const { knownScaffoldIds } = await import('../agent/scaffoldManifest.js');
    expect(allScaffolds().map((e: { id: string }) => e.id)).toEqual([...diskScaffolds].sort());
    for (const id of diskScaffolds) expect(knownScaffoldIds().has(id), `${id} not in knownScaffoldIds()`).toBe(true);
  });

  it('every entry carries the fields the engine reads', () => {
    for (const entry of allScaffolds()) {
      const m = entry.manifest;
      expect(['static', 'built-frontend', 'nextjs'], `${entry.id}: projectType`).toContain(m.projectType);
      expect(['app', 'game', 'base'], `${entry.id}: routing.family`).toContain(m.routing.family);
      expect(['direct', 'planned'], `${entry.id}: workflow.mode`).toContain(m.workflow.mode);
      expect(typeof m.workflow.prebuildPlan, `${entry.id}: workflow.prebuildPlan`).toBe('boolean');
      expect(Array.isArray(m.prompt.digest.files), `${entry.id}: prompt.digest.files`).toBe(true);
      if (m.prompt.orientation) {
        expect(orientationOf(entry.id), `${entry.id}: orientation text`).toMatch(/^## This project/);
      }
    }
  });

  it('the router sees every non-pin-only scaffold, and only those, in a stable order', () => {
    const routable = routableScaffolds();
    const ids = routable.map((e: { id: string }) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of allScaffolds()) {
      expect(ids.includes(entry.id), entry.id).toBe(!entry.manifest.routing.pinOnly);
    }
    const orders = routable.map((e: { manifest: { routing: { order: number } } }) => e.manifest.routing.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it('declares one emergency default per kind and one Base scaffold', () => {
    for (const kind of ['app', 'game', '3d-game']) {
      const id = defaultScaffoldId(kind);
      expect(getScaffold(id), `default ${kind}`).not.toBeNull();
    }
    expect(getScaffold(defaultScaffoldId('app')).manifest.routing.family).toBe('app');
    expect(getScaffold(defaultScaffoldId('game')).manifest.routing.family).toBe('game');
    expect(byFamily('base').map((e: { id: string }) => e.id)).toHaveLength(1);
    expect(byFamily('base')[0].manifest.routing.pinOnly).toBe(true);
  });

  it('does not fail Next production builds on import formatting alone', () => {
    const eslintConfig = readFileSync(path.join(SCAFFOLDS_ROOT, 'scaffold-next', 'eslint.config.mjs'), 'utf8');
    expect(eslintConfig).toMatch(/"sort-imports":\s*\[\s*"warn"/);
  });

  it('uses the TypeScript compiler instead of the obsolete tsc package', () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(SCAFFOLDS_ROOT, 'scaffold-next', 'package.json'), 'utf8'),
    );
    expect(packageJson.devDependencies).toHaveProperty('typescript');
    expect(packageJson.devDependencies).not.toHaveProperty('tsc');
  });
});
