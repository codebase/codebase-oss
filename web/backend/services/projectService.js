/**
 * Codebase Project Service
 * 
 * Manages generated projects with organized directory structure
 * and metadata tracking.
 */

import { hasGitSegment, isRealPathInside } from '../lib/projectFileAccess.js';
import fs from 'fs-extra';
import path from 'path';
import {
  remapLegacyProjectPath,
  resolveGeneratedProjectsDir,
  resolveUserProjectsDir,
  userDirName,
} from '../lib/projectPaths.js';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeFunctionReference } from 'convex/server';
import { resolveScaffoldSource } from './scaffoldPresets.js';
import { projectTypeOf } from './scaffoldRegistry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
import { SCAFFOLDS_ROOT } from '../lib/scaffoldsRoot.js';

/**
 * The directory a routing id is cloned from. A preset id (scaffold-3d-arena)
 * resolves to its shared base (scaffold-3d); scaffoldProject overlays the
 * preset afterwards.
 */
export function defaultScaffoldSourcePath(scaffoldId) {
  return path.join(SCAFFOLDS_ROOT, resolveScaffoldSource(scaffoldId).dir);
}

const PROJECT_SCAN_SKIP_DIRS = new Set([
  '.cache',
  '.git',
  '.next',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
]);

/**
 * The project type a scaffold's projects are built, validated and served as
 * (static | built-frontend | nextjs). Read from the manifest through the
 * registry; the Convex row receives it at creation (setScaffoldId) so the
 * validator and the stored row can never disagree.
 */
export function projectTypeForScaffold(scaffoldId) {
  return projectTypeOf(scaffoldId);
}

function normalizeScaffoldProjectMetadata(project) {
  if (!project) return project;
  const scaffoldId = project.scaffoldId || project.metadata?.scaffoldId;
  const derivedType = projectTypeForScaffold(scaffoldId);
  if (!scaffoldId && !derivedType) return project;

  project.metadata = project.metadata || {};
  if (scaffoldId && !project.metadata.scaffoldId) project.metadata.scaffoldId = scaffoldId;
  if (scaffoldId && !project.scaffoldId) project.scaffoldId = scaffoldId;
  if (derivedType) {
    project.metadata.type = derivedType;
    project.type = derivedType;
    project.projectType = derivedType;
  }
  return project;
}

function matchesProjectIdentifier(project, projectId) {
  return project?.id === projectId
    || project?.uuid === projectId
    || project?.sessionId === projectId
    || project?.fullName === projectId
    || project?.displayName === projectId;
}

function findCachedProjectByIdentifier(projectsMetadata, projectId) {
  return projectsMetadata.get(projectId)
    || Array.from(projectsMetadata.values()).find((project) => matchesProjectIdentifier(project, projectId));
}

function cacheProjectAliases(projectsMetadata, project) {
  if (!project) return;
  if (project.id) projectsMetadata.set(project.id, project);
  if (project.uuid) projectsMetadata.set(project.uuid, project);
  if (project.sessionId) projectsMetadata.set(project.sessionId, project);
  if (project.fullName) projectsMetadata.set(project.fullName, project);
  if (project.displayName) projectsMetadata.set(project.displayName, project);
}

function createProjectLookupTimeoutError(projectId, timeoutMs) {
  const error = new Error(`Timed out looking up project ${projectId} after ${timeoutMs}ms`);
  error.code = 'PROJECT_LOOKUP_TIMEOUT';
  error.timeoutMs = timeoutMs;
  return error;
}

/**
 * Project Service Class
 * 
 * Handles project creation, organization, and metadata
 */
export class ProjectService {
  constructor() {
    this.baseOutputDir = resolveGeneratedProjectsDir();
    this.projectsMetadata = new Map();
    this._storageHydrations = new Map();
    // Cache for findIndexHtml misses: projectId → { result: null, timestamp }
    // Prevents recursive directory walk thrash when index.html doesn't exist.
    this._indexHtmlCache = new Map();
    this._indexCacheTTL = 10_000; // 10 seconds
  }

  // ─── Path Conversion Helpers ──────────────────────────────────────
  // Convex stores paths relative to baseOutputDir for portability.
  // Runtime code uses absolute paths for file I/O.

  /**
   * Convert an absolute project path to a path relative to baseOutputDir.
   * Safe for both absolute and already-relative inputs.
   * @param {string} absolutePath
   * @returns {string} Relative path (e.g., "anonymous/kanban-abc12345")
   */
  toRelativePath(absolutePath) {
    if (!absolutePath) return '';
    // Already relative — return as-is
    if (!path.isAbsolute(absolutePath)) return absolutePath;
    return path.relative(this.baseOutputDir, remapLegacyProjectPath(this.baseOutputDir, absolutePath));
  }

  /**
   * Convert a relative project path to an absolute path by joining with baseOutputDir.
   * Safe for both relative and already-absolute inputs.
   * @param {string} relativePath
   * @returns {string} Absolute path
   */
  toAbsolutePath(relativePath) {
    if (!relativePath) return '';
    // Rows written before userDirName point at a legacy `x402:0x…` folder;
    // remapping moves that folder once and returns the safe location.
    return remapLegacyProjectPath(this.baseOutputDir, relativePath);
  }

  /**
   * The directory one user's projects live under (see userDirName), after
   * moving any legacy unsafe-named folder into place. Null for a bad id.
   * @param {string} userId
   * @returns {string|null}
   */
  resolveUserDir(userId) {
    return resolveUserProjectsDir(this.baseOutputDir, userId);
  }

  /**
   * Move every legacy unsafe-named user folder (`x402:0x…`) under base into
   * its userDirName location, so whole-tree scans never hand out a path
   * Docker cannot mount. Cheap: one readdir of the top level.
   */
  async migrateLegacyUserDirs() {
    let entries;
    try {
      entries = await fs.readdir(this.baseOutputDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && userDirName(entry.name) !== entry.name) {
        this.resolveUserDir(entry.name);
      }
    }
  }

  /**
   * Initialize projects directory
   */
  async initialize() {
    try {
      await fs.ensureDir(this.baseOutputDir);
      await this.migrateLegacyUserDirs();
      console.log(`📁 Projects directory: ${this.baseOutputDir}`);
    } catch (error) {
      console.error('Failed to create projects directory:', error);
      throw error;
    }
  }

