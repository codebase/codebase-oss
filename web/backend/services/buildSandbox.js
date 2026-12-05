/**
 * Build Sandbox — Isolated project build service.
 *
 * Strategies (in priority order):
 *   1. Docker container — full isolation (CPU/mem limits, no host env)
 *   2. Stripped exec   — fallback, runs locally with sanitized environment
 *
 * Usage:
 *   import { buildProject } from '../services/buildSandbox.js';
 *   const result = await buildProject('/path/to/project', { sessionId });
 *   // result: { success: boolean, error?: string, duration: number }
 */
import { execSync } from 'child_process';
import { access, cp, mkdir, mkdtemp, rm } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { createLogger } from '../lib/logger.js';
import { env, flag } from '../lib/env.js';
import {
  shouldInstallDependencies,
  writeDependencyFingerprint,
} from './dependencyFingerprint.js';
import { isPublicBuildEnvKey } from './projectSecretsService.js';
import { bindMountArg, execDockerSync, spawnDocker, SWC_NATIVE_CACHE_ENV } from '../lib/sandboxDocker.js';
import { resolvePublishStagingDir } from '../lib/projectPaths.js';

const log = createLogger('BuildSandbox');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCKERFILE_PATH = path.resolve(__dirname, '../docker/Dockerfile.build');
// Default to the :latest tag that exists on the host. A specific pinned tag
// (e.g. codebase-build-sandbox:node22.16.0-npm10) can be selected via the
// BUILDER_IMAGE env where that image has actually been built — defaulting to
// a tag the host lacks silently breaks every build and preview.
export const DEFAULT_BUILD_IMAGE = 'codebase-build-sandbox:latest';
const BUILD_IMAGE = env.BUILDER_IMAGE || DEFAULT_BUILD_IMAGE;

// Warm-scaffold pool: SANDBOX_SCAFFOLD_IMAGES maps a scaffoldId to a prebuilt
// image whose npm cache is already seeded. Falls back to the default image when
// unset or malformed, so a bad map degrades to a cold build rather than failing.
export function resolveBuildImage(scaffoldId) {
  const raw = process.env.SANDBOX_SCAFFOLD_IMAGES;
  if (!raw || !scaffoldId) return { image: BUILD_IMAGE, seeded: false };
  try {
    const image = JSON.parse(raw)?.[scaffoldId];
    if (typeof image === 'string' && image) return { image, seeded: true };
  } catch {
    /* malformed map — fall back to the default image */
  }
  return { image: BUILD_IMAGE, seeded: false };
}

// Seeded images ship a warm npm cache at /opt/npm-seed-cache. Copy it into the
// current project's private cache before installing; that cache is deleted as
// soon as the install finishes and is never shared with another build.
export const SEEDED_INSTALL_PREFIX =
  'mkdir -p /build/.codebase/npm-cache; ' +
  '[ -d /opt/npm-seed-cache ] && cp -a /opt/npm-seed-cache/. /build/.codebase/npm-cache 2>/dev/null; ';

// Read on each call — the buildSandbox tests mutate SANDBOX_BUILD_TIMEOUT_MS
// inside a test to verify timeout enforcement. Snapshotting at boot would
// freeze the value before the test could change it.
const buildTimeoutMs = () =>
  Number(process.env.SANDBOX_BUILD_TIMEOUT_MS) || env.SANDBOX_BUILD_TIMEOUT_MS;
const installTimeoutMs = () =>
  Number(process.env.SANDBOX_INSTALL_TIMEOUT_MS) || env.SANDBOX_INSTALL_TIMEOUT_MS;
const DOCKER_MEMORY = env.SANDBOX_BUILD_MEMORY_LIMIT || '2g';
const DOCKER_CPUS = env.SANDBOX_BUILD_CPU_LIMIT || '2';
const DOCKER_PIDS_LIMIT = env.SANDBOX_BUILD_PIDS_LIMIT
  ? String(env.SANDBOX_BUILD_PIDS_LIMIT)
  : '256';
