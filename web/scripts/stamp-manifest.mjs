/**
 * Record a passed health run in scaffold manifests (`lastTestedAt`,
 * `lastTestedSha`, `lastTestedStages`). Kept free of imports from the backend
 * so the zero-dependency node:test scripts can exercise it.
 */
import fs from 'node:fs';
import path from 'node:path';

const MANIFEST_REL = path.join('.codebase', 'scaffold-manifest.json');

/** @returns {object} a new manifest object with the tested-at fields set */
export function stampManifest(manifest, { at, sha, stages }) {
  return { ...manifest, lastTestedAt: at, lastTestedSha: sha, lastTestedStages: [...stages].sort() };
}

/**
 * Decide which manifest files a health run proved. A plain scaffold is its
 * own directory. Preset ids share one base directory, which is only stamped
 * when every preset of that base passed in this run — a base cannot be
 * "tested" while one of its genres is broken.
 *
 * @param {Array<{id: string, ok: boolean, stages: Record<string, {ok: boolean, skipped?: string}>}>} results
 * @param {(id: string) => {dir: string, preset: string|null}} resolve
 * @returns {Array<{dir: string, stages: string[], ids: string[]}>}
 */
export function provenDirectories(results, resolve) {
  const byDir = new Map();
  for (const r of results) {
    const { dir, preset } = resolve(r.id);
    const entry = byDir.get(dir) || { dir, ok: true, stages: null, ids: [], presets: new Set() };
    entry.ok = entry.ok && r.ok;
    entry.ids.push(r.id);
    if (preset) entry.presets.add(preset);
    const ran = Object.entries(r.stages || {}).filter(([, s]) => s.ok && !s.skipped).map(([k]) => k);
    entry.stages = entry.stages ? entry.stages.filter((s) => ran.includes(s)) : ran;
    byDir.set(dir, entry);
  }
  return [...byDir.values()]
    .filter((e) => e.ok && e.stages.length > 0)
    .map(({ dir, stages, ids }) => ({ dir, stages: [...stages].sort(), ids }));
}

/** Write the stamps to disk; returns the manifest paths written. */
export function recordHealth(results, { root, resolve, at, sha, allPresets }) {
  const written = [];
  for (const proven of provenDirectories(results, resolve)) {
    const manifestPath = path.join(root, proven.dir, MANIFEST_REL);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const expected = allPresets ? allPresets(proven.dir) : null;
    if (expected && expected.length > 0) {
      const tested = new Set(proven.ids.map((id) => resolve(id).preset));
      if (!expected.every((p) => tested.has(p))) continue;
    }
    fs.writeFileSync(manifestPath, `${JSON.stringify(stampManifest(manifest, { at, sha, stages: proven.stages }), null, 2)}\n`);
    written.push(manifestPath);
  }
  return written;
}
