/**
 * Gallery Service
 *
 * Manages publishing projects to the gallery, listing published projects,
 * forking templates, and serving gallery snapshots.
 *
 * All data operations go through Convex.
 */
import fs from 'fs-extra';
import path from 'path';
import { makeFunctionReference } from 'convex/server';
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { projectService } from './projectService.js';
import { userDirName } from '../lib/projectPaths.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('Gallery');

// SDK references work from both services/ and dist/services/. Authorization
// remains enforced by the Convex function, not by the reference's import path.

/** Internal files that must never become public gallery source. */
const SNAPSHOT_EXCLUDE = new Set([
  'AGENTS.md', 'CONTEXT.md', 'CONVERSATION.md', 'RULES.md', 'plan.md',
  'node_modules',
]);

const GALLERY_DIR = '__gallery__';

function getGalleryBase() {
  return path.join(projectService.baseOutputDir, GALLERY_DIR);
}

/** Extensions the SAST scanner accepts. Kept in sync with sastScanner.js. */
const SAST_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.html', '.htm', '.vue', '.svelte', '.py', '.sql']);
const SAST_SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'build', '.git', '.codebase', 'coverage']);

/** Collect {path, content} pairs for in-memory SAST scanning. */
async function collectSourceFilesForSast(rootDir, dir = rootDir, out = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (SAST_SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectSourceFilesForSast(rootDir, full, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!SAST_EXT.has(ext)) continue;
      try {
        const content = await fs.readFile(full, 'utf-8');
        out.push({ path: path.relative(rootDir, full), content });
      } catch {
        // Skip unreadable files
      }
    }
  }
  return out;
}

/**
 * Copy project files to a snapshot directory, excluding system files.
 */
export async function createSnapshot(sourceDir, destDir) {
  await fs.emptyDir(destDir);

  const copyDirectory = async (srcDir, dstDir) => {
    await fs.ensureDir(dstDir);
    const entries = await fs.readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SNAPSHOT_EXCLUDE.has(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;

      const src = path.join(srcDir, entry.name);
      const dst = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        await copyDirectory(src, dst);
      } else if (entry.isFile()) {
        await fs.copyFile(src, dst);
      }
    }
  };

  await copyDirectory(sourceDir, destDir);
}

/**
 * Publish a project to the gallery.
 * Runs a security scan before publishing — critical findings block publish.
 */
/**
 * False only when `projectPath` lies under the generated-projects root but
 * outside the caller's folder. Paths elsewhere (seeded fixtures) keep the
 * previous behaviour of not being folder-checked.
 */
