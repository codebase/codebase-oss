/**
 * Build Validator
 *
 * This module exposes two validation functions:
 *
 * 1. `validate({ ... })` — the validator-as-gate Phase 2 implementation.
 *    A pure filesystem check that runs once per build after `npm run build`
 *    returns. Scaffold-aware, with a legacy fallback for projects that
 *    predate scaffoldId. Returns a
 *    structured `{ ok, ... }` result that the build pipeline writes to
 *    Convex `projects.previewState` via setPreviewState.
 *    See .settings/features/feature-workspace-validatorAsAGate.md for the contract.
 *
 * 2. `serverSideValidate(projectId, projectDir, files, projectType)` — the
 *    legacy HTTP-based validator. After static validateBuild() checks pass,
 *    hits the preview server over HTTP to catch broken resource refs at
 *    runtime. Still called from nativeStreamProcessor.js and streamProcessor.js
 *    until the validator-gate migration completes.
 *
 * The two functions catch different classes of bugs. The filesystem
 * validator catches AI corrupting the scaffold's known-good shape without
 * needing the preview server. The HTTP validator catches URL-rewriting and
 * preview-path bugs that only show up when a real HTTP request hits the
 * file. They coexist during the migration and may be unified later.
 */
import { promises as fsp } from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createLogger } from '../lib/logger.js';
import { parseProtectedFiles } from '../lib/rulesParser.js';
import { env } from '../lib/env.js';
import { loadProjectManifest } from '../agent/scaffoldManifest.js';
import { getScaffold } from '../services/scaffoldRegistry.js';

