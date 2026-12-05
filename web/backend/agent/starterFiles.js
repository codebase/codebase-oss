/**
 * Which of the scaffold's starter files a project still carries unchanged.
 *
 * Each scaffold names its demo files in the manifest (`starterFiles`, the
 * root page first) and project creation fingerprints them into
 * `.codebase/starter-files.json`. The build gate and the live-preview
 * reminder used to recognise an untouched starter by heading text
 * ("Overview", "<Checklist />"); they now ask this module, which answers
 * from the fingerprint and knows nothing about any scaffold's copy.
 */
import { promises as fs } from 'fs';
import path from 'path';
import { STARTER_FINGERPRINT_REL, starterFingerprint } from './scaffoldManifest.js';

/**
 * The recorded starter fingerprint, or null when the project has none
 * (created before fingerprints existed, or a scaffold without starterFiles).
 * @param {string} projectDir
 * @returns {Promise<Record<string, string> | null>}
 */
export async function readStarterFingerprint(projectDir) {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(projectDir, STARTER_FINGERPRINT_REL), 'utf-8'));
    return raw && typeof raw.files === 'object' && raw.files ? raw.files : null;
  } catch {
    return null;
  }
}

/**
 * Starter files still byte-identical to the scaffold copy, in manifest
 * order (the root page first). Null when the project has no fingerprint, so
 * a caller can fall back to its legacy heuristic for older projects.
 * @param {string} projectDir
 * @returns {Promise<string[] | null>}
 */
export async function untouchedStarterFiles(projectDir) {
  const recorded = await readStarterFingerprint(projectDir);
  if (!recorded) return null;
  const untouched = [];
  for (const [rel, hash] of Object.entries(recorded)) {
    try {
      if (starterFingerprint(await fs.readFile(path.join(projectDir, rel))) === hash) untouched.push(rel);
    } catch {
      // Deleted starters are replaced starters.
    }
  }
  return untouched;
}

/**
 * Is `rel` the scaffold's starter, unchanged? `null` when the project has no
 * fingerprint (the caller decides by its own heuristic).
 * @param {string} projectDir @param {string} rel
 * @returns {Promise<boolean | null>}
 */
export async function isUntouchedStarter(projectDir, rel) {
  const untouched = await untouchedStarterFiles(projectDir);
  return untouched === null ? null : untouched.includes(rel);
}