const DOCKER_TMPFS_SIZE = env.SANDBOX_BUILD_TMPFS_SIZE || '512m';
const NPM_CACHE_RELATIVE_PATH = path.join('.codebase', 'npm-cache');
const SANDBOX_NETWORK = env.SANDBOX_NETWORK || 'build-net';
const FAILURE_OUTPUT_LIMIT = 6_000;

export function retainFailureTail(output, limit = FAILURE_OUTPUT_LIMIT) {
  const text = String(output || '');
  if (text.length <= limit) return text;
  return `[earlier build output omitted]\n${text.slice(-limit)}`;
}
const NPM_INSTALL_FLAGS = '--no-audit --no-fund --ignore-scripts --legacy-peer-deps --include=dev';
// SANDBOX_ENABLED gates Docker usage. Unset/true → Docker preferred; false → stripped-env
// local fallback (sanitized, still safe for local dev without Docker). Read
// via flag() so tests can flip this between imports.
const sandboxEnabled = () => flag('SANDBOX_ENABLED', true);

const PUBLISH_COPY_EXCLUDES = new Set([
  'node_modules',
  '.next',
  'out',
  'dist',
  '.git',
  '.turbo',
]);

/**
 * Build deployable output away from the live preview directory. Next dev and
 * next build both own `.next`; sharing it makes publish capable of blanking or
 * corrupting a user's still-running preview.
 */
export async function createIsolatedPublishWorkspace(projectDir) {
  const stagingRoot = resolvePublishStagingDir();
  await mkdir(stagingRoot, { recursive: true });
  const publishDir = await mkdtemp(path.join(stagingRoot, 'codebase-publish-'));
  try {
    await cp(projectDir, publishDir, {
      recursive: true,
      dereference: false,
      preserveTimestamps: true,
      filter: (source) => {
        const relative = path.relative(projectDir, source);
        if (!relative) return true;
        return !relative.split(path.sep).some((part) => PUBLISH_COPY_EXCLUDES.has(part));
      },
    });
    return publishDir;
  } catch (error) {
    await rm(publishDir, { recursive: true, force: true });
    throw error;
  }
}

export async function removeIsolatedPublishWorkspace(publishDir) {
  if (!publishDir || !path.basename(publishDir).startsWith('codebase-publish-')) return;
  await rm(publishDir, { recursive: true, force: true });
}

// ─── Docker availability check (cached) ─────────────────────────────

let _dockerAvailable = null;

async function isDockerAvailable() {
  if (_dockerAvailable !== null) return _dockerAvailable;
  try {
    execDockerSync(['info'], { stdio: 'ignore', timeout: 5_000 });
    // Verify the restricted build network exists. Operators create it via
    // web/backend/docker/setup-build-net.sh — if it is missing, fall back to
    // the stripped-env local path rather than running with --network host.
    try {
      execDockerSync(['network', 'inspect', SANDBOX_NETWORK], { stdio: 'ignore', timeout: 5_000 });
      _dockerAvailable = true;
    } catch {
      _dockerAvailable = false;
      log.warn(`Docker network '${SANDBOX_NETWORK}' not found — run docker/setup-build-net.sh. Falling back to stripped-env builds.`);
    }
  } catch {
    _dockerAvailable = false;
    log.info('Docker not available — builds will use stripped-env fallback');
  }
  return _dockerAvailable;
}

// ─── Ensure build image exists ──────────────────────────────────────

let _imageBuilt = false;

async function ensureBuildImage() {
  if (_imageBuilt) return;
  try {
    execDockerSync(['image', 'inspect', BUILD_IMAGE], { stdio: 'ignore' });
    _imageBuilt = true;
  } catch {
    log.info('Building sandbox image...');
    execDockerSync(['build', '-t', BUILD_IMAGE, '-f', DOCKERFILE_PATH, path.dirname(DOCKERFILE_PATH)], {
      stdio: 'ignore',
      timeout: 60_000,
    });
    _imageBuilt = true;
    log.info('Sandbox image ready');
  }
}

function createSafeBuildEnv() {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
  };
}

/**
 * Build scripts are user-controlled. Only pass values whose names explicitly
 * mark them as browser-public; private production secrets never enter the
 * build process and therefore cannot be copied into a static artifact.
 */
