/**
 * Scaffold manifest loader.
 *
 * Each scaffold under web/scaffolding/<id>/ ships a
 * `.codebase/scaffold-manifest.json` file describing its framework,
 * build command, expected entry files, and smoke-test contract. This
 * module reads that manifest and is the single source of truth used by:
 *
 *   - protectedPathGuard.js  → entryFiles → universal protected list
 *   - validator              → expectedEntry / buildOutput / previewMode
 *   - systemPrompt.js        → emit framework + build hints
 *   - scaffoldSmokeTest      → command / expectedDistCount / envRequired
 *   - scaffoldProject.js     → fingerprint check at clone time
 *
 * A routing id may also be a PRESET of a shared base directory (see
 * services/scaffoldPresets.js): the base ships the engine and a manifest
 * listing `presets`, and `presets/<name>/` holds the per-genre files. This
 * module hides that: callers ask about routing ids and get back the merged
 * manifest (`scaffoldId` = routing id, `preset` set), and the registry of
 * known ids expands presets while excluding the base itself, which is not a
 * scaffold anyone can build on.
 *
 * Schema: web/scaffolding/scaffold-manifest.schema.json.
 */

import { promises as fsp } from 'fs';
import fs from 'fs';
import { createHash } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { isPresetBaseDir, presetScaffoldIds, resolveScaffoldSource } from '../services/scaffoldPresets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// web/backend/agent/  →  web/scaffolding/ (also from the compiled dist copy)
import { SCAFFOLDS_ROOT, resolveScaffoldsRoot } from '../lib/scaffoldsRoot.js';
export { SCAFFOLDS_ROOT, resolveScaffoldsRoot };

/** Where a scaffold (and every project cloned from it) keeps its manifest. */
export const MANIFEST_REL = path.join('.codebase', 'scaffold-manifest.json');

/**
 * The shared kit: the codebase:check runner and rule modules under `check/`
 * plus the helper files (engine kernels, synth SFX) that several scaffolds
 * ship. `_kit/preview/` is served by the preview route, never copied. Each lives here once; a manifest's `kit.files`
 * says where a copy lands in the project, and `materialiseKit` writes them
 * when a project is created. The scaffold directories carry no copies.
 */
export const KIT_ROOT = path.join(SCAFFOLDS_ROOT, '_kit');

/** Where a project receives the check runner and rule modules. */
export const KIT_CHECK_REL = path.join('.codebase', 'check');

/**
 * Where a project records the fingerprint of its scaffold's starter files
 * (manifest `starterFiles`): `{ files: { "<path>": "sha256:<hex>" } }`. The
 * `starter-file-still-present` check rule and the engine's untouched-starter
 * gate (agent/starterFiles.js) compare the live files against it.
 */
export const STARTER_FINGERPRINT_REL = path.join('.codebase', 'starter-files.json');