export function isOwnProjectPath(userId, projectPath, baseOutputDir = projectService.baseOutputDir) {
  if (!baseOutputDir || !projectPath) return true;
  const base = path.resolve(baseOutputDir);
  const resolved = path.resolve(projectPath);
  const relative = path.relative(base, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return true;
  const owner = relative.split(path.sep)[0];
  const name = userDirName(userId);
  // The legacy raw-id folder still belongs to this user until it migrates.
  return Boolean(name) && (owner === name || owner === userId);
}

export async function publishProject(userId, projectId, { title, description, tags }) {
  const project = await projectService.getProject(projectId);
  if (!project) throw new Error('Project not found');

  if (!await fs.pathExists(project.path)) {
    throw new Error('Project directory not found on disk');
  }

  // Verify ownership: a project under the projects root must sit in the
  // caller's own folder. Compare against userDirName rather than parsing an
  // id back out of the path — wallet ids (`x402:0x…`) are rewritten on disk.
  if (!isOwnProjectPath(userId, project.path)) {
    throw new Error('Not your project');
  }

  // ── SAST pattern scan (Q-22) ──
  // Fast in-memory pass over project source files. Runs before the heavier
  // directory-scan so critical findings (hardcoded secrets, eval, shell
  // injection, SQL concat) block publish even if npm audit is slow/offline.
  try {
    const { scan: sastScan, hasCritical, buildPublishBlockError } = await import('./sastScanner.js');
    const files = await collectSourceFilesForSast(project.path);
    const { findings: sastFindings } = sastScan(files);
    if (hasCritical(sastFindings)) {
      const err = buildPublishBlockError(sastFindings);
      const detail = err.findings
        .map((f) => `• ${f.rule} (${f.file}:${f.line}) — ${f.message}`)
        .join('\n');
      const e = new Error(`${err.message}\n\n${detail}`);
      e.code = err.code;
      e.findings = err.findings;
      throw e;
    }
  } catch (err) {
    if (err && err.code === 'sast_critical_findings') throw err;
    log.warn('SAST scan failed, falling through to securityScanService', { error: err?.message });
  }

  // ── Security scan before publish (dependency audit + patterns) ──
  let securityScan = { score: 'pass', findings: [], summary: { total: 0, critical: 0, high: 0, medium: 0, low: 0 } };
  try {
    const { scanProject } = await import('./securityScanService.js');
    securityScan = await scanProject(project.path);
    log.info('Security scan result', { projectId, score: securityScan.score, findings: securityScan.summary });
  } catch (err) {
    log.warn('Security scan failed, allowing publish with unknown status', { error: err.message });
    securityScan.score = 'unknown';
  }

  // Block publish on critical findings
  if (securityScan.score === 'fail') {
    const criticalFindings = securityScan.findings
      .filter(f => f.severity === 'critical')
      .map(f => `• ${f.description}${f.file ? ` (${f.file}:${f.line})` : ''}\n  Fix: ${f.remediation}`)
      .join('\n');

    throw new Error(
      `Security scan failed — critical issues found:\n\n${criticalFindings}\n\n` +
      `Fix these issues and try publishing again.`
    );
  }

  const { readMetadata, writeMetadata } = await import('../lib/metadata.js');
  let meta = (await readMetadata(project.path)) || {};

  // Create gallery snapshot
  const snapshotDir = path.join(getGalleryBase(), projectId);
  await createSnapshot(project.path, snapshotDir);

  const publishTitle = title || project.name || 'Untitled';
  const publishDesc = (description || '').slice(0, 500);
  const originalPrompt = meta.originalPrompt || meta.prompt || '';

  // Security badge: 'verified' (pass), 'warnings' (warn), 'unknown' (scan failed)
  const securityBadge = securityScan.score === 'pass' ? 'verified'
    : securityScan.score === 'warn' ? 'warnings'
    : 'unknown';

  // Q-48 trust signals: sast clean status + known scaffold identifier
  const sastClean = securityScan.score === 'pass' || securityScan.score === 'warn';
  const scaffoldId = meta.scaffoldId || meta.scaffold || undefined;

  const publishedId = await convexMutation(makeFunctionReference('gallery:publish'), {
    projectId, userId, title: publishTitle,
    description: publishDesc, originalPrompt,
    tags: tags || [],
    sourceProjectDir: projectService.toRelativePath(project.path),
    snapshotDir: projectService.toRelativePath(snapshotDir),
    model: meta.model || undefined,
    provider: meta.provider || undefined,
    securityBadge,
    sastClean,
    scaffoldId,
    // publisherVerified is filled by identity subsystem when available; default false
    publisherVerified: !!meta.publisherVerified,
  });
  if (!publishedId) {
    throw new Error('Convex publish did not create or update a gallery record');
  }

  // Mark published in metadata (include security scan results)
  meta.published = true;
  meta.publishedAt = new Date().toISOString();
  meta.securityScan = {
    score: securityScan.score,
    badge: securityBadge,
    summary: securityScan.summary,
    scannedAt: securityScan.scannedAt,
  };
  await writeMetadata(project.path, meta);

  log.info('Project published', { projectId, title: publishTitle, securityBadge });
  return { projectId, snapshotDir, securityBadge, securityScan: securityScan.summary };
}

/**
 * Unpublish a project.
 */
export async function unpublishProject(userId, projectId) {
  await convexMutation(makeFunctionReference('gallery:unpublish'), { projectId, userId });

  // Clear published flag in metadata
  const project = await projectService.getProject(projectId);
  if (project) {
    try {
      const { readMetadata, writeMetadata } = await import('../lib/metadata.js');
      const meta = await readMetadata(project.path);
      if (meta) {
        meta.published = false;
        await writeMetadata(project.path, meta);
      }
    } catch { /* ok */ }
  }

  log.info('Project unpublished', { projectId });
}

/**
 * List gallery projects.
 */
export async function listGallery({ page = 1, limit = 12, tag, search } = {}) {
  const result = await convexQuery(makeFunctionReference('gallery:list'), { limit, tag, search });
  // Convex gallery.list returns a flat array; normalize to { projects, total }
  const items = Array.isArray(result) ? result : result?.projects ?? [];
  return { projects: items, total: items.length, page, limit };
}

/**
 * Get a single published project + increment view count.
 */
export async function getPublishedProject(projectId) {
  await convexMutation(makeFunctionReference('gallery:incrementViewCount'), { projectId });
  return await convexQuery(makeFunctionReference('gallery:get'), { projectId });
}

/**
 * Read a published project without mutating counters.
 */
export async function findPublishedProject(projectId) {
  return await convexQuery(makeFunctionReference('gallery:get'), { projectId });
}

/**
 * Check publish status.
 */
export async function getPublishStatus(projectId) {
  const result = await convexQuery(makeFunctionReference('gallery:getPublishStatus'), { projectId });
  return result || { isPublished: false };
}

/**
 * Fork a published project as a template.
 */
export async function forkAsTemplate(userId, sourceProjectId) {
  const pub = await convexQuery(makeFunctionReference('gallery:get'), { projectId: sourceProjectId });
  if (pub) {
    await convexMutation(makeFunctionReference('gallery:incrementForkCount'), { projectId: sourceProjectId });
  }

  if (!pub) {
    throw new Error('Published project not found');
  }

  const snapshotDir = projectService.toAbsolutePath(pub.snapshotDir || pub.snapshot_dir);
  if (!await fs.pathExists(snapshotDir)) {
    throw new Error('Gallery snapshot missing from disk');
  }

  const prompt = pub.originalPrompt || pub.original_prompt || `Forked from: ${pub.title}`;
  const sessionId = `s-${Date.now().toString(36)}`;
  const project = await projectService.createProject(prompt, sessionId, userId);

  await fs.copy(snapshotDir, project.path, { overwrite: true });

  // Scan copied files
  const filesList = [];
  const scanDir = async (dir, rel = '') => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const fullPath = path.join(dir, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await scanDir(fullPath, relPath);
      } else {
        const stat = await fs.stat(fullPath);
        filesList.push({ name: entry.name, path: relPath, fullPath, size: stat.size });
      }
    }
  };
  await scanDir(project.path);

  try {
    const { readMetadata, writeMetadata } = await import('../lib/metadata.js');
    const meta = (await readMetadata(project.path)) || {};
    meta.forkedFrom = sourceProjectId;
    meta.templateTitle = pub.title;
    meta.originalPrompt = pub.originalPrompt || pub.original_prompt || '';
    meta.metadata = { ...meta.metadata, status: 'completed' };
    meta.files = filesList;
    await writeMetadata(project.path, meta);
  } catch (err) {
    log.warn('Failed to write template metadata', { error: err.message });
  }

  log.info('Template forked', { sourceProjectId, newProjectId: project.id, userId });
  return { projectId: project.id, sessionId, projectDir: project.path, templateTitle: pub.title };
}