export function sanitizePublicBuildEnv(input = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(input || {})) {
    if (!isPublicBuildEnvKey(key)) continue;
    if (typeof value !== 'string' || value.includes('\n') || value.includes('\0')) continue;
    clean[key] = value;
  }
  return clean;
}

function publicBuildEnvArgs(input) {
  return Object.entries(sanitizePublicBuildEnv(input))
    .flatMap(([key, value]) => ['-e', `${key}=${value}`]);
}

async function pathExists(filePath) {
  return access(filePath).then(() => true).catch(() => false);
}

/**
 * Fresh scaffold clones have a committed lockfile but no installed-tree
 * lock. Use npm ci so npm cannot silently preserve a partial node_modules.
 * Existing projects use npm install so intentional package.json changes can
 * update the lock. In both cases npm ls is the integrity gate: npm can exit 0
 * after TAR_ENTRY warnings while leaving direct packages incomplete.
 */
export async function dependencyInstallCommand(projectDir) {
  const hasLockfile = await pathExists(path.join(projectDir, 'package-lock.json'));
  const hasInstalledTree = await pathExists(path.join(projectDir, 'node_modules', '.package-lock.json'));
  const installer = hasLockfile && !hasInstalledTree ? 'npm ci' : 'npm install';
  return `${installer} ${NPM_INSTALL_FLAGS} && npm ls --depth=0 --include=dev`;
}

async function installDependenciesInDocker(projectDir, opts, base) {
  const needsInstall = await shouldInstallDependencies(projectDir, {
    forceInstall: opts.forceInstall === true,
  });
  if (!needsInstall) {
    opts.onProgress?.('Skipping dependency install (fingerprint unchanged)...');
    return { success: true, skipped: 'fingerprint-unchanged', duration: 0 };
  }

  opts.onProgress?.('Installing dependencies (sandbox)...');
  const npmCacheDir = path.join(projectDir, NPM_CACHE_RELATIVE_PATH);
  await rm(npmCacheDir, { recursive: true, force: true });
  const installCommand = await dependencyInstallCommand(projectDir);
  const buildImage = resolveBuildImage(opts.scaffoldId);
  let result;
  try {
    result = await dockerRunPhase({
      phase: 'install',
      containerName: `codebase-install-${base}`,
      network: SANDBOX_NETWORK,
      shellCmd: `${buildImage.seeded ? SEEDED_INSTALL_PREFIX : ''}(${installCommand}) 2>&1`,
      projectDir,
      opts,
      image: buildImage.image,
    });
  } finally {
    await rm(npmCacheDir, { recursive: true, force: true }).catch((err) => {
      log.warn('Failed to remove temporary npm cache', { sessionId: opts.sessionId, error: err.message });
    });
  }
  if (result.success) {
    await writeDependencyFingerprint(projectDir, { source: 'docker-install' }).catch((err) => {
      log.debug('Dependency fingerprint write skipped after docker install', { error: err.message });
    });
  }
  return result;
}

async function installDependenciesLocally(projectDir, opts, safeEnv) {
  const start = Date.now();
  const needsInstall = await shouldInstallDependencies(projectDir, {
    forceInstall: opts.forceInstall === true,
  });
  if (!needsInstall) {
    opts.onProgress?.('Skipping dependency install (fingerprint unchanged)');
    return { success: true, skipped: 'fingerprint-unchanged', duration: Date.now() - start };
  }

  opts.onProgress?.('Installing dependencies...');
  try {
    const installCommand = await dependencyInstallCommand(projectDir);
    execSync(installCommand, {
      cwd: projectDir,
      env: safeEnv,
      stdio: 'ignore',
      timeout: buildTimeoutMs(),
    });
    await writeDependencyFingerprint(projectDir, { source: 'local-install' }).catch((err) => {
      log.debug('Dependency fingerprint write skipped after local install', { error: err.message });
    });
    return { success: true, duration: Date.now() - start };
  } catch (err) {
    return {
      success: false,
      error: err.stderr?.toString() || err.message || 'Dependency install failed',
      duration: Date.now() - start,
    };
  }
}

