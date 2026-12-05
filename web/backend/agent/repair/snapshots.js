/**
 * Repair source snapshots: hashing the user-owned tree before and after a
 * repair turn, and preserving failed QA candidates under .git for debugging.
 */
import path from 'path';
import { createReadStream, promises as fs } from 'fs';
import { createHash } from 'crypto';
import { createLogger } from '../../lib/logger.js';
import { effectiveProjectType } from './checks.js';

const log = createLogger('BuildRepairLoop');

// Keep diagnostic snapshots under Git's private directory. `git add -A` is
// used for repair commits, so storing these under the working tree previously
// committed entire failed candidates (including .next) into user projects.
const FAILED_CANDIDATES_DIR = path.join('.git', 'codebase-failed-candidates');

const LEGACY_FAILED_CANDIDATES_DIR = path.join('.codebase', 'failed-candidates');

// Skip generated output too — a candidate snapshot exists to debug the model's
// source, and copying dist/.svelte-kit/coverage multiplied snapshot size for
// no diagnostic value.
const SNAPSHOT_SKIP_DIRS = new Set([
  '.cache', '.git', '.next', '.svelte-kit', '.turbo', '.vite',
  'build', 'coverage', 'dist', 'node_modules', 'out',
]);

// Unbounded snapshot growth: every failed QA pass copied the whole tree with
// no retention limit. Keep the most recent few — enough to debug a session,
// bounded on disk.
const MAX_FAILED_CANDIDATE_SNAPSHOTS = 5;

export async function pruneFailedCandidateSnapshots(projectDir, keep = MAX_FAILED_CANDIDATE_SNAPSHOTS) {
  const root = path.join(projectDir, FAILED_CANDIDATES_DIR);
  let entries;
  try {
    entries = (await fs.readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(); // names begin with an ISO timestamp — lexicographic == chronological
  } catch { return []; }
  const excess = entries.slice(0, Math.max(0, entries.length - keep));
  for (const name of excess) {
    try { await fs.rm(path.join(root, name), { recursive: true, force: true }); } catch { /* best effort */ }
  }
  return excess;
}

const REPAIR_SOURCE_SKIP_DIRS = new Set([
  '.cache',
  '.git',
  '.next',
  '.svelte-kit',
  '.turbo',
  '.vite',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
]);

const REPAIR_ROOT_METADATA_DIRS = new Set(['.beads', '.codebase', '.phrase']);

const REPAIR_SOURCE_SKIP_FILES = new Set(['AGENTS.md', 'CONVERSATION.md', 'plan.md']);

function isGeneratedRepairFile(fileName) {
  return fileName === '.eslintcache'
    || fileName === 'next-env.d.ts'
    || fileName.endsWith('.tsbuildinfo');
}

async function hashFile(filePath) {
  const hash = createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return hash.digest('hex');
}

/**
 * Capture user-owned source/config state for one repair attempt. Platform
 * transcripts, task state, generated output, caches, and dependency trees are
 * deliberately excluded so they cannot masquerade as a source repair.
 */
export async function snapshotRepairSource(projectDir) {
  const snapshot = new Map();
  const walk = async (dir, prefix = '') => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (
        entry.isDirectory()
        && (REPAIR_SOURCE_SKIP_DIRS.has(entry.name)
          || (!prefix && REPAIR_ROOT_METADATA_DIRS.has(entry.name)))
      ) continue;
      if (entry.isFile() && isGeneratedRepairFile(entry.name)) continue;
      if (!prefix && entry.isFile() && REPAIR_SOURCE_SKIP_FILES.has(entry.name)) continue;
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, relativePath);
      } else if (entry.isFile()) {
        snapshot.set(relativePath, await hashFile(fullPath));
      }
    }
  };
  await walk(projectDir);
  return snapshot;
}

export function diffRepairSourceSnapshots(before = new Map(), after = new Map()) {
  const changed = new Set();
  for (const [filePath, hash] of before) {
    if (after.get(filePath) !== hash) changed.add(filePath);
  }
  for (const filePath of after.keys()) {
    if (!before.has(filePath)) changed.add(filePath);
  }
  return [...changed].sort();
}

function safeSnapshotSegment(value, fallback = 'candidate') {
  const text = String(value || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return text || fallback;
}

function qaReasonFromWarnings(warnings = []) {
  const joined = warnings.map((warning) => String(warning || '')).join('\n');
  return joined.match(/\bbrowser-[a-z-]+\b/)?.[0]
    || joined.match(/\b(build-error|render-error|empty-body|missing-entry|qa-failed)\b/)?.[0]
    || 'qa-failed';
}

async function copyCandidateTree(projectDir, destDir, currentDir = projectDir) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const sourcePath = path.join(currentDir, entry.name);
    const rel = path.relative(projectDir, sourcePath);
    if (!rel) continue;
    if (SNAPSHOT_SKIP_DIRS.has(entry.name)) continue;
    if (rel === FAILED_CANDIDATES_DIR || rel.startsWith(`${FAILED_CANDIDATES_DIR}${path.sep}`)) continue;
    if (rel === LEGACY_FAILED_CANDIDATES_DIR || rel.startsWith(`${LEGACY_FAILED_CANDIDATES_DIR}${path.sep}`)) continue;

    const targetPath = path.join(destDir, rel);
    if (entry.isDirectory()) {
      await fs.mkdir(targetPath, { recursive: true });
      await copyCandidateTree(projectDir, destDir, sourcePath);
    } else if (entry.isFile()) {
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.copyFile(sourcePath, targetPath);
    }
  }
}

export async function preserveQaFailedCandidate({
  session,
  projectDir = session?.projectDir,
  projectId = session?.projectId,
  repairAttempt = 0,
  warnings = [],
  sendAll,
} = {}) {
  if (!projectDir) return null;
  const reason = qaReasonFromWarnings(warnings);
  const startedAt = new Date().toISOString();
  const snapshotName = [
    startedAt.replace(/[:.]/g, '-'),
    `attempt-${repairAttempt}`,
    safeSnapshotSegment(reason),
  ].join('-');
  const snapshotDir = path.join(projectDir, FAILED_CANDIDATES_DIR, snapshotName);
  const filesDir = path.join(snapshotDir, 'files');

  try {
    await fs.mkdir(filesDir, { recursive: true });
    await copyCandidateTree(projectDir, filesDir);
    const metadata = {
      projectId,
      sessionId: session?.sessionId || null,
      model: session?.model || null,
      provider: session?.provider || null,
      scaffoldId: session?.scaffoldId || null,
      projectType: effectiveProjectType(session || {}),
      repairAttempt,
      reason,
      warnings: warnings.map((warning) => String(warning || '')).filter(Boolean).slice(0, 20),
      createdAt: startedAt,
    };
    await fs.writeFile(path.join(snapshotDir, 'metadata.json'), JSON.stringify(metadata, null, 2));
    if (session) {
      session.qaFailedCandidates = Array.isArray(session.qaFailedCandidates) ? session.qaFailedCandidates : [];
      session.qaFailedCandidates.push({
        path: snapshotDir,
        repairAttempt,
        reason,
        createdAt: startedAt,
      });
    }
    sendAll?.('progress', {
      message: `Saved failed QA candidate at ${path.relative(projectDir, snapshotDir)}`,
      data: 'qa-failed-candidate-saved',
    });
    await pruneFailedCandidateSnapshots(projectDir);
    return snapshotDir;
  } catch (err) {
    log.warn('Failed to preserve QA candidate snapshot', {
      sessionId: session?.sessionId,
      error: err?.message || String(err),
    });
    return null;
  }
}
