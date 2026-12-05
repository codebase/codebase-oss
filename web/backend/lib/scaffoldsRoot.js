/**
 * Where `web/scaffolding` is, from wherever the backend runs.
 *
 * In source a module under web/backend/<dir>/ reaches it with `../..`, but
 * production also runs the compiled copy under web/backend/dist/ (server.js
 * imports the tRPC router from there, which pulls in the scaffold modules),
 * where `../..` is web/backend and a fixed path pointed at a directory that
 * does not exist. That took production down at boot on 2026-10-03. Walk up
 * from the caller until the directory holding the manifest schema appears.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * @param {string} [fromDir] directory to start from (defaults to this module's)
 * @returns {string} absolute path of web/scaffolding
 */
export function resolveScaffoldsRoot(fromDir = HERE) {
  let dir = fromDir;
  for (let i = 0; i < 6; i += 1) {
    const candidate = path.join(dir, 'scaffolding');
    if (fs.existsSync(path.join(candidate, 'scaffold-manifest.schema.json'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Keep the historical answer so a missing checkout fails with the path it always named.
  return path.resolve(fromDir, '..', '..', 'scaffolding');
}

export const SCAFFOLDS_ROOT = resolveScaffoldsRoot();