/**
 * Ensure a freshly cloned project can run its framework tools before the
 * first model turn. This uses the same isolation and install flags as the
 * final build, so the prompt, baseline preview, and verification agree.
 */
export async function prepareProjectDependencies(projectDir, opts = {}) {
  if (sandboxEnabled() && await isDockerAvailable()) {
    await ensureBuildImage();
    const base = `${(opts.sessionId || 'unknown').slice(0, 12)}-${Date.now().toString(36)}`;
    return installDependenciesInDocker(projectDir, opts, base);
  }
  assertHostBuildAllowed();
  return installDependenciesLocally(projectDir, opts, createSafeBuildEnv());
}

function assertHostBuildAllowed() {
  if (process.env.NODE_ENV === 'production' && !flag('ALLOW_HOST_BUILD', false)) {
    throw new Error(
      'Build sandbox unavailable: Docker is required in production and host builds are disabled. '
      + 'Set ALLOW_HOST_BUILD=1 to override (not recommended).',
    );
  }
}

// ─── Docker build (two-phase: install on registry-only bridge, build offline) ──

/**
 * Run one phase of the sandboxed build in its own container.
 * Shared hardening flags live here; the caller supplies the phase-specific
 * `network` and `shellCmd` (the string passed to `sh -c`).
 */
function dockerRunPhase({
  phase,
  containerName,
  network,
  shellCmd,
  projectDir,
  opts,
  image = BUILD_IMAGE,
}) {
  const { sessionId = 'unknown', onProgress } = opts;
  let mountArg;
  try {
    mountArg = bindMountArg(projectDir);
  } catch (error) {
    log.warn(`Docker ${phase} refused`, { sessionId, error: error.message });
    return Promise.resolve({ success: false, error: error.message, duration: 0 });
  }
  return new Promise((resolve) => {
    const startTime = Date.now();
    const timeoutMs = phase === 'install' ? installTimeoutMs() : buildTimeoutMs();

    // Run the container as the host user so writes through the bind
    // mount land with the host project dir's UID. Previously we ran as
    // the image's `builder` user (UID ~999), which couldn't write
    // anything new into the project dir (owned by UID 1000 on the host)
    // — Vite, Next, Webpack all need to write `*.timestamp-*` files
    // next to their configs and would EACCES on the first write. Using
    // the host UID also means generated artifacts (dist/, .next/) are
    // owned by the platform user and stay readable for the preview
    // proxy. Security posture is unchanged: still rootless, no privs,
    // network-locked, read-only rootfs, capped memory/CPU/PIDs.
    const userArg = `${process.getuid()}:${process.getgid()}`;

    const child = spawnDocker([
      'run', '--rm',
      '--name', containerName,
      '--memory', DOCKER_MEMORY,
      '--cpus', DOCKER_CPUS,
      '--pids-limit', DOCKER_PIDS_LIMIT,
      '--read-only',
      '--tmpfs', `/tmp:noexec,nosuid,size=${DOCKER_TMPFS_SIZE}`,
      '--network', network,
      '--user', userArg,
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      // Env allowlist — locked by tests/sandboxDockerArgs.test.ts.
      // Anything added here must not carry host state.
      '-e', 'NODE_ENV=production',
      '-e', 'npm_config_fund=false',
      '-e', 'npm_config_audit=false',
      // npm needs a writable HOME because the runtime UID isn't in the
      // image's /etc/passwd. Its package cache can exceed 1 GB for heavier
      // scaffolds, so keep that temporary data in the isolated project mount
      // and remove it immediately after install instead of filling tmpfs.
      '-e', 'HOME=/tmp',
      '-e', `npm_config_cache=${phase === 'install' ? '/build/.codebase/npm-cache' : '/tmp/.npm'}`,
      '-e', SWC_NATIVE_CACHE_ENV,
      ...(phase === 'build' ? publicBuildEnvArgs(opts.buildEnv) : []),
      '-v', mountArg,
      '-w', '/build',
      image,
      'sh', '-c', shellCmd,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (d) => {
      stdout += d.toString();
      const last = d.toString().trim().split('\n').pop();
      if (last && last.length < 200) onProgress?.(last);
    });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    const timeout = setTimeout(() => {
      log.warn(`Docker ${phase} timed out, killing container`, { sessionId, containerName });
      try { execDockerSync(['kill', containerName], { stdio: 'ignore' }); } catch {}
      resolve({
        success: false,
        error: `${phase} timed out after ${timeoutMs / 1000}s`,
        duration: Date.now() - startTime,
      });
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timeout);
      const duration = Date.now() - startTime;
      if (code === 0) {
        log.info(`Docker ${phase} succeeded`, { sessionId, duration });
        resolve({ success: true, duration });
      } else {
        // Turbo/Next commonly writes the actionable compiler block to stdout
        // and only a generic workspace summary to stderr. Choosing one stream
        // discards the exact file/line the repair agent needs.
        const error = [stdout, stderr].filter(Boolean).join('\n')
          || `${phase} exited with code ${code}`;
        log.warn(`Docker ${phase} failed`, { sessionId, code, error: error.slice(0, 500) });
        // Frameworks put the actionable compiler/type error at the end after
        // banners and warnings. Returning the head starves the repair agent of
        // the only line it needs and turns trivial fixes into exhausted builds.
        resolve({ success: false, error: retainFailureTail(error), duration });
      }
    });

    child.on('error', (err) => {
      clearTimeout(timeout);
      log.error(`Docker ${phase} spawn error`, { sessionId, error: err.message });
      resolve({
        success: false,
        error: `Docker error: ${err.message}`,
        duration: Date.now() - startTime,
      });
    });
  });
}