const log = createLogger('BuildValidator');
const execFileAsync = promisify(execFile);
const EXTERNAL_FONT_SERVICE_RE = /(?:https?:)?\/\/fonts\.(?:googleapis|gstatic)\.com[^\s"'<>)]*/gi;

function findExternalFontServiceRefs(text) {
  return [...new Set(String(text || '').match(EXTERNAL_FONT_SERVICE_RE) || [])];
}

// ─── validator-as-gate: scaffold invariants ────────────────────────────────
//
// `RULES.md` is the source of truth for the scaffold-invariants list (read
// via parseProtectedFiles). The other invariants — expected entry file,
// baseDir, proxyMode — describe how the validator interprets the build
// output and come from the manifest: the project's own copy when it has one,
// else the registry's. `fallbackProtectedFiles` (the manifest's entryFiles)
// is only used when RULES.md is absent or its invariants section is
// empty/unparseable.
//
// RULES.md still supplies inventory telemetry, but absence is not a post-build
// veto. Deletion prevention belongs to protectedPathGuard before mutation.
// Re-checking the full starter inventory here falsely rejects repaired legacy
// projects whose baseline was already incomplete, even when compile, output,
// and browser validation all pass.

/**
 * How the validator reads a project's build output, from its manifest.
 * `manifest` is the project's cloned copy; any field it lacks falls back to
 * the scaffold's registry manifest, so a project created before a manifest
 * field existed is validated like a fresh one.
 *
 * @param {object} manifest
 * @param {object} fallback
 */
function invariantsFromManifest(manifest, fallback) {
  const previewMode = manifest.previewMode ?? fallback.previewMode;
  const proxyMode = previewMode === 'proxy';
  const entryFiles = Array.isArray(manifest.entryFiles) && manifest.entryFiles.length > 0
    ? manifest.entryFiles
    : (fallback.entryFiles ?? []);
  return {
    expectedEntry: proxyMode ? null : (manifest.expectedEntry ?? fallback.expectedEntry ?? 'index.html'),
    expectedBaseDir: proxyMode ? null : (manifest.buildOutput ?? fallback.buildOutput ?? ''),
    proxyMode,
    fallbackProtectedFiles: entryFiles.slice(),
  };
}

/**
 * Validate that a finished build is previewable.
 *
 * Runs once per build at the moment `npm run build` returns. Pure function
 * over disk state — no network, no mutations, no logging beyond debug.
 *
 * @param {object} input
 * @param {string} input.projectId            - Short project identifier
 * @param {string} input.projectPath          - Absolute filesystem path to project root
 * @param {string} [input.scaffoldId]         - Scaffold the project was cloned from, if any
 * @param {string} [input.projectType]        - Legacy heuristic type for the fallback path
 * @param {string} [input.buildLog]           - Tail of stderr/stdout from npm run build
 * @param {number} [input.buildExitCode]      - Exit code of npm run build (0 = success)
 * @param {number} [input.proxyPort]          - Dev server port for proxy-mode projects
 * @returns {Promise<ValidationResult>}
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md
 */
export async function validate(input) {
  const {
    projectId,
    projectPath,
    scaffoldId,
    projectType,
    buildLog = '',
    buildExitCode = 0,
    proxyPort,
  } = input;

  // Build-step failure is the same for scaffold and legacy paths.
  if (buildExitCode !== 0) {
    return {
      ok: false,
      reason: 'build-error',
      buildLog,
      hint: 'Build failed — see log for details.',
    };
  }

  // Primary path: scaffold-aware validation.
  const scaffold = getScaffold(scaffoldId);
  if (scaffold) {
    const projectManifest = await loadProjectManifest(projectPath);
    const invariants = invariantsFromManifest(projectManifest ?? {}, scaffold.manifest);
    return await _validateScaffold({
      projectId,
      projectPath,
      invariants,
      proxyPort,
    });
  }

  // Fallback path: legacy projects without a scaffoldId.
  if (projectType) {
    return await _validateLegacy({ projectId, projectPath, projectType, proxyPort });
  }

  // Neither scaffoldId nor projectType — we don't know how to validate this.
  return {
    ok: false,
    reason: 'unknown',
    hint: 'No scaffoldId or projectType provided. The validator cannot determine what to check.',
  };
}

async function _validateScaffold({ projectId, projectPath, invariants, proxyPort }) {
  // Determine the scaffold-invariants list: RULES.md is the source of truth,
  // with the hardcoded fallback used only when RULES.md is missing or its
  // invariants section is empty.
  let protectedFiles = null;
  try {
    const rulesPath = path.join(projectPath, 'RULES.md');
    const rulesContent = await fsp.readFile(rulesPath, 'utf-8');
    protectedFiles = parseProtectedFiles(rulesContent);
  } catch {
    // RULES.md missing or unreadable — fall through to fallback.
  }
  if (!protectedFiles || protectedFiles.length === 0) {
    protectedFiles = invariants.fallbackProtectedFiles.slice();
  }

  // Include RULES.md itself in inventory telemetry. The pre-mutation path guard
  // is authoritative for deletion attempts; this post-build pass reports
  // baseline drift without overriding executable QA.
  if (!protectedFiles.includes('RULES.md')) {
    protectedFiles.push('RULES.md');
  }

  const missingScaffoldFiles = [];
  for (const relPath of protectedFiles) {
    try {
      await fsp.access(path.join(projectPath, relPath));
    } catch {
      missingScaffoldFiles.push(relPath);
    }
  }
  if (missingScaffoldFiles.length > 0) {
    log.warn('Scaffold inventory is incomplete; executable validation remains authoritative', {
      projectId,
      missingScaffoldFiles,
    });
  }

  // Proxy-mode scaffolds (Next.js apps): the validator
  // trusts that the dev server on `proxyPort` is the preview source. No
  // static entry to check on disk.
  if (invariants.proxyMode) {
    return {
      ok: true,
      entry: null,
      baseDir: null,
      proxyMode: true,
      proxyPort: proxyPort ?? 0,
      ...(missingScaffoldFiles.length > 0 ? { missingScaffoldFiles } : {}),
    };
  }

  // Static-file scaffolds: confirm the expected entry exists.
  const entryPath = path.join(projectPath, invariants.expectedEntry);
  try {
    await fsp.access(entryPath);
  } catch {
    return {
      ok: false,
      reason: 'no-output',
      missing: [invariants.expectedEntry],
      hint: `Build succeeded but ${invariants.expectedEntry} was not produced. Check the build script output.`,
    };
  }

  // Parse the entry HTML and confirm script/link refs resolve to files
  // that actually exist on disk. This catches the class of bug where the
  // build output exists but references a chunk that wasn't emitted.
  const missingRefs = await _checkEntryRefs(
    projectPath,
    invariants.expectedEntry,
    invariants.expectedBaseDir,
  );
  const missingAssetRefs = await _checkLocalAssetRefs(projectPath);
  const missing = [...new Set([...missingRefs, ...missingAssetRefs])];
  if (missing.length > 0) {
    return {
      ok: false,
      reason: 'missing-entry',
      missing,
      hint: `${invariants.expectedEntry} or project scripts reference files that don't exist: ${missing.join(', ')}. Create the assets or remove the broken references.`,
    };
  }

  const syntaxErrors = await _checkJavaScriptSyntax(projectPath);
  if (syntaxErrors.length > 0) {
    return _javascriptSyntaxFailure(syntaxErrors);
  }

  log.debug('validate: scaffold project ok', { projectId, entry: invariants.expectedEntry });
  return {
    ok: true,
    entry: invariants.expectedEntry,
    baseDir: invariants.expectedBaseDir,
    proxyMode: false,
    ...(missingScaffoldFiles.length > 0 ? { missingScaffoldFiles } : {}),
  };
}

async function _validateLegacy({ projectId: _projectId, projectPath, projectType, proxyPort }) {
  // Static: look for index.html at the root.
  if (projectType === 'static') {
    try {
      await fsp.access(path.join(projectPath, 'index.html'));
      const missingRefs = await _checkEntryRefs(projectPath, 'index.html', '');
      const missingAssetRefs = await _checkLocalAssetRefs(projectPath);
      const missing = [...new Set([...missingRefs, ...missingAssetRefs])];
      if (missing.length > 0) {
        return {
          ok: false,
          reason: 'missing-entry',
          missing,
          hint: `index.html or project scripts reference files that don't exist: ${missing.join(', ')}. Create the assets or remove the broken references.`,
        };
      }
      const syntaxErrors = await _checkJavaScriptSyntax(projectPath);
      if (syntaxErrors.length > 0) {
        return _javascriptSyntaxFailure(syntaxErrors);
      }
      return { ok: true, entry: 'index.html', baseDir: '', proxyMode: false };
    } catch {
      return {
        ok: false,
        reason: 'no-output',
        missing: ['index.html'],
        hint: 'Static project is missing index.html at the project root.',
      };
    }
  }

  // Built-frontend / fullstack: look for dist/index.html first, then
  // build/index.html, then root index.html. This mirrors the search order
  // in projectService.findIndexHtml for legacy projects.
  if (projectType === 'built-frontend' || projectType === 'fullstack') {
    for (const candidate of ['dist/index.html', 'build/index.html', 'index.html']) {
      try {
        await fsp.access(path.join(projectPath, candidate));
        const baseDir = candidate.includes('/') ? candidate.split('/')[0] : '';
        const missingRefs = await _checkEntryRefs(projectPath, candidate, baseDir);
        const missingAssetRefs = await _checkLocalAssetRefs(projectPath);
        const missing = [...new Set([...missingRefs, ...missingAssetRefs])];
        if (missing.length > 0) {
          return {
            ok: false,
            reason: 'missing-entry',
            missing,
            hint: `${candidate} or project scripts reference files that don't exist.`,
          };
        }
        const syntaxErrors = await _checkJavaScriptSyntax(projectPath);
        if (syntaxErrors.length > 0) {
          return _javascriptSyntaxFailure(syntaxErrors);
        }
        return { ok: true, entry: candidate, baseDir, proxyMode: false };
      } catch {
        // Try the next candidate.
      }
    }
    return {
      ok: false,
      reason: 'no-output',
      missing: ['dist/index.html'],
      hint: 'Build succeeded but no index.html was found in any of dist/, build/, or the project root.',
    };
  }

  // Server projects: proxy mode, trust the dev server on proxyPort.
  if (projectType === 'nextjs' || projectType === 'node-backend') {
    return {
      ok: true,
      entry: null,
      baseDir: null,
      proxyMode: true,
      proxyPort: proxyPort ?? 0,
    };
  }

  return {
    ok: false,
    reason: 'unknown',
    hint: `Unrecognized projectType: ${projectType}`,
  };
}

/**
 * Read an HTML file and return a list of local refs (script src, link href)
 * whose target file does not exist on disk. Refs are resolved relative to
 * `baseDir` (the directory containing the HTML file, relative to project root).
 * External refs (http://, //, data:) are ignored.
 */
async function _checkEntryRefs(projectPath, entryRel, baseDir) {
  const entryFull = path.join(projectPath, entryRel);
  let html;
  try {
    html = await fsp.readFile(entryFull, 'utf-8');
  } catch {
    return []; // entry missing is handled by the caller; don't double-report here
  }

  const localRefs = new Set();
  for (const match of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    const href = match[1];
    if (!_isLocalRef(href)) continue;
    localRefs.add(_resolveRef(href, baseDir));
  }
  for (const match of html.matchAll(/<link[^>]+href="([^"]+)"/g)) {
    const href = match[1];
    if (!_isLocalRef(href)) continue;
    localRefs.add(_resolveRef(href, baseDir));
  }

  const missing = [];
  for (const ref of localRefs) {
    try {
      await fsp.access(path.join(projectPath, ref));
    } catch {
      missing.push(ref);
    }
  }
  return missing;
}