/**
 * Fork own published project for continued editing.
 */
export async function forkOwnProject(userId, projectId) {
  const project = await projectService.getProject(projectId);
  if (!project) throw new Error('Project not found');

  // The function name asserts ownership; enforce it. Without this, an
  // attacker who reaches forkOwnProject (e.g. via an authenticated WS
  // session referencing someone else's projectId) gets a writable copy of
  // the source's live working tree, including unpublished in-progress edits.
  if (!project.userId || project.userId !== userId) {
    const err = new Error('Cannot fork: not your project');
    err.code = 'FORBIDDEN';
    throw err;
  }

  const prompt = `Continued from published project`;
  const sessionId = `s-${Date.now().toString(36)}`;
  const newProject = await projectService.createProject(prompt, sessionId, userId);

  const entries = await fs.readdir(project.path, { withFileTypes: true });
  for (const entry of entries) {
    if (SNAPSHOT_EXCLUDE.has(entry.name)) continue;
    const src = path.join(project.path, entry.name);
    const dst = path.join(newProject.path, entry.name);
    await fs.copy(src, dst, { overwrite: true });
  }

  log.info('Own project forked for editing', { projectId, newProjectId: newProject.id });
  return { projectId: newProject.id, sessionId, projectDir: newProject.path };
}

/**
 * Read a file from a gallery snapshot.
 *
 * Lexical resolve+startsWith catches `..` traversal; realpath check (F15)
 * catches symlinks inside the snapshot pointing outside the snapshot dir.
 * The snapshot is theoretically immutable (we copy on publish) but the
 * source projectDir was writable while the project was active, so a
 * symlink could persist into the published snapshot.
 */
export async function readSnapshotFile(projectId, filePath) {
  const snapshotDir = path.join(getGalleryBase(), projectId);
  const fullPath = path.join(snapshotDir, filePath);

  const resolved = path.resolve(fullPath);
  const lexicalRoot = path.resolve(snapshotDir);
  if (resolved !== lexicalRoot && !resolved.startsWith(lexicalRoot + path.sep)) {
    throw new Error('Path traversal detected');
  }

  if (!await fs.pathExists(resolved)) {
    throw new Error(`File not found: ${filePath}`);
  }

  const realRoot = await fs.realpath(lexicalRoot).catch(() => lexicalRoot);
  const real = await fs.realpath(resolved);
  if (!real.startsWith(realRoot + path.sep) && real !== realRoot) {
    throw new Error('Path escapes snapshot root via symlink');
  }

  return fs.readFile(real);
}

export async function verifySnapshotFile(projectId, filePath, expectedContent) {
  const actual = await readSnapshotFile(projectId, filePath);
  const expected = Buffer.isBuffer(expectedContent)
    ? expectedContent
    : Buffer.from(expectedContent);
  if (!actual.equals(expected)) {
    throw new Error(`Gallery snapshot content mismatch: ${projectId}/${filePath}`);
  }
  return { projectId, filePath, bytes: actual.length };
}