async function buildInDocker(projectDir, opts = {}) {
  await ensureBuildImage();

  const { sessionId = 'unknown', onProgress } = opts;
  const base = `${sessionId.slice(0, 12)}-${Date.now().toString(36)}`;
  const totalStart = Date.now();
  const hasScaffoldCheck = await hasPackageScript(projectDir, 'codebase:check');

  const installResult = await installDependenciesInDocker(projectDir, opts, base);
  if (!installResult.success) return installResult;

  if (hasScaffoldCheck) {
    onProgress?.('Running scaffold check (sandbox)...');
    const checkResult = await dockerRunPhase({
      phase: 'scaffold-check',
      containerName: `codebase-check-${base}`,
      network: 'none',
      shellCmd: 'CODEBASE_CHECK_STRICT=1 npm run codebase:check 2>&1',
      projectDir,
      opts,
    });
    if (!checkResult.success) {
      return {
        ...checkResult,
        duration: Date.now() - totalStart,
      };
    }
  }

  onProgress?.('Building project (offline)...');
  const buildResult = await dockerRunPhase({
    phase: 'build',
    containerName: `codebase-build-${base}`,
    // Build phase runs with no network so a dep cannot phone home during
    // its build-time hooks even if it slipped past --ignore-scripts at install.
    network: 'none',
    shellCmd: 'npm run build 2>&1',
    projectDir,
    opts,
  });

  if (buildResult.success) onProgress?.('Project compiled - running final checks...');
  return {
    ...buildResult,
    duration: Date.now() - totalStart,
  };
}

// ─── Stripped-env local build (fallback) ─────────────────────────────

