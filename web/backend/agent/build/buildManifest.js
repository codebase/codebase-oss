/**
 * Per-build artifact manifest (.codebase/build-manifest.json).
 *
 * One JSON document per completed build turn recording what was produced
 * and whether it is fit to publish: source files with SHA-256 hashes,
 * scaffold, model, repair count, preview path, and publish eligibility.
 * Downloads, CDN publish, and audit read this instead of re-deriving
 * state from scattered tables.
 *
 * Best-effort by design: manifest failures must never fail a build, and
 * the manifest lives under .codebase/ which is excluded from user exports.
 */
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('BuildManifest');

export const MANIFEST_RELATIVE_PATH = path.join('.codebase', 'build-manifest.json');

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'out', '.codebase']);
// Hash cap: generated projects are small; anything beyond this is a runaway
// (vendored binaries, media dumps) and gets listed without a hash instead of
// stalling the build pipeline.
const MAX_HASH_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 2000;

async function collectFiles(rootDir) {
  const out = [];
  const walk = async (dir) => {
    if (out.length >= MAX_FILES) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (out.length >= MAX_FILES) return;
      if (entry.name.startsWith('.DS_')) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(abs);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = path.relative(rootDir, abs);
      const stat = await fs.stat(abs);
      let sha256 = null;
      if (stat.size <= MAX_HASH_BYTES) {
        sha256 = createHash('sha256').update(await fs.readFile(abs)).digest('hex');
      }
      out.push({ path: rel, bytes: stat.size, sha256 });
    }
  };
  await walk(rootDir);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Write the manifest for a completed build turn. Returns the manifest (or
 * null on failure) and emits a `build-manifest` event so the JSONL session
 * log carries the audit record even if the file is later overwritten.
 */
export async function writeBuildManifest({ session, validationResult, sendAll }) {
  try {
    const projectDir = session?.projectDir;
    if (!projectDir) return null;

    const files = await collectFiles(projectDir);
    const valid = validationResult?.valid === true;
    const rolledBack = validationResult?.rolledBack === true;
    const manifest = {
      manifestVersion: 1,
      generatedAt: new Date().toISOString(),
      sessionId: session.sessionId ?? null,
      projectId: session.projectId ?? null,
      scaffoldId: session.scaffoldId ?? null,
      projectType: session.projectType ?? null,
      model: session.model ?? null,
      routing: session.currentRoutingReceipt ?? null,
      repairAttempts: validationResult?.repairAttempts ?? 0,
      valid,
      rolledBack,
      // Fit to publish: validation passed and we are not serving a rollback.
      publishEligible: valid && !rolledBack,
      previewPath: session.projectId ? `/preview/${session.projectId}/` : null,
      fileCount: files.length,
      truncated: files.length >= MAX_FILES,
      files,
    };

    const manifestPath = path.join(projectDir, MANIFEST_RELATIVE_PATH);
    await fs.mkdir(path.dirname(manifestPath), { recursive: true });
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

    if (typeof sendAll === 'function') {
      // Event payload omits the file list — the JSONL log needs the audit
      // summary, not megabytes of hashes; the full list lives on disk.
      const { files: _files, ...summary } = manifest;
      sendAll('build-manifest', summary);
    }
    return manifest;
  } catch (err) {
    log.warn('build manifest write failed', {
      sessionId: session?.sessionId,
      error: err?.message,
    });
    return null;
  }
}
