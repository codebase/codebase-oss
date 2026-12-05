/**
 * Routing id → scaffold source. The ONE place that knows a routing id may be
 * a preset of a shared base directory rather than a directory of its own.
 *
 * The five instant-tier 3D games share one engine (web/scaffolding/scaffold-3d):
 * kernel, input, SFX, persistence, vendored Three.js, checker, types and docs
 * are identical, and only the shell (index.html), the reference game
 * (src/main.js) and the design note differ. Those live in
 * `scaffold-3d/presets/<preset>/` and are overlaid onto a copy of the base
 * when a project is created.
 *
 * The table is a VIEW over the manifests: a base directory's manifest names
 * its presets (`presets: { arena: {...}, ... }`) and the routing id of each is
 * `<base id>-<preset>`. Nothing here is hand-maintained.
 *
 * Zero imports beyond node:fs/path on purpose: the zero-dependency node:test
 * scripts under web/scripts read this file too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {{ dir: string, preset: string }} ScaffoldPreset */

// web/backend/services/  →  web/scaffolding/
import { SCAFFOLDS_ROOT } from '../lib/scaffoldsRoot.js';

/**
 * Read every base manifest that declares presets and expand them.
 * @param {string} [root]
 * @returns {Record<string, ScaffoldPreset>}
 */
function scanPresets(root = SCAFFOLDS_ROOT) {
  /** @type {Record<string, ScaffoldPreset>} */
  const out = {};
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('scaffold-')) continue;
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(root, entry.name, '.codebase', 'scaffold-manifest.json'), 'utf8'));
    } catch {
      continue;
    }
    const names = Array.isArray(manifest.presets)
      ? manifest.presets
      : (manifest.presets && typeof manifest.presets === 'object' ? Object.keys(manifest.presets) : []);
    for (const preset of names) {
      out[`${entry.name}-${preset}`] = { dir: entry.name, preset };
    }
  }
  return out;
}

/** @type {Readonly<Record<string, ScaffoldPreset>>} */
export const SCAFFOLD_PRESETS = Object.freeze(scanPresets());

/**
 * Where a routing id's files live under web/scaffolding/.
 * A plain scaffold is its own directory with no preset.
 *
 * @param {string} scaffoldId
 * @returns {{ dir: string, preset: string | null }}
 */
export function resolveScaffoldSource(scaffoldId) {
  const hit = SCAFFOLD_PRESETS[scaffoldId];
  return hit ? { dir: hit.dir, preset: hit.preset } : { dir: scaffoldId, preset: null };
}

/** Routing ids whose files come from `dir` as presets, in manifest order. */
export function presetScaffoldIds(dir) {
  return Object.entries(SCAFFOLD_PRESETS)
    .filter(([, source]) => source.dir === dir)
    .map(([id]) => id);
}

/** True when `dir` is a shared base that exists only to host presets. */
export function isPresetBaseDir(dir) {
  return presetScaffoldIds(dir).length > 0;
}