/** @param {Buffer | string} content */
export function starterFingerprint(content) {
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

/**
 * Fingerprint the manifest's `starterFiles` as they stand in `destDir` and
 * write the record; no record when the manifest lists none.
 * @param {string} destDir
 * @param {object | null | undefined} manifest
 * @returns {Promise<string | null>} project-relative path written
 */
export async function writeStarterFingerprint(destDir, manifest) {
  const starters = Array.isArray(manifest?.starterFiles) ? manifest.starterFiles.filter((f) => typeof f === 'string') : [];
  if (starters.length === 0) return null;
  const files = {};
  for (const rel of starters) {
    try {
      files[rel] = starterFingerprint(await fsp.readFile(path.join(destDir, rel)));
    } catch {
      // A starter the scaffold does not ship cannot be "still present".
    }
  }
  const dest = path.join(destDir, STARTER_FINGERPRINT_REL);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.writeFile(dest, `${JSON.stringify({ files }, null, 2)}\n`);
  return STARTER_FINGERPRINT_REL.split(path.sep).join('/');
}

/**
 * @param {object | null | undefined} manifest
 * @returns {Array<{ from: string, to: string }>}
 */
export function kitFilesOf(manifest) {
  const files = manifest?.kit?.files;
  if (!Array.isArray(files)) return [];
  return files.filter((f) => f && typeof f.from === 'string' && typeof f.to === 'string');
}

/**
 * The kit source that materialises at `rel` in a project of this manifest,
 * or null when `rel` is not a kit destination.
 * @param {object | null | undefined} manifest
 * @param {string} rel project-relative path, forward slashes
 * @param {string} [kitRoot]
 */
export function kitSourceFor(manifest, rel, kitRoot = KIT_ROOT) {
  const hit = kitFilesOf(manifest).find((f) => f.to === rel);
  return hit ? path.join(kitRoot, hit.from) : null;
}

/**
 * Where a project file comes from before the project exists: the preset
 * overlay wins, then the scaffold directory, then the kit. Null when the
 * materialised project would not have the file.
 *
 * @param {{ scaffoldRoot: string, presetRoot?: string | null, manifest?: object | null }} source
 * @param {string} rel
 * @param {string} [kitRoot]
 * @returns {string | null} absolute path of the source file
 */
export function resolveScaffoldFile({ scaffoldRoot, presetRoot = null, manifest = null }, rel, kitRoot = KIT_ROOT) {
  for (const root of [presetRoot, scaffoldRoot]) {
    if (root && fs.existsSync(path.join(root, rel))) return path.join(root, rel);
  }
  const kit = kitSourceFor(manifest, rel, kitRoot);
  return kit && fs.existsSync(kit) ? kit : null;
}

/**
 * Copy the kit into a materialised project: the check runner to
 * `.codebase/check/`, every `kit.files` entry to its destination, and the
 * starter-file fingerprint (see writeStarterFingerprint). The one
 * hook both projectService.scaffoldProject and stageScaffold call, so tests
 * and production see the same tree. A missing kit source is a repo defect
 * and throws; the project is left self-contained (nothing imports from the
 * scaffolding tree at runtime).
 *
 * @param {string} destDir
 * @param {object | null | undefined} manifest the project's manifest
 * @param {{ kitRoot?: string }} [opts]
 * @returns {Promise<string[]>} project-relative paths written
 */
export async function materialiseKit(destDir, manifest, { kitRoot = KIT_ROOT } = {}) {
  const resolvedDest = path.resolve(destDir);
  const written = [];
  const checkDest = path.join(resolvedDest, KIT_CHECK_REL);
  await fsp.rm(checkDest, { recursive: true, force: true });
  await fsp.cp(path.join(kitRoot, 'check'), checkDest, { recursive: true });
  written.push(KIT_CHECK_REL.split(path.sep).join('/'));
  for (const { from, to } of kitFilesOf(manifest)) {
    const dest = path.resolve(resolvedDest, to);
    if (!dest.startsWith(resolvedDest + path.sep)) {
      throw new Error(`materialiseKit: kit destination "${to}" escapes the project`);
    }
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(path.join(kitRoot, from), dest);
    written.push(to);
  }
  const fingerprint = await writeStarterFingerprint(resolvedDest, manifest);
  if (fingerprint) written.push(fingerprint);
  return written;
}

/**
 * Where a routing id's files live: the base directory and, for a preset,
 * the overlay directory whose files replace the base's at clone time.
 *
 * @param {string} scaffoldId
 * @param {string} [root] scaffolding root (tests pass a fixture)
 * @returns {{ dir: string, preset: string | null, scaffoldRoot: string, presetRoot: string | null }}
 */
export function resolveScaffoldRoots(scaffoldId, root = SCAFFOLDS_ROOT) {
  const { dir, preset } = resolveScaffoldSource(scaffoldId);
  const scaffoldRoot = path.join(root, dir);
  return {
    dir,
    preset,
    scaffoldRoot,
    presetRoot: preset ? path.join(scaffoldRoot, 'presets', preset) : null,
  };
}

/**
 * Every buildable scaffold id under `root`: each `scaffold-*` directory with a
 * manifest, except that a preset base contributes its preset ids (when their
 * `presets/<name>` directory exists) instead of its own name.
 *
 * @param {string} [root]
 * @returns {string[]} sorted ids
 */
export function scaffoldIdsOnDisk(root = SCAFFOLDS_ROOT) {
  const ids = [];
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return ids;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('scaffold-')) continue;
    if (!fs.existsSync(path.join(root, entry.name, MANIFEST_REL))) continue;
    if (isPresetBaseDir(entry.name)) {
      for (const id of presetScaffoldIds(entry.name)) {
        if (fs.existsSync(resolveScaffoldRoots(id, root).presetRoot)) ids.push(id);
      }
    } else {
      ids.push(entry.name);
    }
  }
  return ids.sort();
}