const LOCAL_ASSET_EXT_RE = /\.(?:avif|gif|ico|jpe?g|mp3|mp4|ogg|otf|png|svg|ttf|wav|webm|webp|woff2?)(?:[?#][^"'`)\s]*)?$/i;
const LOCAL_IMAGE_EXT_RE = /\.(?:avif|gif|ico|jpe?g|png|svg|webp)(?:[?#][^"'`)\s]*)?$/i;
const SCANNED_REF_FILE_RE = /\.(?:css|html|js|jsx|mjs|ts|tsx)$/i;
const JAVASCRIPT_SYNTAX_FILE_RE = /\.(?:js|mjs)$/i;
// `.codebase` contains runtime metadata and archived failed repair candidates.
// Those snapshots are intentionally allowed to be invalid and are never
// shipped as project source, so traversing them can reject a healthy live tree.
const SKIP_SCAN_DIRS = new Set(['.codebase', '.git', '.next', 'dist', 'build', 'node_modules', 'vendor']);
const SKIP_SYNTAX_DIRS = new Set(['.codebase', '.git', '.next', 'node_modules', 'vendor']);
const MAX_SYNTAX_FILE_BYTES = 2_000_000;

async function _checkLocalAssetRefs(projectPath) {
  const missing = new Set();
  const files = await _walkRefFiles(projectPath);

  for (const relFile of files) {
    const fullFile = path.resolve(projectPath, relFile);
    let text = '';
    try {
      text = await fsp.readFile(fullFile, 'utf-8');
    } catch {
      continue;
    }

    for (const ref of _extractLocalAssetRefs(text)) {
      const candidates = _assetRefCandidates(ref, relFile);
      let exists = false;
      for (const candidate of candidates) {
        try {
          await fsp.access(path.join(projectPath, candidate));
          exists = true;
          break;
        } catch {
          // Try the next plausible resolution.
        }
      }
      if (!exists && candidates[0]) {
        // Missing images are preview-recoverable: the preview route serves a
        // default placeholder image so the page can still render and the user
        // can regenerate the asset. Scripts/styles/fonts/audio/video remain
        // hard failures because placeholders cannot preserve behavior.
        if (_isImageAssetRef(ref)) continue;
        missing.add(candidates[0]);
      }
    }
  }

  return [...missing].sort();
}

async function _walkRefFiles(projectPath, dir = '') {
  return _walkFiles(projectPath, dir, {
    fileRe: SCANNED_REF_FILE_RE,
    skipDirs: SKIP_SCAN_DIRS,
  });
}

async function _walkFiles(projectPath, dir = '', { fileRe, skipDirs }) {
  const root = path.join(projectPath, dir);
  let entries = [];
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }

  const files = [];
  for (const entry of entries) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      files.push(...await _walkFiles(projectPath, rel, { fileRe, skipDirs }));
    } else if (entry.isFile() && fileRe.test(entry.name)) {
      files.push(rel);
    }
  }
  return files;
}

async function _checkJavaScriptSyntax(projectPath) {
  const files = await _walkFiles(projectPath, '', {
    fileRe: JAVASCRIPT_SYNTAX_FILE_RE,
    skipDirs: SKIP_SYNTAX_DIRS,
  });
  const errors = [];

  for (const relFile of files) {
    const fullFile = path.resolve(projectPath, relFile);
    try {
      const stat = await fsp.stat(fullFile);
      if (stat.size > MAX_SYNTAX_FILE_BYTES) continue;
      await execFileAsync(process.execPath, ['--check', fullFile], {
        cwd: projectPath,
        timeout: 5_000,
        maxBuffer: 1_000_000,
      });
    } catch (err) {
      errors.push(_formatSyntaxError(relFile, err));
      if (errors.length >= 8) break;
    }
  }

  return errors;
}

function _formatSyntaxError(relFile, err) {
  const output = [err?.stderr, err?.stdout, err?.message]
    .filter(Boolean)
    .join('\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/^Node\.js v/i.test(line))
    .slice(0, 6)
    .join(' | ');
  return `${relFile}: ${output || 'JavaScript syntax check failed'}`.slice(0, 700);
}

function _javascriptSyntaxFailure(syntaxErrors) {
  return {
    ok: false,
    reason: 'build-error',
    buildLog: syntaxErrors.join('\n'),
    hint: `JavaScript syntax check failed: ${syntaxErrors[0]}. Fix the invalid source before preview can be marked ready.`,
  };
}

function _extractLocalAssetRefs(text) {
  const refs = new Set();
  const patterns = [
    /["'`]([^"'`\s;{}|<>]+?\.(?:avif|gif|ico|jpe?g|mp3|mp4|ogg|otf|png|svg|ttf|wav|webm|webp|woff2?)(?:[?#][^"'`\s;{}|<>]*)?)["'`]/gi,
    /url\(["']?([^"')\s;{}|<>]+?\.(?:avif|gif|ico|jpe?g|mp3|mp4|ogg|otf|png|svg|ttf|wav|webm|webp|woff2?)(?:[?#][^"')\s;{}|<>]*)?)["']?\)/gi,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const ref = match[1]?.trim();
      if (ref && _isLocalRef(ref) && _isPlausibleLocalAssetRef(ref) && LOCAL_ASSET_EXT_RE.test(ref)) {
        refs.add(ref);
      }
    }
  }
  return [...refs];
}

