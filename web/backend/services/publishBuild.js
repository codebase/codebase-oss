/**
 * What a Codebase-hosted publish ships for a non-Base project: never the
 * project directory as it sits on disk.
 *
 *   - A scaffold with a production build (manifest `buildCommand`) is built
 *     fresh in an isolated copy, the same way Base apps are, and only its
 *     `buildOutput` directory is published. A failed build fails the publish;
 *     a stale dist/ from an earlier build is never used.
 *   - A static scaffold (no build) is staged from an allowlist of web asset
 *     types, so package.json, docs, server code, configs and dotfiles stay
 *     private.
 *
 * A Next.js app is built as a static export (`out/`). One that uses server
 * features cannot be, and is refused before building with a list of the
 * files responsible (code NEXT_SERVER_FEATURES).
 *
 * Projects without a known scaffold fall back to their package.json: a
 * `build` script means build (output: the first of dist/, out/, build/ that
 * holds an index.html), otherwise the static allowlist.
 *
 * Returns `{ workspace, publishRoot, checklistDir }` (the caller removes
 * `workspace` with removeIsolatedPublishWorkspace) or `{ refusal }`.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  buildProject,
  createIsolatedPublishWorkspace,
  removeIsolatedPublishWorkspace,
  sanitizePublicBuildEnv,
} from './buildSandbox.js';
import { isKnownScaffoldId, loadScaffoldManifest, resolveScaffoldRoots } from '../agent/scaffoldManifest.js';
import { resolveSecretsForSandbox } from './projectSecretsService.js';
import { sanitizeBuildOutput } from '../agent/promptSanitizer.js';
import { createLogger } from '../lib/logger.js';
import { resolvePublishStagingDir } from '../lib/projectPaths.js';

const log = createLogger('PublishBuild');

const STATIC_EXTENSIONS = new Set([
  // pages, styles, scripts, data
  '.html', '.htm', '.css', '.js', '.mjs', '.json', '.txt', '.xml', '.webmanifest', '.wasm',
  // images
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico', '.bmp',
  // fonts
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  // audio
  '.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus',
  // video
  '.mp4', '.webm', '.ogv', '.mov',
  // 3D
  '.glb', '.gltf',
]);

// Never shipped, whatever their extension.
const PRIVATE_DIRS = new Set(['node_modules', 'tests', 'test', '__tests__', 'server', 'backend']);
const CONFIG_JSON = /^(package(-lock)?|tsconfig(\..+)?|jsconfig(\..+)?|components|composer)\.json$/i;
const TEST_FILE = /\.(test|spec)\.[^.]+$/i;
const CONFIG_FILE = /\.config\.[^.]+$/i;

const BUILD_OUTPUT_CANDIDATES = ['dist', 'out', 'build'];

/** Whether a project-relative path may be published by the static allowlist. */
export function isStaticPublishPath(relativePath) {
  const segments = String(relativePath || '').split('/').filter(Boolean);
  if (segments.length === 0) return false;
  const name = segments[segments.length - 1];
  const dirs = segments.slice(0, -1);
  for (let i = 0; i < dirs.length; i += 1) {
    const dir = dirs[i];
    if (PRIVATE_DIRS.has(dir)) return false;
    if (dir.startsWith('.') && !(i === 0 && dir === '.well-known')) return false;
  }
  if (name.startsWith('.')) return false;
  if (name.toLowerCase().startsWith('package') && name.toLowerCase().endsWith('.json')) return false;
  if (CONFIG_JSON.test(name) || TEST_FILE.test(name) || CONFIG_FILE.test(name)) return false;
  return STATIC_EXTENSIONS.has(path.extname(name).toLowerCase());
}

function refusal(status, code, error, extra = {}) {
  return { refusal: { status, body: { error, code, ...extra } } };
}

async function isRealFile(file) {
  const stat = await fs.lstat(file).catch(() => null);
  return Boolean(stat?.isFile());
}

/** Copy the allowlisted files of `sourceDir` into `destDir`; symlinks are skipped. */
async function copyAllowlisted(sourceDir, destDir, base = '') {
  const entries = await fs.readdir(path.join(sourceDir, base), { withFileTypes: true });
  for (const entry of entries) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (PRIVATE_DIRS.has(entry.name) || (entry.name.startsWith('.') && rel !== '.well-known')) continue;
      await copyAllowlisted(sourceDir, destDir, rel);
    } else if (entry.isFile() && isStaticPublishPath(rel)) {
      await fs.mkdir(path.dirname(path.join(destDir, rel)), { recursive: true });
      await fs.copyFile(path.join(sourceDir, rel), path.join(destDir, rel));
    }
  }
}

