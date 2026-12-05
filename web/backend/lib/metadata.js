/**
 * Project metadata file helpers.
 *
 * The metadata file was renamed to .codebase-metadata.json.
 * All reads fall back to the legacy name for backward compatibility with existing projects.
 */

import { promises as fs } from 'fs';
import path from 'path';

export const METADATA_FILE = '.codebase-metadata.json';
const LEGACY_METADATA_FILE = '.polyvibe-metadata.json';

/**
 * Resolve the metadata file path for a project directory.
 * Returns the new name if it exists, otherwise the legacy name if it exists, otherwise the new name (for creation).
 */
export async function resolveMetadataPath(projectDir) {
  const newPath = path.join(projectDir, METADATA_FILE);
  try {
    await fs.access(newPath);
    return newPath;
  } catch {
    // New file doesn't exist — check for legacy
    const legacyPath = path.join(projectDir, LEGACY_METADATA_FILE);
    try {
      await fs.access(legacyPath);
      return legacyPath;
    } catch {
      // Neither exists — return new name for creation
      return newPath;
    }
  }
}

/**
 * Read metadata from a project directory (checks both filenames).
 * @returns {object|null} Parsed metadata or null if not found.
 */
export async function readMetadata(projectDir) {
  const metaPath = await resolveMetadataPath(projectDir);
  try {
    const raw = await fs.readFile(metaPath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Write metadata to a project directory (always uses the new filename).
 */
export async function writeMetadata(projectDir, data) {
  const metaPath = path.join(projectDir, METADATA_FILE);
  await fs.writeFile(metaPath, JSON.stringify(data, null, 2), 'utf-8');

  // If legacy file exists alongside, remove it
  const legacyPath = path.join(projectDir, LEGACY_METADATA_FILE);
  try {
    await fs.unlink(legacyPath);
  } catch {
    // Doesn't exist — fine
  }
}