async function buildLocal(projectDir, opts = {}) {
  const { sessionId = 'unknown', onProgress } = opts;
  const startTime = Date.now();

  // Minimal environment — no secrets, no host config
  const safeEnv = createSafeBuildEnv();
  const publicBuildEnv = sanitizePublicBuildEnv(opts.buildEnv);

  try {
    const installResult = await installDependenciesLocally(projectDir, opts, safeEnv);
    if (!installResult.success) return installResult;

    if (await hasPackageScript(projectDir, 'codebase:check')) {
      onProgress?.('Running scaffold check...');
      execSync('npm run codebase:check', {
        cwd: projectDir,
        env: {
          ...safeEnv,
          CODEBASE_CHECK_STRICT: '1',
        },
        encoding: 'utf-8',
        timeout: buildTimeoutMs(),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    }

    // Build
    onProgress?.('Building project...');
    execSync('npm run build', {
      cwd: projectDir,
      env: { ...safeEnv, ...publicBuildEnv },
      encoding: 'utf-8',
      timeout: buildTimeoutMs(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const duration = Date.now() - startTime;
    log.info('Local build succeeded', { sessionId, duration });
    onProgress?.('Project compiled - running final checks...');
    return { success: true, duration };
  } catch (err) {
    const duration = Date.now() - startTime;
    const error = err.stderr || err.stdout || err.message;
    log.warn('Local build failed', { sessionId, error: error.slice(0, 500) });
    return { success: false, error: error.slice(0, 2000), duration };
  }
}

async function hasPackageScript(projectDir, scriptName) {
  try {
    const { promises: fsp } = await import('fs');
    const raw = await fsp.readFile(path.join(projectDir, 'package.json'), 'utf-8');
    const pkg = JSON.parse(raw);
    return typeof pkg.scripts?.[scriptName] === 'string' && pkg.scripts[scriptName].trim().length > 0;
  } catch {
    return false;
  }
}

// ─── Public API ──────────────────────────────────────────────────────

/**
 * Normalize bundler config to ensure output goes to dist/ with relative base.
 * Fixes LLM-generated configs that use build/, out/, or absolute base paths.
 */
async function normalizeBuilderConfig(projectDir) {
  const { promises: fsp } = await import('fs');

  for (const configName of ['vite.config.js', 'vite.config.ts', 'vite.config.mjs']) {
    const configPath = path.join(projectDir, configName);
    let content;
    try {
      content = await fsp.readFile(configPath, 'utf-8');
    } catch { continue; }

    let changed = false;

    // Fix outDir set to something other than 'dist'
    const outDirMatch = content.match(/outDir\s*:\s*['"`]([^'"`]+)['"`]/);
    if (outDirMatch && outDirMatch[1] !== 'dist') {
      log.info('Fixing vite outDir', { from: outDirMatch[1], to: 'dist', configName });
      content = content.replace(outDirMatch[0], `outDir: 'dist'`);
      changed = true;
    }

    // Fix base: '/' (absolute) → base: './' (relative) for iframe preview
    const baseMatch = content.match(/base\s*:\s*['"`]\/['"`]/);
    if (baseMatch) {
      log.info('Fixing vite base path from / to ./', { configName });
      content = content.replace(baseMatch[0], `base: './'`);
      changed = true;
    }

    if (changed) {
      await fsp.writeFile(configPath, content, 'utf-8');
    }
  }
}

/**
 * Protect source files before building.
 *
 * Vite uses root index.html as its entry point. If a previous build or
 * AI follow-up rewrote it to reference dist/ assets, the next build will
 * fail ("could not resolve ./dist/index-xxx.js from index.html").
 *
 * Fix: if git is available, restore index.html from the last commit that
 * has a clean source reference (src/ not dist/).
 */
async function protectSourceFiles(projectDir) {
  try {
    const { promises: fs } = await import('fs');
    const indexPath = path.join(projectDir, 'index.html');
    const html = await fs.readFile(indexPath, 'utf-8').catch(() => '');

    // Normalize vite/webpack config: enforce outDir='dist' and base='./'
    await normalizeBuilderConfig(projectDir);

    // If index.html references dist/ assets, it's corrupted — restore from git
    if (html.includes('src="./dist/') || html.includes('src="dist/')) {
      log.info('Corrupted index.html detected (references dist/), restoring from git');
      try {
        // Find the first commit where index.html references src/ (the clean state)
        execSync('git checkout HEAD -- index.html', { cwd: projectDir, stdio: 'ignore' });
        const restored = await fs.readFile(indexPath, 'utf-8');
        if (restored.includes('src="./dist/') || restored.includes('src="dist/')) {
          // HEAD is also corrupted — find earlier clean version
          const log2 = execSync(
            'git log --oneline --all -- index.html',
            { cwd: projectDir, encoding: 'utf-8', timeout: 5_000 }
          ).trim().split('\n');

          for (const line of log2.reverse()) {
            const sha = line.split(' ')[0];
            try {
              const content = execSync(`git show ${sha}:index.html`, {
                cwd: projectDir, encoding: 'utf-8', timeout: 5_000,
              });
              if (!content.includes('src="./dist/') && !content.includes('src="dist/') && content.includes('src=')) {
                await fs.writeFile(indexPath, content);
                log.info('Restored clean index.html from commit', { sha });
                break;
              }
            } catch { /* skip */ }
          }
        }
      } catch (err) {
        log.warn('Failed to restore index.html from git', { error: err.message });
      }
    }
  } catch (err) {
    log.debug('Source file protection skipped', { error: err.message });
  }
}

/**
 * Build a project in the best available sandbox.
 *
 * @param {string} projectDir - Absolute path to the project
 * @param {object} opts
 * @param {string} opts.sessionId - For logging/container naming
 * @param {Function} opts.onProgress - Progress callback (message: string)
 * @returns {Promise<{ success: boolean, error?: string, duration: number }>}
 */
export async function buildProject(projectDir, opts = {}) {
  // FEATURE_PREVIEW_DEV_MODE: when enabled, the preview server runs
  // `next dev` directly against source so we skip the expensive production
  // build entirely. Runs in ~5-10s instead of 5-8 minutes. Publish path
  // (feature-one-click-deploy / export ZIP) still calls buildProject with
  // forceProductionBuild=true to get a real dist.
  // See feature-workspace-optimization.md §1.
  const devMode = flag('FEATURE_PREVIEW_DEV_MODE', true);
  if (devMode && !opts.forceProductionBuild) {
    // Detect Next.js — dev mode only applies there. Non-Next projects still
    // need the real build pipeline to produce dist/ for static serving.
    try {
      const pkgPath = path.join(projectDir, 'package.json');
      const { promises: fsp } = await import('fs');
      const pkgRaw = await fsp.readFile(pkgPath, 'utf-8').catch(() => null);
      if (pkgRaw) {
        const pkg = JSON.parse(pkgRaw);
        const isNext = !!(pkg.dependencies?.next || pkg.devDependencies?.next);
        if (isNext) {
          log.info('Skipping production build — preview runs via next dev', {
            projectDir: path.basename(projectDir),
          });
          opts.onProgress?.('Skipping build — preview uses dev server');
          return { success: true, duration: 0, skipped: 'dev-mode' };
        }
      }
    } catch {
      // fall through to regular build
    }
  }

  // Protect source files from corruption before building
  await protectSourceFiles(projectDir);

  // Clean stale build output and framework caches to prevent mismatched hashed assets
  try {
    const { promises: fsp } = await import('fs');
    const staleDirs = [
      'dist',                     // Vite/Rollup output
      'out',                      // Next static export output
      '.next',                    // Next.js build output + cache
      'node_modules/.vite',       // Vite dependency pre-bundle cache
      'node_modules/.cache',      // Babel/ESLint/Webpack caches
      '.parcel-cache',            // Parcel cache
      '.turbo',                   // Turborepo cache
    ];
    for (const rel of staleDirs) {
      const absDir = path.join(projectDir, rel);
      await fsp.rm(absDir, { recursive: true, force: true }).catch(() => {});
    }
    log.debug('Cleaned stale build caches before build');
  } catch {
    // cache dirs didn't exist or couldn't be removed — not fatal
  }

  const useDocker = sandboxEnabled() && (await isDockerAvailable());

  if (useDocker) {
    log.info('Using Docker sandbox for build', { projectDir: path.basename(projectDir) });
    return buildInDocker(projectDir, opts);
  }

  // Fail closed in production: running user-generated build scripts on the host
  // without a container boundary is an RCE surface. Only allow it if explicitly
  // opted in (ALLOW_HOST_BUILD) — otherwise refuse rather than silently degrade.
  log.info('Using stripped-env local build', { projectDir: path.basename(projectDir) });
  assertHostBuildAllowed();
  return buildLocal(projectDir, opts);
}

export default { buildProject };