  /**
   * Generate project name from user prompt
   * @param {string} prompt - User prompt
   * @returns {string} Project name
   */
  generateProjectName(prompt) {
    // Drop the auto-injected chat-context annotation — it's not part of what the
    // user asked for and was leaking into names like "make-wbsite-context-from".
    const base = String(prompt || '').split(/\n\n\(context from the chat/i)[0];
    const namedProduct = base.match(
      /\b(?:called|named)\s+["'“”]?([a-z0-9][a-z0-9 '&-]{1,63}?)(?=["'“”]?(?:[.!?\n]|$)|\s+(?:with|that|which|using|featuring|for)\b)/i,
    )?.[1];
    if (namedProduct) {
      const namedSlug = namedProduct
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .split('-')
        .filter(Boolean)
        .slice(0, 6)
        .join('-');
      if (namedSlug) return namedSlug;
    }
    // Strip conversational lead-ins so "make me a portfolio site" names as
    // "portfolio-site", not "make-me-portfolio". Descriptive nouns are kept.
    const FILLER = new Set([
      'make', 'build', 'create', 'generate', 'design', 'develop', 'please',
      'a', 'an', 'the', 'me', 'my', 'our', 'can', 'you', 'could', 'would',
      'want', 'need', 'lets', 'some', 'something', 'app', 'application',
    ]);
    const words = base
      .toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !FILLER.has(w));
    const cleanPrompt = words.slice(0, 4).join('-');

    return cleanPrompt || 'project';
  }

  /**
   * Create new project directory
   * Project ID is the first 8 chars of a UUID for URL-friendly, unique identification.
   * Directory name: <prompt-kebab>-<shortUuid>
   * @param {string} prompt - User prompt
   * @param {string} sessionId - Session ID
   * @param {string} userId - User ID
   * @param {object} [options]
   * @param {string} [options.scaffoldId] - Scaffold selected before project creation
   * @returns {Object} Project info
   */
  async createProject(prompt, sessionId, userId, { scaffoldId } = {}) {
    const projectName = this.generateProjectName(prompt);
    const fullUuid = randomUUID();
    const shortId = fullUuid.replace(/-/g, '').slice(0, 8); // 8-char hex ID
    const projectType = projectTypeForScaffold(scaffoldId) || this.detectProjectType(prompt);
    
    // Create user directory if it doesn't exist. The owner id becomes one
    // path segment, so it must never be able to climb out of the base dir.
    // A path-shaped id ('..', 'a/b', '/abs') is refused outright rather
    // than rewritten; userDirName then makes the segment Docker-safe.
    const base = path.resolve(this.baseOutputDir);
    const rawDir = path.resolve(base, String(userId ?? ''));
    if (!userId || typeof userId !== 'string' || path.dirname(rawDir) !== base || path.basename(rawDir) !== userId) {
      throw new Error('invalid project owner');
    }
    const userDir = this.resolveUserDir(userId);
    if (!userDir || path.dirname(userDir) !== base) throw new Error('invalid project owner');
    await fs.ensureDir(userDir);

    // Create unique project directory name: <kebab-name>-<shortId>
    const projectDirName = `${projectName}-${shortId}`;
    const projectPath = path.join(userDir, projectDirName);

    // Create project directory
    await fs.ensureDir(projectPath);
    
    // Create project metadata
    const projectInfo = {
      id: shortId,
      uuid: fullUuid, // Full UUID for shareable URLs
      name: projectName,
      displayName: `${projectName}-${shortId}`, // Default display name
      fullName: projectDirName,
      path: projectPath,
      prompt: prompt,
      sessionId: sessionId,
      userId: userId,
      ...(scaffoldId ? { scaffoldId } : {}),
      visibility: 'private', // Default: only owner can see
      status: 'in_progress',
      createdAt: new Date().toISOString(),
      files: [],
      metadata: {
        type: projectType,
        ...(scaffoldId ? { scaffoldId } : {}),
        status: 'in_progress'
      }
    };
    
    // Save metadata
    await this.saveProjectMetadata(projectInfo);

    // Cache by project ID for concurrent-safe access
    this.projectsMetadata.set(shortId, projectInfo);
    this.projectsMetadata.set(fullUuid, projectInfo);
    this.projectsMetadata.set(sessionId, projectInfo);
    
    console.log(`📁 Created project: ${projectDirName} (id: ${shortId})`);
    
    return projectInfo;
  }

  /**
   * Detect project type from prompt
   * @param {string} prompt - User prompt
   * @returns {string} Project type
   */
  detectProjectType(prompt) {
    const lower = prompt.toLowerCase();

    // Next.js — explicit mention gets its own type (SSR needs next start)
    if (lower.match(/\bnext\.?js\b/)) return 'nextjs';

    // Full-stack: explicit keyword or both frontend framework + backend keywords
    if (lower.match(/full[- ]?stack/)) return 'fullstack';
    const hasFramework = lower.match(/\b(react|vue|svelte|angular|nuxt|vite|typescript|tsx|jsx)\b/);
    const hasBackend = lower.match(/\b(api|backend|server|express|fastify|rest\s*api|graphql|endpoint)\b/);
    if (hasFramework && hasBackend) return 'fullstack';

    // Backend only
    if (hasBackend && !hasFramework) return 'node-backend';

    // Built frontend (framework or bundler)
    if (hasFramework) return 'built-frontend';

    // Complexity signals — anything non-trivial benefits from a framework
    const complexitySignals = lower.match(/\b(app|application|dashboard|saas|platform|crud|auth|login|signup|database|state\s*management|routing|multi.?page|components?|real.?time|chat|e.?commerce|store|checkout|admin\s*panel|cms|portal|social|feed|notifications?)\b/);
    if (complexitySignals) return 'built-frontend';

    // Explicitly simple — landing page, single page, portfolio, etc.
    const simpleSignals = lower.match(/\b(landing\s*page|single\s*page|portfolio|resume|countdown|coming\s*soon|static\s*site|html|vanilla|no\s*framework|simple|basic)\b/);
    if (simpleSignals) return 'static';

    // Default: let the AI choose — built-frontend is the better default for most prompts
    return 'built-frontend';
  }

  /**
   * Save project metadata
   * @param {Object} projectInfo - Project information
   */
  async saveProjectMetadata(projectInfo) {
    // Read-modify-write: merge into existing metadata so we never clobber
    // session state (qaHistory, threadId, etc.) written by persistSession().
    const { readMetadata, writeMetadata } = await import('../lib/metadata.js');
    const existing = (await readMetadata(projectInfo.path)) || {};
    const merged = { ...existing, ...projectInfo };
    await writeMetadata(projectInfo.path, merged);
  }

  /**
   * Clone a scaffold template into a project directory (Phase 3 of the
   * validator-as-gate refactor). Called once per project at build-start from
   * `_runBuildTurnInner` before the agent loop, so the AI customizes files
   * within a known-good shape instead of regenerating boilerplate from
   * scratch. Excludes .git/, node_modules/, lockfiles, .github/, tests/,
   * and e2e/ so the project receives template content only — none of the
   * scaffold's own build artifacts, CI config, or test infrastructure.
   *
   * Persists `scaffoldId` to both `.codebase-metadata.json` on disk and the
   * projects table in Convex so the validator can look it up on every build.
   * If the Convex write fails (network blip, Convex outage), the filesystem
   * copy still succeeds and the method returns `convexSynced: false`. The
   * next build's setLatestBuildId call will re-sync the project row.
   *
   * Reference: .settings/features/feature-workspace-validatorAsAGate.md — scaffoldProject
   *
   * @param {object} opts
   * @param {string} opts.projectPath - Absolute path to the destination project directory
   * @param {string} opts.scaffoldId  - A routing id from knownScaffoldIds(); a preset id
   *                                    (scaffold-3d-arena) clones the shared base and
   *                                    overlays presets/<preset>/ onto it
   * @param {string} opts.projectId   - Short project id used for the Convex mutation
   * @param {string} [opts.scaffoldSourcePath] - Optional override for tests; defaults to
   *                                             resolving the routing id's directory under
   *                                             `web/scaffolding/` from the repo root
   * @returns {Promise<{ ok: true, filesCopied: string[], convexSynced: boolean }>}
   */
  async scaffoldProject({ projectPath, scaffoldId, projectId, scaffoldSourcePath }) {
    // A scaffold is clonable iff it exists on disk with a manifest — one
    // registry (scaffoldManifest.knownScaffoldIds) instead of a private
    // Set. A stale copy of this exact list is what rejected scaffold-game
    // at clone time while five other lists accepted it.
    const { isKnownScaffoldId, knownScaffoldIds } = await import('../agent/scaffoldManifest.js');
    if (!isKnownScaffoldId(scaffoldId)) {
      throw new Error(
        `Unknown scaffold id: ${scaffoldId}. Expected one of: ${[...knownScaffoldIds()].join(', ')}`,
      );
    }

    // Resolve the scaffold source directory. Tests pass an explicit path;
    // real callers let us compute it from the repo layout.
    const sourcePath = scaffoldSourcePath || defaultScaffoldSourcePath(scaffoldId);

    // Confirm the source exists BEFORE touching the destination. Throwing
    // here means the destination stays untouched and the Convex mutation
    // never runs, which is the contract the tests depend on.
    await fs.access(sourcePath);

    // A preset id clones the shared base and overlays presets/<preset>/
    // (shell + reference game) onto it. The overlay must exist wherever the
    // base was read from — a base without its preset is not a scaffold.
    const { preset } = resolveScaffoldSource(scaffoldId);
    const presetPath = preset ? path.join(sourcePath, 'presets', preset) : null;
    if (presetPath) await fs.access(presetPath);

    // ── Manifest-driven integrity check ────────────────────────────────
    // Every production scaffold ships .codebase/scaffold-manifest.json
    // alongside its tree, declaring its entry files and pre-installed-
    // modules contract. We read the manifest from the SOURCE PATH being
    // cloned (not from the canonical web/scaffolding/<id>/) so test
    // fixtures with custom sourcePath aren't subjected to the production
    // scaffold's invariants. If the manifest is present and the on-disk
    // source doesn't match, refuse to clone — better to fail loud here
    // than ship a corrupted scaffold to a user who will watch the agent
    // flail on missing files.
    let scaffoldManifest = null;
    try {
      const manifestPath = path.join(sourcePath, '.codebase', 'scaffold-manifest.json');
      const manifestRaw = await fs.readFile(manifestPath, 'utf-8').catch(() => null);
      if (manifestRaw) {
        const manifest = JSON.parse(manifestRaw);
        scaffoldManifest = manifest;
        const { verifyScaffoldIntegrity } = await import('../agent/scaffoldManifest.js');
        const integrity = await verifyScaffoldIntegrity(sourcePath, manifest, presetPath);
        if (!integrity.ok) {
          throw new Error(
            `[scaffoldProject] ${scaffoldId} integrity check failed: ` +
            `missing ${integrity.missing.join(', ')}. ` +
            `Re-install the scaffold or run \`cd scaffolding/${scaffoldId} && npm install\`.`,
          );
        }
      }
      // Manifest absent is non-fatal — older scaffolds and test fixtures
      // may not have one yet, and the legacy heuristics below still
      // cover the no-manifest case.
    } catch (err) {
      // Re-throw integrity-check failures (those start with "[scaffoldProject]");
      // swallow loader errors (manifest missing, json parse fail) so an
      // optional manifest can never block a clone.
      if (err.message?.startsWith('[scaffoldProject]')) throw err;
    }

    // Files and directories that must never leak into a user's project.
    // NOTE: node_modules is deliberately NOT excluded here. A locally
    // hydrated scaffold may carry it as a build-start optimization, while
    // fresh checkouts declare needsInstall in their manifest and let the
    // sandbox install from package metadata.
    // Tests must mirror this list — any change here requires a test update.
    const EXCLUDED_DIRS = new Set([
      '.git',
      '.github',
      '.husky',
      '.storybook',
      '.vscode',
      'tests',
      'e2e',
    ]);
    const EXCLUDED_FILENAMES = new Set([
      '.all-contributorsrc',
      '.dockerignore',
      '.editorconfig',
      '.env.example',
      '.eslintignore',
      '.npmrc',
      '.nvmrc',
      '.pre-commit-config.yaml',
      '.prettierignore',
      '.releaserc',
      'commitlint.config.cjs',
      'DESIGN.md',
      'Dockerfile',
      'git-conventional-commits.yaml',
      'graph.svg',
      'LICENSE',
      'LICENSE.md',
      'playwright.config.ts',
      'pnpm-lock.yaml',
      'prettier.config.cjs',
      'prettier.config.js',
      'README.md',
      'renovate.json',
      'report-bundle-size.js',
      'vercel.json',
      'vitest.config.ts',
      'vitest.setup.ts',
      'yarn.lock',
      'bun.lock',
    ]);
    const EXCLUDED_FILE_SUFFIXES = [
      '.stories.jsx',
      '.stories.tsx',
      '.test.jsx',
      '.test.tsx',
      '.spec.jsx',
      '.spec.tsx',
    ];

    // Reflink/clonefile fast path. APFS (macOS) and XFS/Btrfs (Linux) do
    // copy-on-write; ext4 falls back to a full byte copy but the kernel
    // still outruns the userspace walk we were doing. Platform-specific
    // flag — darwin uses `-c` for clonefile, Linux uses `--reflink=auto`.
    // Validate projectPath stays inside the sandbox root before exec.
    const { execFileSync } = await import('child_process');
    const absProjectPath = path.resolve(projectPath);
    if (!path.isAbsolute(absProjectPath) || absProjectPath.includes('\0')) {
      throw new Error('scaffoldProject: invalid projectPath');
    }

    // Pre-flight only scaffolds that explicitly promise preinstalled modules.
    // Scaffolds with needsInstall=true are healthy without node_modules; the
    // sandbox installs them from package metadata before the model starts.
    try {
      const scaffoldPkgPath = path.join(sourcePath, 'package.json');
      if (scaffoldManifest?.preinstalledModules === true && await fs.pathExists(scaffoldPkgPath)) {
        const pkg = JSON.parse(await fs.readFile(scaffoldPkgPath, 'utf-8'));
        const { packageDeclaresDependencies } = await import('./dependencyFingerprint.js');
        if (packageDeclaresDependencies(pkg)) {
          const nmDir = path.join(sourcePath, 'node_modules');
          const nmEntries = await fs.readdir(nmDir).catch(() => []);
          if (nmEntries.length === 0) {
            console.error(
              `[scaffoldProject] WARNING: ${scaffoldId}/node_modules is empty ` +
              `but package.json declares deps. Run \`cd scaffolding/${scaffoldId} && npm install\` ` +
              `to restore the scaffold's preinstalledModules contract.`,
            );
          }
        }
      }
    } catch { /* scaffold health probe is advisory — never block the clone */ }

    await fs.ensureDir(absProjectPath);
    const cpArgs = process.platform === 'darwin'
      ? ['-cR', `${sourcePath}/.`, absProjectPath]
      : ['-r', '--reflink=auto', `${sourcePath}/.`, absProjectPath];
    try {
      execFileSync('cp', cpArgs, { stdio: 'pipe' });
    } catch (err) {
      const stderr = String(err?.stderr || err?.message || '');
      const isDarwinClonefileCrossDevice =
        process.platform === 'darwin' &&
        /clonefile failed|Cross-device link/i.test(stderr);
      if (!isDarwinClonefileCrossDevice) throw err;

      // `cp -cR` is fast on one APFS volume but fails across volumes
      // (for example repo on /Volumes and generated project in /tmp).
      // Fall back to a normal byte copy so local harness and E2E runs
      // stay portable.
      execFileSync('cp', ['-R', `${sourcePath}/.`, absProjectPath], { stdio: 'pipe' });
    }

    // Preset overlay: drop the sibling presets, lay this preset's shell and
    // reference game over the base, and write the project manifest under the
    // routing id so every manifest reader keeps keying on the id it knows.
    if (presetPath) {
      const { applyScaffoldPreset } = await import('../agent/scaffoldManifest.js');
      await applyScaffoldPreset(absProjectPath, {
        scaffoldId, preset, presetRoot: presetPath, manifest: scaffoldManifest,
      });
    }

    // Shared kit: the codebase:check runner and the helper files the manifest
    // lists under kit.files live once under web/scaffolding/_kit and are copied
    // in here, the same hook stageScaffold uses. A fixture without a manifest
    // has no kit to receive.
    if (scaffoldManifest) {
      const { materialiseKit } = await import('../agent/scaffoldManifest.js');
      await materialiseKit(absProjectPath, scaffoldManifest);
    }

    // Post-copy: strip authoring/demo cruft recursively. This keeps the
    // generated project small enough for agents to scan quickly while
    // preserving runtime source, scaffold manifests, checks, and deps.
    const stripExcluded = async (dir) => {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules') {
            continue;
          }
          if (EXCLUDED_DIRS.has(entry.name)) {
            await fs.rm(fullPath, { recursive: true, force: true });
            continue;
          }
          await stripExcluded(fullPath);
        } else if (
          EXCLUDED_FILENAMES.has(entry.name)
          || EXCLUDED_FILE_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))
        ) {
          await fs.rm(fullPath, { force: true });
        }
      }
    };
    await stripExcluded(absProjectPath);

    // Seed the dependency fingerprint after copy. buildSandbox skips install
    // only when matching modules are already present; fresh-checkout scaffolds
    // install first, and later package.json edits invalidate the fingerprint.
    try {
      const { writeDependencyFingerprint } = await import('./dependencyFingerprint.js');
      await writeDependencyFingerprint(absProjectPath, { source: 'scaffold' });
    } catch (err) {
      console.warn(`[scaffoldProject] dependency fingerprint seed skipped for ${path.basename(absProjectPath)}:`, err.message);
    }

    // Init a fresh git repo in the project. We deliberately stripped the
    // scaffold's `.git` above (don't want its history), but without an
    // init here `gitCommit(projectDir, ...)` calls later walk *up* the
    // filesystem looking for a `.git` — they find the main app repo
    // ({repo-root}/.git) and commit the scaffold-adopts-main diff onto
    // the main branch. That's how we ended up with "scaffold: scaffold-X"
    // commits landing on kaspa-dev and deleting whatever dev was shipping.
    // Having our own `.git` here contains every project commit to its
    // own repo. Fast (<50ms) — `git init` + one empty commit.
    try {
      execFileSync('git', ['init', '--quiet', '-b', 'main'], { cwd: absProjectPath, stdio: 'ignore', timeout: 5_000 });
      execFileSync('git', ['config', 'user.name', 'Codebase'], { cwd: absProjectPath, stdio: 'ignore', timeout: 3_000 });
      execFileSync('git', ['config', 'user.email', 'bot@codebase.design'], { cwd: absProjectPath, stdio: 'ignore', timeout: 3_000 });
      execFileSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: absProjectPath, stdio: 'ignore', timeout: 5_000 });
    } catch (err) {
      // Non-fatal — the project is still usable even if git init fails;
      // downstream gitCommit calls will just no-op with a warning. But
      // log loudly because this is the safety net that prevents the
      // auto-commit-in-wrong-cwd class of bug.
      console.warn(`[scaffoldProject] git init failed for ${path.basename(absProjectPath)}:`, err.message);
    }

    // Build filesCopied list for callers/tests. Walk the destination once
    // (already on local disk) — still fewer syscalls than the old copy path.
    const filesCopied = [];
    const collect = async (dir, relPrefix = '') => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules') continue; // large; don't enumerate
          await collect(path.join(dir, entry.name), rel);
        } else if (entry.isFile()) {
          filesCopied.push(rel);
        }
      }
    };
    await collect(absProjectPath);

    // Initialize a fresh git repo in the project. Without this, later
    // gitCommit() calls find no .git here and walk up to the monorepo
    // root — every build commit then lands in the wrong repo with a
    // diff that deletes everything outside the scaffold.
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: absProjectPath, stdio: 'pipe' });
    execFileSync(
      'git',
      ['-c', 'user.name=Codebase', '-c', 'user.email=bot@codebase.design', 'add', '-A'],
      { cwd: absProjectPath, stdio: 'pipe' },
    );
    execFileSync(
      'git',
      [
        '-c', 'user.name=Codebase',
        '-c', 'user.email=bot@codebase.design',
        'commit', '-q', '-m', `scaffold: ${scaffoldId}`, '--allow-empty',
      ],
      { cwd: absProjectPath, stdio: 'pipe' },
    );

    // Persist scaffoldId to the disk metadata file. saveProjectMetadata
    // Derive projectType from the scaffold so it agrees with what the
    // build validator will branch on. detectProjectType() runs from the
    // raw prompt before scaffold selection and defaults to built-frontend
    // for ambiguous prompts; without this re-derivation, scaffold-next
    // projects ended up with type "built-frontend" and the validator
    // chased a phantom dist/index.html. The same derived type is handed to
    // Convex below so the stored row agrees.
    const derivedType = projectTypeForScaffold(scaffoldId);

    // does a read-modify-write so we don't clobber any existing fields.
    const { readMetadata, writeMetadata } = await import('../lib/metadata.js');
    const existing = (await readMetadata(projectPath)) || {};
    const nextMetadata = { ...existing, scaffoldId };
    if (derivedType) {
      nextMetadata.type = derivedType;
      nextMetadata.projectType = derivedType;
      nextMetadata.metadata = {
        ...(existing.metadata || {}),
        scaffoldId,
        type: derivedType,
      };
    }
    await writeMetadata(projectPath, nextMetadata);

    // Realign the in-memory cache too — the just-created session entry
    // already captured projectType from the prompt-heuristic; without
    // this, the in-flight build still sees the wrong type until reload.
    const cached = this.projectsMetadata.get(projectId);
    if (cached) {
      cached.metadata = cached.metadata || {};
      cached.metadata.scaffoldId = scaffoldId;
      if (derivedType) {
        cached.metadata.type = derivedType;
        cached.type = derivedType;
        cached.projectType = derivedType;
      }
    }

    // Sync scaffoldId to the Convex projects table via the internal
    // mutation. If this fails (Convex outage, network blip, auth issue),
    // the filesystem clone still succeeded so the build can proceed —
    // we return convexSynced: false and let the next build retry.
    let convexSynced = false;
    try {
      const { convexMutation } = await import('../lib/convexClient.js');
      // A named reference avoids importing generated files from outside the
      // backend package, which breaks when the production image flattens the
      // backend to /app and keeps Convex sources under /app/dist/convex.
      const setScaffoldId = makeFunctionReference('projects:setScaffoldId');
      await convexMutation(setScaffoldId, {
        projectId,
        scaffoldId,
        ...(derivedType ? { type: derivedType } : {}),
      });
      convexSynced = true;
    } catch {
      // Swallow — the filesystem side is the source of truth for the build.
      // The next build's setLatestBuildId will re-sync the project row.
    }

    return { ok: true, filesCopied, convexSynced };
  }

  /**
   * Get a cached project by ID (concurrent-safe).
   * @param {string} projectId
   * @returns {Object|null}
   */
  getProjectById(projectId) {
    return normalizeScaffoldProjectMetadata(this.projectsMetadata.get(projectId) || null);
  }

  /**
   * Complete a project by ID.
   * @param {string} projectId
   */
  async completeProject(projectId) {
    const project = this.projectsMetadata.get(projectId);

    if (!project) return;

    if (!project.metadata) {
      project.metadata = {};
    }
    project.status = 'completed';
    project.metadata.status = 'completed';
    project.completedAt = new Date().toISOString();
    await this.saveProjectMetadata(project);

    console.log(`[ProjectService] Project completed: ${project.fullName}`);
    return project;
  }

  /**
   * List projects, optionally filtered to one userId. Callers SHOULD
   * pass userId — the unfiltered variant is for admin reporting only.
   * @param {string} [userId]  if set, only projects owned by this user are returned.
   * @returns {Array} Array of project info
   */
  async listProjects(userId) {
    try {
      const projects = [];

      // Recursively search for metadata files (checks both new and legacy filenames)
      const { readMetadata } = await import('../lib/metadata.js');
      const findProjects = async (dirPath) => {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });

        for (const entry of entries) {
          const fullPath = path.join(dirPath, entry.name);

          if (entry.isDirectory()) {
            if (PROJECT_SCAN_SKIP_DIRS.has(entry.name)) {
              continue;
            }
            const metadata = await readMetadata(fullPath);
            if (metadata) {
              
              // IMPORTANT: Always use the actual directory path where we found the metadata
              // This ensures the path is correct even if the server was moved
              metadata.path = fullPath;
              normalizeScaffoldProjectMetadata(metadata);
              
              projects.push(metadata);
            } else {
              // Recursively search subdirectories (for user directories)
              await findProjects(fullPath);
            }
          }
        }
      };

      await this.migrateLegacyUserDirs();
      await findProjects(this.baseOutputDir);

      // Sort by creation date (newest first)
      projects.sort((a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      // Ownership filter: when called with a userId, return ONLY projects
      // owned by that user. Unowned (falsy userId) projects are excluded so
      // they can't be enumerated cross-tenant. Admin reporting paths pass
      // undefined to keep the unfiltered view.
      if (userId) {
        return projects.filter((p) => p.userId === userId);
      }
      return projects;
    } catch (error) {
      console.error('Failed to list projects:', error);
      return [];
    }
  }

  /**
   * Get project files tree
   * @param {string} projectId - Project ID
   * @returns {Array} Files tree
   */
  async getProjectFiles(projectId) {
    const project = findCachedProjectByIdentifier(this.projectsMetadata, projectId) ||
                    (await this.listProjects()).find(p => matchesProjectIdentifier(p, projectId));

    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }

    // Always scan disk when path is available — metadata cache goes stale
    // after user creates/deletes/renames files via the editor
    if (project.path) {
      try {
        const scanned = [];
        const scanDir = async (dir, rel = '') => {
          const entries = await fs.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'AGENTS.md') continue;
            const fullPath = path.join(dir, entry.name);
            const relPath = rel ? `${rel}/${entry.name}` : entry.name;
            if (entry.isDirectory()) {
              await scanDir(fullPath, relPath);
            } else {
              const stat = await fs.stat(fullPath);
              scanned.push({ name: entry.name, path: relPath, fullPath, size: stat.size });
            }
          }
        };
        await scanDir(project.path);
        return scanned;
      } catch {
        // Disk scan failed — fall back to metadata cache
      }
    }

    // Fallback: use cached metadata if disk is unavailable
    if (project.files && project.files.length > 0) {
      return project.files;
    }

    return [];
  }

  /**
   * Invalidate the findIndexHtml cache for a project. Call this after any
   * file write to the project so the next findIndexHtml call does a fresh
   * lookup.
   */
  invalidateIndexCache(projectId) {
    this._indexHtmlCache.delete(projectId);
  }

  /**
   * Find index.html in a project by checking a short list of canonical
   * paths. Previously also walked the project tree 2 levels deep and
   * carried a `needsDevServer` field — both removed per validator-as-gate
   * §4 step 11, since the reactive previewState subscription is now the
   * primary preview-resolution path. This function is only invoked by
   * the /index-location manual-retry endpoint for legacy projects.
   *
   * @returns {Promise<{path: string}|null>}
   */
  async findIndexHtml(projectId) {
    const cached = this._indexHtmlCache.get(projectId);
    if (cached && (Date.now() - cached.timestamp) < this._indexCacheTTL) {
      return cached.result;
    }

    const project = findCachedProjectByIdentifier(this.projectsMetadata, projectId) ||
                    (await this.listProjects()).find(p => matchesProjectIdentifier(p, projectId));
    if (!project) return null;

    let isBundlerProject = false;
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(project.path, 'package.json'), 'utf-8'));
      isBundlerProject = !!pkg.scripts?.build;
    } catch { /* no package.json or invalid */ }

    // Bundler projects prefer dist/ over root — root index.html has
    // unresolved module imports that 404 in the preview iframe.
    const searchPaths = isBundlerProject
      ? ['dist/index.html', 'build/index.html', 'index.html', 'public/index.html']
      : ['index.html', 'public/index.html', 'dist/index.html', 'build/index.html', 'src/index.html'];

    for (const searchPath of searchPaths) {
      try {
        await fs.access(path.join(project.path, searchPath));
        const result = { path: searchPath };
        this._indexHtmlCache.set(projectId, { result, timestamp: Date.now() });
        return result;
      } catch {
        // Try the next candidate.
      }
    }

    this._indexHtmlCache.set(projectId, { result: null, timestamp: Date.now() });
    return null;
  }

  /**
   * Get project by ID
   * @param {string} projectId - Project ID
   * @returns {Promise<Object|null>} Project object or null
   */
  async getProject(projectId) {
    return normalizeScaffoldProjectMetadata(await this.findProjectByIdentifier(projectId));
  }

  /**
   * Locate a migrated project record when its durable source tree has not yet
   * been restored to projectfs. Convex is the authority for the mapping;
   * storage is only used after that lookup succeeds.
   */
  async findPersistedProjectByIdentifier(projectId) {
    try {
      const { convexQuery } = await import('../lib/convexClient.js');
      const lookups = [
        [makeFunctionReference('projects:getInternal'), { projectId }],
        [makeFunctionReference('projects:getByUuidInternal'), { uuid: projectId }],
        [makeFunctionReference('projects:getBySessionInternal'), { sessionId: projectId }],
      ];

      for (const [reference, args] of lookups) {
        const project = await convexQuery(reference, args);
        if (project) return project;
      }
    } catch (error) {
      console.warn(`[ProjectService] persisted project lookup failed for ${projectId}:`, error.message);
    }
    return null;
  }

  /**
   * Restore one migrated project from Garage into the shared projectfs mount.
   * Every path is derived from the authoritative Convex record, then confined
   * beneath baseOutputDir before any storage object is written.
   */
  async hydrateProjectFromStorage(project) {
    const userId = typeof project?.userId === 'string' ? project.userId : '';
    const storedDir = typeof project?.projectDir === 'string' ? project.projectDir : '';
    const relativeDir = path.posix.normalize(storedDir.replaceAll('\\', '/'));
    if (
      !userId
      || !relativeDir
      || relativeDir === '.'
      || relativeDir.startsWith('../')
      || path.posix.isAbsolute(relativeDir)
    ) {
      return null;
    }
    // Rows written before userDirName carry the raw owner id (`x402:0x…`)
    // as the first segment; either form must still name this owner.
    const safeUserDir = userDirName(userId);
    const ownerPrefix = [`${safeUserDir}/`, `${userId}/`].find((prefix) => relativeDir.startsWith(prefix));
    if (!ownerPrefix) return null;
    const projectRelative = relativeDir.slice(ownerPrefix.length);

    const projectPath = path.resolve(this.baseOutputDir, safeUserDir, ...projectRelative.split('/'));
    const basePath = path.resolve(this.baseOutputDir);
    if (!projectPath.startsWith(`${basePath}${path.sep}`)) return null;
    // Moves a legacy folder into place first so the existence check below sees it.
    this.resolveUserDir(userId);

    const existing = await (await import('../lib/metadata.js')).readMetadata(projectPath);
    if (existing) {
      existing.path = projectPath;
      cacheProjectAliases(this.projectsMetadata, existing);
      return normalizeScaffoldProjectMetadata(existing);
    }

    const inFlight = this._storageHydrations.get(projectPath);
    if (inFlight) return inFlight;

    const hydration = (async () => {
      const { listObjects, getObject } = await import('../lib/storage.js');
      const { readMetadata, writeMetadata } = await import('../lib/metadata.js');
      // Storage keys follow whichever owner segment the project was synced
      // under; try the stored one, then the other form.
      let prefix = `${relativeDir}/`;
      let keys = await listObjects(prefix);
      const otherPrefix = `${ownerPrefix === `${userId}/` ? safeUserDir : userId}/${projectRelative}/`;
      if (keys.length === 0 && otherPrefix !== prefix) {
        prefix = otherPrefix;
        keys = await listObjects(prefix);
      }
      if (keys.length === 0 || keys.length > 10_000) return null;

      const stagingPath = `${projectPath}.restore-${randomUUID()}`;
      await fs.ensureDir(stagingPath);
      try {
        for (const key of keys) {
          if (!key.startsWith(prefix)) continue;
          const relativeFile = key.slice(prefix.length);
          if (!relativeFile || relativeFile.endsWith('/')) continue;
          const destination = path.resolve(stagingPath, ...relativeFile.split('/'));
          if (!destination.startsWith(`${stagingPath}${path.sep}`)) {
            throw new Error(`storage key escaped project root: ${key}`);
          }
          await fs.ensureDir(path.dirname(destination));
          await fs.writeFile(destination, await getObject(key));
        }

        const metadata = await readMetadata(stagingPath);
        if (!metadata) throw new Error('restored project has no metadata');
        metadata.id = project.projectId || metadata.id;
        metadata.uuid = project.uuid || metadata.uuid;
        metadata.sessionId = project.sessionId || metadata.sessionId;
        metadata.userId = userId;
        metadata.fullName = path.basename(projectPath);
        metadata.path = projectPath;
        metadata.scaffoldId = project.scaffoldId || metadata.scaffoldId;
        metadata.metadata = {
          ...(metadata.metadata || {}),
          ...(project.scaffoldId ? { scaffoldId: project.scaffoldId } : {}),
          ...(project.status ? { status: project.status } : {}),
        };
        metadata.status = project.status || metadata.status;
        await writeMetadata(stagingPath, metadata);

        await fs.ensureDir(path.dirname(projectPath));
        if (await fs.pathExists(projectPath)) {
          await fs.remove(stagingPath);
          const raced = await readMetadata(projectPath);
          if (!raced) return null;
          raced.path = projectPath;
          cacheProjectAliases(this.projectsMetadata, raced);
          return normalizeScaffoldProjectMetadata(raced);
        }

        await fs.move(stagingPath, projectPath, { overwrite: false });

        // Legacy exports omit .git. Give the restored source a contained
        // baseline so git UI actions never walk up into the application repo.
        try {
          const { execFileSync } = await import('child_process');
          const gitOptions = { cwd: projectPath, stdio: 'ignore', timeout: 5_000 };
          execFileSync('git', ['init', '--quiet', '-b', 'main'], gitOptions);
          execFileSync('git', ['config', 'user.name', 'Codebase'], gitOptions);
          execFileSync('git', ['config', 'user.email', 'bot@codebase.design'], gitOptions);
          execFileSync('git', ['add', '-A'], gitOptions);
          execFileSync('git', ['commit', '--allow-empty', '-m', 'restore migrated project'], gitOptions);
        } catch (error) {
          console.warn(`[ProjectService] git bootstrap skipped for ${metadata.id}:`, error.message);
        }

        cacheProjectAliases(this.projectsMetadata, metadata);
        this.invalidateIndexCache(metadata.id);
        console.log(`[ProjectService] Restored migrated project: ${metadata.fullName}`);
        return normalizeScaffoldProjectMetadata(metadata);
      } catch (error) {
        await fs.remove(stagingPath).catch(() => {});
        throw error;
      }
    })();

    this._storageHydrations.set(projectPath, hydration);
    try {
      return await hydration;
    } finally {
      this._storageHydrations.delete(projectPath);
    }
  }

  /**
   * Find one project by short id, shareable UUID, or session id.
   *
   * Unlike listProjects(), this stops once the target is found and can enforce
   * a time budget. Workspace session restore uses this path, so an unknown
   * share URL cannot keep the UI in its initial loading phase indefinitely.
   *
   * @param {string} projectId
   * @param {{timeoutMs?: number}} options
   * @returns {Promise<Object|null>}
   */
  async findProjectByIdentifier(projectId, options = {}) {
    const cached = findCachedProjectByIdentifier(this.projectsMetadata, projectId);
    if (cached) return normalizeScaffoldProjectMetadata(cached);

    const timeoutMs = Number(options.timeoutMs) || 0;
    const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : Number.POSITIVE_INFINITY;
    const { readMetadata } = await import('../lib/metadata.js');

    const assertWithinBudget = () => {
      if (Date.now() > deadline) {
        throw createProjectLookupTimeoutError(projectId, timeoutMs);
      }
    };

    const findProjects = async (dirPath) => {
      assertWithinBudget();

      let entries;
      try {
        entries = await fs.readdir(dirPath, { withFileTypes: true });
      } catch {
        return null;
      }

      for (const entry of entries) {
        assertWithinBudget();
        if (!entry.isDirectory() || PROJECT_SCAN_SKIP_DIRS.has(entry.name)) {
          continue;
        }

        const fullPath = path.join(dirPath, entry.name);
        const metadata = await readMetadata(fullPath);
        if (metadata) {
          metadata.path = fullPath;
          normalizeScaffoldProjectMetadata(metadata);
          cacheProjectAliases(this.projectsMetadata, metadata);
          if (matchesProjectIdentifier(metadata, projectId)) {
            return metadata;
          }
          continue;
        }

        const found = await findProjects(fullPath);
        if (found) return found;
      }

      return null;
    };

    await this.migrateLegacyUserDirs();
    const localProject = await findProjects(this.baseOutputDir);
    if (localProject) return normalizeScaffoldProjectMetadata(localProject);

    const persistedProject = await this.findPersistedProjectByIdentifier(projectId);
    if (!persistedProject) return null;
    try {
      return await this.hydrateProjectFromStorage(persistedProject);
    } catch (error) {
      console.warn(`[ProjectService] failed to restore migrated project ${projectId}:`, error.message);
      return null;
    }
  }

  /**
   * Read file from project
   * @param {string} projectId - Project ID
   * @param {string} filePath - File path relative to project
   * @returns {string} File content
   */
  async readProjectFile(projectId, filePath) {
    // First try cache, then search
    let project = findCachedProjectByIdentifier(this.projectsMetadata, projectId);
    
    if (!project) {
      const allProjects = await this.listProjects();
      project = allProjects.find(p => matchesProjectIdentifier(p, projectId));
      
      if (project) {
        // Add aliases to cache for future requests. Workspace routes commonly
        // carry the shareable UUID, while runtime preview processes use the
        // short id.
        cacheProjectAliases(this.projectsMetadata, project);
      } else {
        // Log all project IDs to help debug
        console.log(`🔍 Project ${projectId} not found. Available: ${allProjects.map(p => p.id).join(', ')}`);
      }
    }
    
    if (!project) {
      console.error(`❌ Project not found: ${projectId}`);
      console.error(`   Cache size: ${this.projectsMetadata.size}`);
      throw new Error(`Project not found: ${projectId}`);
    }

    // Verify project path exists
    const projectExists = await fs.pathExists(project.path);
    if (!projectExists) {
      console.error(`❌ Project path does not exist: ${project.path}`);
      throw new Error(`Project directory not found: ${project.path}`);
    }

    // Containment guard. path.join(project.path, '../../etc/passwd') resolves
    // OUTSIDE the project root; path.resolve normalizes the `..` sequences so
    // a startsWith check against the resolved project root catches traversal
    // before any fs.readFile lands. Strategy 3/4 use path.basename() which
    // strips directory components, so only Strategies 1-2 need this guard.
    const projectRoot = path.resolve(project.path);
    const projectRootWithSep = projectRoot + path.sep;
    const isWithinProject = (candidate) => {
      const resolved = path.resolve(projectRoot, candidate);
      return resolved === projectRoot || resolved.startsWith(projectRootWithSep);
    };

    // Strategy 1: Try the exact path first
    const fullPath = path.join(project.path, filePath);

    if (!isWithinProject(filePath) || hasGitSegment(filePath)) {
      // Don't leak the resolved absolute path — just refuse.
      const err = new Error(`Invalid file path: ${filePath}`);
      err.code = 'PATH_OUTSIDE_PROJECT';
      throw err;
    }

    // Real-path check on every candidate: a repo can hold symlinks that lead
    // outside the project (e.g. to /proc/self/environ).
    if (await fs.pathExists(fullPath) && await isRealPathInside(project.path, fullPath)) {
      try {
        const content = await fs.readFile(fullPath, 'utf8');
        return content;
      } catch (readError) {
        console.error(`❌ File exists but failed to read: ${readError.message}`);
      }
    }

    // Strategy 2: Try static fallback paths (only log when needed)
    const fallbackPaths = this.generateFallbackPaths(filePath);

    for (const fallbackPath of fallbackPaths) {
      // generateFallbackPaths derives from filePath (basename-based today),
      // but guard anyway — defense in depth against future fallback logic.
      if (!isWithinProject(fallbackPath)) continue;
      const fallbackFullPath = path.join(project.path, fallbackPath);

      if (await fs.pathExists(fallbackFullPath) && await isRealPathInside(project.path, fallbackFullPath)) {
        try {
          const content = await fs.readFile(fallbackFullPath, 'utf8');
          console.log(`✅ [Strategy 2] Fallback succeeded: ${fallbackPath}`);
          return content;
        } catch {
          // Continue to next fallback
        }
      }
    }
    
    // Strategy 3: Recursive search by filename
    console.log(`⚠️ Fallbacks failed, trying recursive search...`);
    const fileName = path.basename(filePath);
    const foundPath = await this.findFileRecursively(project.path, fileName);
    
    if (foundPath && await isRealPathInside(project.path, foundPath)) {
      try {
        const content = await fs.readFile(foundPath, 'utf8');
        console.log(`✅ [Strategy 3] Recursive search found: ${foundPath}`);
        return content;
      } catch {
        // Continue to alternative search
      }
    }
    
    // Strategy 4: Search by similar filename (handle style.css vs styles.css, etc.)
    console.log(`⚠️ Recursive search failed, trying fuzzy filename search...`);
    const similarNames = this.generateSimilarFilenames(fileName);
    
    for (const similarName of similarNames) {
      const similarPath = await this.findFileRecursively(project.path, similarName);
      if (similarPath && await isRealPathInside(project.path, similarPath)) {
        try {
          const content = await fs.readFile(similarPath, 'utf8');
          console.log(`✅ [Strategy 4] Fuzzy search found: ${similarPath} (requested: ${fileName})`);
          return content;
        } catch {
          // Continue to next similar name
        }
      }
    }
    
    // Log project structure for debugging
    await this.logProjectStructure(project.path);
    
    // All strategies failed
    const error = new Error(`File not found: ${filePath}`);
    error.path = fullPath;
    error.projectPath = project.path;
    throw error;
  }

  /**
   * Recursively find a file by name in a directory
   * @param {string} dir - Directory to search
   * @param {string} fileName - File name to find
   * @param {number} maxDepth - Maximum recursion depth
   * @returns {Promise<string|null>} Full path to file or null
   */
  async findFileRecursively(dir, fileName, maxDepth = 5, currentDepth = 0) {
    if (currentDepth > maxDepth) return null;
    
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      
      // First check files in current directory
      for (const entry of entries) {
        if (entry.isFile() && entry.name === fileName) {
          return path.join(dir, entry.name);
        }
      }
      
      // Then search subdirectories (skip node_modules, .git, etc.)
      for (const entry of entries) {
        if (entry.isDirectory() && !this.shouldSkipDirectory(entry.name)) {
          const found = await this.findFileRecursively(
            path.join(dir, entry.name), 
            fileName, 
            maxDepth, 
            currentDepth + 1
          );
          if (found) return found;
        }
      }
    } catch {
      // Directory might not be readable
    }

    return null;
  }

  /**
   * Check if a directory should be skipped during search
   * @param {string} dirName - Directory name
   * @returns {boolean} Whether to skip
   */
  shouldSkipDirectory(dirName) {
    const skipDirs = [
      'node_modules', '.git', '.next', '.vite', '.cache',
      'coverage', '__pycache__', '.phrase'
    ];
    return dirName.startsWith('.') || skipDirs.includes(dirName);
  }

  /**
   * Generate similar filenames for fuzzy matching
   * @param {string} fileName - Original filename
   * @returns {Array<string>} Similar filenames to try
   */
  generateSimilarFilenames(fileName) {
    const similar = [];
    const ext = path.extname(fileName);
    const base = path.basename(fileName, ext);
    
    if (ext === '.css') {
      // style.css <-> styles.css <-> main.css <-> app.css
      if (base === 'style') similar.push('styles.css', 'main.css', 'app.css', 'index.css');
      if (base === 'styles') similar.push('style.css', 'main.css', 'app.css', 'index.css');
      if (base === 'main') similar.push('style.css', 'styles.css', 'app.css', 'index.css');
    }
    
    if (ext === '.js') {
      // main.js <-> index.js <-> app.js <-> script.js
      if (base === 'main') similar.push('index.js', 'app.js', 'script.js');
      if (base === 'index') similar.push('main.js', 'app.js', 'script.js');
      if (base === 'app') similar.push('main.js', 'index.js', 'script.js');
      if (base === 'script') similar.push('main.js', 'index.js', 'app.js');
      // Also try .jsx versions
      similar.push(...similar.map(f => f.replace('.js', '.jsx')));
      similar.push(fileName.replace('.js', '.jsx'));
    }
    
    return [...new Set(similar)]; // Remove duplicates
  }

  /**
   * Log project directory structure for debugging
   * @param {string} projectPath - Project path
   */
  async logProjectStructure(projectPath) {
    console.log(`📂 Project structure for debugging:`);
    
    const logDir = async (dir, indent = '') => {
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (this.shouldSkipDirectory(entry.name)) continue;
          
          const fullPath = path.join(dir, entry.name);
          const relativePath = path.relative(projectPath, fullPath);
          
          if (entry.isDirectory()) {
            console.log(`${indent}📁 ${relativePath}/`);
            await logDir(fullPath, indent + '  ');
          } else {
            console.log(`${indent}📄 ${relativePath}`);
          }
        }
      } catch {
        // Ignore errors
      }
    };
    
    await logDir(projectPath);
  }

  /**
   * Generate fallback paths for common naming variations
   * @param {string} filePath - Original file path
   * @returns {Array<string>} Array of fallback paths to try
   */
  generateFallbackPaths(filePath) {
    const fallbacks = [];
    const ext = path.extname(filePath);
    const basename = path.basename(filePath, ext);
    const dirname = path.dirname(filePath);
    
    // Common directory prefixes to try
    const prefixes = ['', 'src/', 'public/', 'assets/', 'static/'];
    
    // Common CSS variations
    if (ext === '.css') {
      const cssNames = [basename];
      if (basename === 'style') cssNames.push('styles', 'main', 'app', 'index');
      if (basename === 'styles') cssNames.push('style', 'main', 'app', 'index');
      if (basename === 'main') cssNames.push('style', 'styles', 'app', 'index');
      
      for (const prefix of prefixes) {
        for (const name of cssNames) {
          fallbacks.push(`${prefix}${name}.css`);
          fallbacks.push(`${prefix}css/${name}.css`);
          fallbacks.push(`${prefix}styles/${name}.css`);
        }
      }
    }
    
    // Common JS variations
    if (ext === '.js' || ext === '.jsx') {
      const jsNames = [basename];
      if (basename === 'main') jsNames.push('index', 'app', 'script');
      if (basename === 'index') jsNames.push('main', 'app', 'script');
      if (basename === 'app') jsNames.push('main', 'index', 'script');
      
      for (const prefix of prefixes) {
        for (const name of jsNames) {
          fallbacks.push(`${prefix}${name}.js`);
          fallbacks.push(`${prefix}${name}.jsx`);
          fallbacks.push(`${prefix}js/${name}.js`);
          fallbacks.push(`${prefix}scripts/${name}.js`);
        }
      }
    }
    
    // If the original had a directory, also try root
    if (dirname && dirname !== '.') {
      fallbacks.push(path.basename(filePath));
    }
    
    // Remove duplicates and the original path
    return [...new Set(fallbacks)].filter(p => p !== filePath);
  }
}

// Create singleton instance
export const projectService = new ProjectService();

export default projectService;