function _isPlausibleLocalAssetRef(ref) {
  if (!ref || ref.length > 300) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) return false;
  return /^[A-Za-z0-9_@./~%+?#=&-]+$/.test(ref);
}

function _isImageAssetRef(ref) {
  return LOCAL_IMAGE_EXT_RE.test(ref);
}

function _assetRefCandidates(ref, relFile) {
  const clean = ref
    .replace(/[?#].*$/, '')
    .replace(/\\/g, '/');
  if (!clean || clean.startsWith('#') || clean.startsWith('data:')) return [];

  if (clean.startsWith('/')) {
    return [path.posix.normalize(clean.replace(/^\/+/, ''))];
  }

  if (clean.startsWith('./') || clean.startsWith('../')) {
    return [path.posix.normalize(path.posix.join(path.posix.dirname(relFile), clean))];
  }

  const rootRelative = path.posix.normalize(clean);
  const fileRelative = path.posix.normalize(path.posix.join(path.posix.dirname(relFile), clean));
  return rootRelative === fileRelative ? [rootRelative] : [rootRelative, fileRelative];
}

function _isLocalRef(href) {
  return !href.startsWith('http://')
    && !href.startsWith('https://')
    && !href.startsWith('//')
    && !href.startsWith('data:')
    && !href.startsWith('#');
}

function _resolveRef(href, baseDir) {
  // Strip leading ./ and /
  let cleanRef = href.replace(/^\.\//, '').replace(/^\//, '');
  // For refs that don't start with baseDir, prepend it (relative to project root)
  if (baseDir && !cleanRef.startsWith(baseDir + '/')) {
    cleanRef = `${baseDir}/${cleanRef}`;
  }
  return cleanRef;
}

/**
 * Validate a built project by reading raw HTML from disk and checking
 * all local resource refs are servable via the preview endpoint.
 *
 * @param {string} projectId
 * @param {string} projectDir - absolute path to the project on disk
 * @param {Array<{name: string, path: string, size: number}>} files
 * @param {string} projectType
 * @returns {Promise<{errors: Array<{type: string, message: string, file: string}>}>}
 */
export async function serverSideValidate(projectId, projectDir, files, projectType = 'static') {
  const errors = [];
  const PORT = env.PORT;
  const baseUrl = `http://localhost:${PORT}/preview/${projectId}`;

  // Node-backend and Next.js projects don't serve static HTML — skip
  if (projectType === 'node-backend' || projectType === 'nextjs') {
    log.info('Skipping HTML validation for server project', { projectId, projectType });
    return { errors };
  }

  // Determine which index.html to validate and the base directory for refs
  let indexPath;
  let refBaseDir;
  const isBundled = projectType === 'built-frontend' || projectType === 'fullstack';

  if (isBundled) {
    // For bundler projects, ONLY validate dist/index.html — never the source index.html
    const distIndexPath = path.join(projectDir, 'dist', 'index.html');
    try {
      await fsp.access(distIndexPath);
      indexPath = 'dist/index.html';
      refBaseDir = 'dist'; // refs in dist/index.html are relative to dist/
    } catch {
      // dist/index.html doesn't exist — build step probably failed
      // Don't fall back to root index.html (that's the source with dev refs)
      log.info('No dist/index.html for bundled project — skipping server-side validation', { projectId });
      return { errors };
    }
  } else {
    // Static project — check root index.html
    const rootIndexPath = path.join(projectDir, 'index.html');
    try {
      await fsp.access(rootIndexPath);
      indexPath = 'index.html';
      refBaseDir = ''; // refs are relative to project root
    } catch {
      if (projectType === 'fullstack') {
        log.info('No index.html for fullstack project (backend-only?)', { projectId });
        return { errors };
      }
      errors.push({ type: 'missing', message: 'No index.html found', file: 'index.html' });
      return { errors };
    }
  }

  // Read raw HTML from disk
  let html;
  try {
    html = await fsp.readFile(path.join(projectDir, indexPath), 'utf-8');
  } catch (e) {
    errors.push({ type: 'read-error', message: `Could not read ${indexPath}: ${e.message}`, file: indexPath });
    return { errors };
  }

  // The preview route can return an HTML fallback with status 200 for a
  // missing asset. Check source references on disk as well so the repair
  // ladder sees the same failures as the final filesystem gate.
  const missingLocalAssets = await _checkLocalAssetRefs(projectDir);
  for (const ref of missingLocalAssets) {
    errors.push({
      type: 'missing-local-asset',
      message: `Project source references "${ref}" but that file wasn't created`,
      file: ref,
    });
  }

  for (const ref of findExternalFontServiceRefs(html)) {
    errors.push({
      type: 'external-font-ref',
      message: `${indexPath} references an external font service (${ref}). Use local font files or CSS/system fallbacks instead.`,
      file: indexPath,
    });
  }

  // Verify index.html is servable via preview
  // Managed static previews expose buildOutput as the HTTP root. The file is
  // dist/index.html on disk, but /preview/:id/index.html over HTTP.
  const previewIndexPath = isBundled ? path.basename(indexPath) : indexPath;
  const previewIndexUrl = `${baseUrl}/${previewIndexPath}`;
  try {
    const resp = await fetch(previewIndexUrl, { signal: AbortSignal.timeout(5000) });
    if (!resp.ok) {
      errors.push({ type: 'http', message: `${indexPath} returned ${resp.status} from preview server`, file: indexPath });
      return { errors };
    }
  } catch (e) {
    errors.push({ type: 'fetch-error', message: `Preview server unreachable: ${e.message}`, file: indexPath });
    return { errors };
  }

  // Extract local resource refs from the raw HTML
  const localRefs = [
    ...[...html.matchAll(/href="([^"]+\.css)"/g)].map(m => ({ ref: m[1], type: 'css' })),
    ...[...html.matchAll(/src="([^"]+\.js)"/g)].map(m => ({ ref: m[1], type: 'js' })),
    ...[...html.matchAll(/src="([^"]+\.(?:png|jpg|jpeg|gif|svg|webp|ico))"/gi)].map(m => ({ ref: m[1], type: 'image' })),
  ].filter(r =>
    !r.ref.startsWith('http') &&
    !r.ref.startsWith('//') &&
    !r.ref.startsWith('data:')
  );

  // Deduplicate and resolve refs relative to the correct base directory
  const seen = new Set();
  const uniqueRefs = localRefs.filter(r => {
    // Strip leading ./ or /
    let clean = r.ref.replace(/^\.\//, '').replace(/^\//, '');
    // For bundled projects, refs are relative to dist/ — prepend dist/ for preview
    if (refBaseDir && !clean.startsWith(refBaseDir + '/')) {
      clean = `${refBaseDir}/${clean}`;
    }
    if (seen.has(clean)) return false;
    seen.add(clean);
    r.cleanRef = clean;
    return true;
  });

  // Fetch each local ref via the preview server
  for (const { cleanRef, type } of uniqueRefs) {
    try {
      const previewRef = isBundled && cleanRef.startsWith(`${refBaseDir}/`)
        ? cleanRef.slice(refBaseDir.length + 1)
        : cleanRef;
      const url = `${baseUrl}/${previewRef}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (!r.ok) {
        errors.push({
          type: 'broken-ref',
          message: `index.html references "${cleanRef}" but that file wasn't created`,
          file: cleanRef,
        });
      } else if (type === 'css') {
        // Validate CSS refs too
        try {
          const cssPath = path.join(projectDir, cleanRef);
          const cssText = await fsp.readFile(cssPath, 'utf-8');
          const cssDir = path.posix.dirname(previewRef);
          const cssBaseUrl = cssDir === '.' ? baseUrl : `${baseUrl}/${cssDir}`;
          const cssErrors = await validateCssRefs(cssText, cleanRef, cssBaseUrl);
          errors.push(...cssErrors);
        } catch {
          // CSS readable via preview but not on disk — skip
        }
      }
    } catch (e) {
      errors.push({
        type: 'fetch-error',
        message: `"${cleanRef}": ${e.message}`,
        file: cleanRef,
      });
    }
  }

  if (errors.length > 0) {
    log.warn('Server-side validation found issues', { projectId, errorCount: errors.length, errors });
  } else {
    log.info('Server-side validation passed', { projectId, refsChecked: uniqueRefs.length });
  }

  return { errors };
}

/**
 * Check CSS content for broken @import or url() references to local files.
 */
async function validateCssRefs(cssText, cssFileName, baseUrl) {
  const errors = [];

  for (const ref of findExternalFontServiceRefs(cssText)) {
    errors.push({
      type: 'external-font-ref',
      message: `${cssFileName} references an external font service (${ref}). Use local font files or CSS/system fallbacks instead.`,
      file: cssFileName,
    });
  }

  const importRefs = [
    ...[...cssText.matchAll(/@import\s+url\(["']?([^"')]+)["']?\)/g)].map(m => m[1]),
    ...[...cssText.matchAll(/@import\s+["']([^"']+)["']/g)].map(m => m[1]),
  ];

  const urlRefs = [...cssText.matchAll(/url\(["']?([^"')]+)["']?\)/g)]
    .map(m => m[1])
    .filter(u => (
      !u.startsWith('data:')
      && !u.startsWith('http')
      && !u.startsWith('//')
      && !/^(?:#|%23)/i.test(u)
    ));

  const allCssRefs = [...new Set([...importRefs, ...urlRefs])];

  for (const ref of allCssRefs) {
    const clean = ref.replace(/^\.\//, '');
    try {
      const url = `${baseUrl}/${clean}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (!r.ok) {
        errors.push({
          type: 'broken-css-ref',
          message: `${cssFileName} references "${clean}" which returned ${r.status}`,
          file: clean,
        });
      }
    } catch {
      // Don't flag font files from external CDNs — skip
    }
  }

  return errors;
}