/**
 * The registry of scaffolds that exist. Cached at first call — scaffolds only
 * change between deploys. This is the ONE answer to "is this a real
 * scaffold?"; validation call sites must use it instead of private hardcoded
 * Sets (which drift — see the scaffold-game and scaffold-vanilla-minimal
 * incidents).
 * @type {Set<string> | null}
 */
let knownIdsCache = null;

/** @returns {Set<string>} every scaffold id present on disk (with manifest). */
export function knownScaffoldIds() {
  if (knownIdsCache) return knownIdsCache;
  knownIdsCache = new Set(scaffoldIdsOnDisk());
  return knownIdsCache;
}

/** @param {unknown} scaffoldId @returns {boolean} */
export function isKnownScaffoldId(scaffoldId) {
  return typeof scaffoldId === 'string' && knownScaffoldIds().has(scaffoldId);
}

/** Manifest sections a preset may override field-by-field rather than whole. */
const PRESET_MERGED_SECTIONS = new Set(['routing', 'prompt', 'model', 'workflow', 'check']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The manifest a project created from `scaffoldId` carries: the base
 * manifest with `scaffoldId` set to the routing id and `preset` recorded,
 * the base-only `presets` table dropped, and this preset's own entries from
 * that table laid over the base (one level deep for the object sections, so
 * a preset states only what differs — typically its routing label/use/avoid).
 *
 * @param {object} baseManifest
 * @param {string} scaffoldId
 * @param {string} preset
 */
export function presetManifest(baseManifest, scaffoldId, preset) {
  const { presets, ...rest } = baseManifest;
  const overrides = isPlainObject(presets) && isPlainObject(presets[preset]) ? presets[preset] : {};
  const merged = { ...rest };
  for (const [key, value] of Object.entries(overrides)) {
    merged[key] = PRESET_MERGED_SECTIONS.has(key) && isPlainObject(value) && isPlainObject(rest[key])
      ? { ...rest[key], ...value }
      : value;
  }
  return { ...merged, scaffoldId, preset };
}

/**
 * Load the manifest for a scaffold by its routing id.
 *
 * @param {string} scaffoldId — e.g. 'scaffold-next' or 'scaffold-3d-arena'
 * @returns {Promise<object | null>} parsed manifest, or null if missing/invalid
 */
export async function loadScaffoldManifest(scaffoldId) {
  if (!scaffoldId || typeof scaffoldId !== 'string') return null;
  const { dir, preset, scaffoldRoot } = resolveScaffoldRoots(scaffoldId);
  const manifestPath = path.join(scaffoldRoot, MANIFEST_REL);
  try {
    const raw = await fsp.readFile(manifestPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (preset) return presetManifest(parsed, scaffoldId, preset);
    if (parsed.scaffoldId !== dir) {
      // Drift between directory name and manifest contents is a bug
      // worth surfacing rather than silently accepting.
      return { ...parsed, _warning: `manifest scaffoldId "${parsed.scaffoldId}" does not match directory "${dir}"` };
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Load the manifest from a CLONED project's `.codebase/scaffold-manifest.json`,
 * not from the source scaffold. Used by the validator and guard at runtime —
 * the project carries its own manifest copy after clone.
 *
 * @param {string} projectRoot — absolute path to the project root
 * @returns {Promise<object | null>}
 */
export async function loadProjectManifest(projectRoot) {
  if (!projectRoot) return null;
  const manifestPath = path.join(projectRoot, MANIFEST_REL);
  try {
    const raw = await fsp.readFile(manifestPath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * List every buildable scaffold on disk along with its manifest. A preset
 * appears under its routing id with `presetRoot` set; `scaffoldRoot` is the
 * shared base. Used by the smoke-test harness to iterate.
 *
 * @returns {Promise<Array<{ scaffoldId: string, manifestPath: string, manifest: object | null, scaffoldRoot: string, presetRoot: string | null }>>}
 */
export async function listAllScaffolds() {
  const out = [];
  for (const scaffoldId of scaffoldIdsOnDisk()) {
    const { scaffoldRoot, presetRoot } = resolveScaffoldRoots(scaffoldId);
    out.push({
      scaffoldId,
      scaffoldRoot,
      presetRoot,
      manifestPath: path.join(scaffoldRoot, MANIFEST_REL),
      manifest: await loadScaffoldManifest(scaffoldId),
    });
  }
  return out;
}

/**
 * Verify the on-disk shape of a scaffold matches its manifest. Used at
 * clone time by scaffoldProject.js — we want to fail loud if the
 * scaffold itself has drifted, rather than silently shipping a broken
 * copy to the user.
 *
 * @param {string} scaffoldRoot — absolute path to the scaffold directory
 * @param {object} manifest — parsed manifest
 * @param {string | null} [presetRoot] — overlay directory whose files also satisfy entryFiles
 * @returns {Promise<{ ok: boolean, missing: string[], extras: string[] }>}
 */
export async function verifyScaffoldIntegrity(scaffoldRoot, manifest, presetRoot = null) {
  if (!manifest || !Array.isArray(manifest.entryFiles)) {
    return { ok: false, missing: [], extras: [], reason: 'manifest missing or invalid' };
  }
  const present = async (abs) => {
    try {
      await fsp.access(abs);
      return true;
    } catch {
      return false;
    }
  };
  const missing = [];
  for (const rel of manifest.entryFiles) {
    if (await present(path.join(scaffoldRoot, rel))) continue;
    if (presetRoot && await present(path.join(presetRoot, rel))) continue;
    // A kit destination is materialised at clone time; its source must exist.
    const kit = kitSourceFor(manifest, rel);
    if (kit && await present(kit)) continue;
    missing.push(rel);
  }
  // node_modules check: if manifest claims preinstalled, verify it.
  if (manifest.preinstalledModules) {
    const nm = path.join(scaffoldRoot, 'node_modules');
    try {
      const stat = await fsp.stat(nm);
      if (!stat.isDirectory()) missing.push('node_modules');
    } catch {
      missing.push('node_modules');
    }
  }
  return {
    ok: missing.length === 0,
    missing,
    reason: missing.length > 0 ? `scaffold integrity check failed: missing ${missing.join(', ')}` : null,
  };
}

/**
 * Turn a copied base tree into one preset's project: drop the other presets,
 * overlay this preset's files onto the root, and write the project manifest
 * under the routing id. `destDir` must already hold a copy of the base.
 *
 * @param {string} destDir
 * @param {{ scaffoldId: string, preset: string, presetRoot: string, manifest: object | null }} opts
 *   `manifest` is the base manifest; a fixture without one gets no manifest written.
 */
export async function applyScaffoldPreset(destDir, { scaffoldId, preset, presetRoot, manifest }) {
  await fsp.rm(path.join(destDir, 'presets'), { recursive: true, force: true });
  await fsp.cp(presetRoot, destDir, { recursive: true, force: true });
  if (!manifest) return;
  await fsp.writeFile(
    path.join(destDir, MANIFEST_REL),
    `${JSON.stringify(presetManifest(manifest, scaffoldId, preset), null, 2)}\n`,
  );
}

/**
 * Materialise a scaffold exactly as a project would receive it: the base
 * tree (minus node_modules) with the preset overlaid, if any, and the kit
 * copied in. For tests and tools that need a runnable copy; projectService
 * has its own copy-on-write fast path for the base and shares
 * applyScaffoldPreset and materialiseKit.
 *
 * @param {string} scaffoldId routing id
 * @param {string} destDir empty or non-existent directory
 * @returns {Promise<string>} destDir
 */
export async function stageScaffold(scaffoldId, destDir) {
  const { scaffoldRoot, presetRoot, preset } = resolveScaffoldRoots(scaffoldId);
  await fsp.cp(scaffoldRoot, destDir, {
    recursive: true,
    filter: (source) => path.basename(source) !== 'node_modules',
  });
  const manifest = JSON.parse(await fsp.readFile(path.join(scaffoldRoot, MANIFEST_REL), 'utf-8'));
  if (preset) {
    await applyScaffoldPreset(destDir, { scaffoldId, preset, presetRoot, manifest });
  }
  await materialiseKit(destDir, manifest);
  return destDir;
}