async function stageStaticSite(projectDir) {
  const stagingRoot = resolvePublishStagingDir();
  await fs.mkdir(stagingRoot, { recursive: true });
  const workspace = await fs.mkdtemp(path.join(stagingRoot, 'codebase-publish-'));
  try {
    await copyAllowlisted(projectDir, workspace);
  } catch (err) {
    await removeIsolatedPublishWorkspace(workspace);
    throw err;
  }
  if (!(await isRealFile(path.join(workspace, 'index.html')))) {
    await removeIsolatedPublishWorkspace(workspace);
    return refusal(400, 'NO_PUBLISHABLE_OUTPUT', 'This project has no index.html at its root, so there is no page to publish.');
  }
  return { workspace, publishRoot: workspace, checklistDir: workspace };
}

async function hasBuildScript(projectDir) {
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf-8'));
    return typeof pkg?.scripts?.build === 'string' && pkg.scripts.build.trim().length > 0;
  } catch {
    return false;
  }
}

/** The build output directory holding a real index.html, inside the workspace. */
async function resolveBuildOutput(workspace, declaredOutput) {
  const candidates = declaredOutput ? [declaredOutput] : BUILD_OUTPUT_CANDIDATES;
  const workspaceReal = await fs.realpath(workspace);
  for (const candidate of candidates) {
    const dir = path.resolve(workspace, candidate);
    const stat = await fs.lstat(dir).catch(() => null);
    if (!stat?.isDirectory()) continue;
    const real = await fs.realpath(dir).catch(() => null);
    if (!real || !real.startsWith(`${workspaceReal}${path.sep}`)) continue;
    if (await isRealFile(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

// ─── Next.js static export ───────────────────────────────────────────

const NEXT_SCAN_SKIP = new Set(['node_modules', '.next', 'out', 'dist', '.git', '.codebase']);
const NEXT_SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const NEXT_SCAN_MAX_FILES = 5000;
const NEXT_SCAN_MAX_BYTES = 1024 * 1024;

function nextServerFeatureOf(rel, content) {
  if (/(?:^|\/)app\/(?:.+\/)?route\.[cm]?[jt]sx?$/.test(rel)) return 'route handler';
  if (/(?:^|\/)pages\/api\//.test(rel)) return 'API route';
  if (/^(?:src\/)?middleware\.[cm]?[jt]s$/.test(rel)) return 'middleware';
  if (/^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*['"]use server['"]/.test(content)
    || /(?:async\s+function[^{]*|=>\s*)\{\s*['"]use server['"]/.test(content)) return 'server action';
  if (/from\s+['"]next\/headers['"]|require\(\s*['"]next\/headers['"]\s*\)/.test(content)) return 'next/headers';
  if (/export\s+const\s+dynamic\s*=\s*['"]force-dynamic['"]/.test(content)) return 'force-dynamic rendering';
  return null;
}

/** Files that need a Next server: `[{ file, feature }]`, sorted by path. */
export async function findNextServerFeatures(projectDir) {
  const found = [];
  let scanned = 0;
  async function walk(base) {
    const entries = await fs.readdir(path.join(projectDir, base), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (scanned >= NEXT_SCAN_MAX_FILES) return;
      const rel = base ? `${base}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!NEXT_SCAN_SKIP.has(entry.name)) await walk(rel);
      } else if (entry.isFile() && NEXT_SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        scanned += 1;
        const file = path.join(projectDir, rel);
        const stat = await fs.stat(file).catch(() => null);
        const content = stat && stat.size <= NEXT_SCAN_MAX_BYTES ? await fs.readFile(file, 'utf-8').catch(() => '') : '';
        const feature = nextServerFeatureOf(rel, content);
        if (feature) found.push({ file: rel, feature });
      }
    }
  }
  await walk('');
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

async function isNextProject(manifest, projectDir) {
  if (manifest) return manifest.projectType === 'nextjs';
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf-8'));
    return Boolean(pkg?.dependencies?.next || pkg?.devDependencies?.next);
  } catch {
    return false;
  }
}

/**
 * next.config.ts is a guarded scaffold file, so a project's copy is the
 * scaffold's config from when it was created. Publish with the current
 * trusted copy so older projects get the static export settings too.
 */
async function applyTrustedNextConfig(workspace, scaffoldId) {
  const { scaffoldRoot } = resolveScaffoldRoots(scaffoldId);
  const trusted = path.join(scaffoldRoot, 'next.config.ts');
  if (!(await isRealFile(trusted))) return;
  for (const name of ['next.config.js', 'next.config.mjs', 'next.config.ts']) {
    await fs.rm(path.join(workspace, name), { force: true });
  }
  await fs.copyFile(trusted, path.join(workspace, 'next.config.ts'));
}

async function buildSite({ projectId, projectDir, buildOutput, trustedNextConfigFrom = null }) {
  const workspace = await createIsolatedPublishWorkspace(projectDir);
  try {
    if (trustedNextConfigFrom) await applyTrustedNextConfig(workspace, trustedNextConfigFrom);
    const publicEnv = await resolveSecretsForSandbox({
      projectId,
      scope: 'production',
      source: 'build_sandbox',
      publicOnly: true,
    });
    const build = await buildProject(workspace, {
      sessionId: `publish-${projectId}`,
      forceProductionBuild: true,
      buildEnv: sanitizePublicBuildEnv({ ...publicEnv }),
    });
    if (!build.success) {
      await removeIsolatedPublishWorkspace(workspace);
      return refusal(400, 'BUILD_FAILED', 'The production build failed. Fix the build error and try publishing again.', {
        buildError: sanitizeBuildOutput(String(build.error || '')).slice(-2000),
      });
    }
    const publishRoot = await resolveBuildOutput(workspace, buildOutput);
    if (!publishRoot) {
      await removeIsolatedPublishWorkspace(workspace);
      const where = buildOutput ? `${buildOutput}/` : 'dist/, out/ or build/';
      return refusal(400, 'NO_PUBLISHABLE_OUTPUT', `The build finished but produced no index.html in ${where}.`);
    }
    return { workspace, publishRoot, checklistDir: workspace };
  } catch (err) {
    await removeIsolatedPublishWorkspace(workspace);
    throw err;
  }
}

async function publishPlan({ project, projectDir }) {
  const scaffoldId = project?.scaffoldId || project?.metadata?.scaffoldId;
  // The trusted manifest from the scaffold library, never the project's own
  // copy: generated code must not choose what gets published.
  const manifest = isKnownScaffoldId(scaffoldId) ? await loadScaffoldManifest(scaffoldId) : null;
  const needsBuild = manifest ? Boolean(manifest.buildCommand) : await hasBuildScript(projectDir);
  const isNext = needsBuild && await isNextProject(manifest, projectDir);
  return { scaffoldId, manifest, needsBuild, isNext };
}

async function nextServerFeatureRefusal(projectDir) {
  const serverFeatures = await findNextServerFeatures(projectDir);
  if (serverFeatures.length === 0) return null;
  const listed = serverFeatures.map(({ file, feature }) => `${file}: ${feature}`).join(', ');
  return refusal(422, 'NEXT_SERVER_FEATURES',
    `This Next.js app uses server features (${listed}) and cannot be published as a static site yet.`,
    { files: serverFeatures });
}

/**
 * The refusals a publish can be given without building anything: a static
 * site with no root index.html, or a Next.js app that needs a server.
 * Returns `{ refusal }` or null; prepareCodebaseOutput repeats the checks.
 */
export async function precheckCodebaseOutput({ project, projectDir }) {
  const { needsBuild, isNext } = await publishPlan({ project, projectDir });
  if (!needsBuild) {
    if (await isRealFile(path.join(projectDir, 'index.html'))) return null;
    return refusal(400, 'NO_PUBLISHABLE_OUTPUT', 'This project has no index.html at its root, so there is no page to publish.');
  }
  return isNext ? nextServerFeatureRefusal(projectDir) : null;
}

export async function prepareCodebaseOutput({ project, projectId, projectDir }) {
  const { scaffoldId, manifest, needsBuild, isNext } = await publishPlan({ project, projectDir });
  log.info('Preparing Codebase publish output', { projectId, scaffoldId, needsBuild, isNext });
  if (!needsBuild) return stageStaticSite(projectDir);
  if (!isNext) return buildSite({ projectId, projectDir, buildOutput: manifest?.buildOutput || null });

  const serverFeatures = await nextServerFeatureRefusal(projectDir);
  if (serverFeatures) return serverFeatures;
  return buildSite({
    projectId,
    projectDir,
    buildOutput: manifest ? 'out' : null,
    trustedNextConfigFrom: manifest ? scaffoldId : null,
  });
}
