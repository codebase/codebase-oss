/**
 * Repair checks: the controlled `npm run build` / `tsc --noEmit` passes the
 * QA loop runs after a repair, the live Next.js route-type refresh, and the
 * retried server-side preview validation.
 */
import path from 'path';
import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import { promisify } from 'util';
import { createLogger } from '../../lib/logger.js';
import { projectTypeForScaffold } from '../../services/projectService.js';
import { startServer, stopServer } from '../../services/processManager.js';
import { loadScaffoldManifest } from '../scaffoldManifest.js';
import { buildRunFor } from '../buildRun.js';

const log = createLogger('BuildRepairLoop');
const execFileAsync = promisify(execFile);

/**
 * Keep framework rebuilds off the backend event loop. A synchronous npm build
 * can block liveness responses long enough for the edge proxy to evict the
 * only backend and return 503s to otherwise healthy build/status requests.
 */
export async function runRepairBuild(projectDir, { timeoutMs = 120_000 } = {}) {
  return execFileAsync('npm', ['run', 'build'], {
    cwd: projectDir,
    encoding: 'utf-8',
    timeout: timeoutMs,
    maxBuffer: 10 * 1024 * 1024,
    env: process.env,
  });
}

export async function runRepairTypecheck(projectDir, {
  timeoutMs = 120_000,
  workingDir = projectDir,
} = {}) {
  const root = await fs.realpath(projectDir);
  const cwd = await fs.realpath(workingDir);
  if (cwd !== root && !cwd.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Typecheck working directory escapes project root: ${workingDir}`);
  }
  const candidates = [
    path.join(cwd, 'node_modules', '.bin', 'tsc'),
    path.join(root, 'node_modules', '.bin', 'tsc'),
    path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
  ];
  let executable = candidates[0];
  for (const candidate of candidates) {
    const exists = await fs.access(candidate).then(() => true).catch(() => false);
    if (!exists) continue;
    executable = candidate;
    break;
  }
  return execFileAsync(
    executable,
    ['--noEmit'],
    {
      cwd,
      encoding: 'utf-8',
      timeout: timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
      env: process.env,
    },
  );
}

export function effectiveProjectType(session = {}) {
  return projectTypeForScaffold(session.scaffoldId) || session.projectType;
}

export function shouldRunPostRepairBuild(session = {}) {
  const projectType = effectiveProjectType(session);
  return projectType === 'built-frontend'
    || projectType === 'fullstack'
    || projectType === 'nextjs';
}

/**
 * The post-repair rebuild is the only place inside the QA loop that clears
 * the run's lastBuildError (on a successful `npm run build`). Restricting it to
 * the type whitelist above created the stale-error trap: a project off the
 * whitelist that entered QA with a pending build error could never validate,
 * because nothing in the loop was allowed to re-verify the error. Attempt the
 * rebuild whenever an error is pending — the package.json build-script check
 * at the call site still skips projects that have nothing to rebuild.
 */
export function shouldAttemptPostRepairBuild(session = {}, run = buildRunFor(session)) {
  return shouldRunPostRepairBuild(session) || Boolean(run?.verdict.lastBuildError);
}

/**
 * A pending `npm run build` failure is only evidence against the current tree
 * if the project can actually run a build to confirm or clear it. For a
 * project with no build script (static, vanilla, game scaffolds), a stale
 * lastBuildError — left over from a discarded candidate or a rollback rebuild
 * of a different tree — is unfalsifiable: the QA loop would fail validation on
 * it every iteration with no path to clearing it, burn every repair pass, and
 * roll back a working app. Clear it instead of gating on it.
 */
export async function reconcileStaleBuildErrorGate({ session, run = buildRunFor(session), projectDir }) {
  const verdict = run?.verdict;
  if (!verdict?.lastBuildError) return { gate: false, cleared: false };
  let hasBuildScript = false;
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf-8'));
    hasBuildScript = Boolean(pkg?.scripts?.build);
  } catch {
    hasBuildScript = false;
  }
  if (hasBuildScript) return { gate: true, cleared: false };
  log.info('Clearing unfalsifiable stale build error for project without a build script', {
    sessionId: session.sessionId,
    projectType: effectiveProjectType(session),
    staleError: String(verdict.lastBuildError).slice(0, 200),
  });
  verdict.lastBuildError = null;
  return { gate: false, cleared: true };
}

export function shouldTypecheckLiveNextRepair(session = {}) {
  return effectiveProjectType(session) === 'nextjs' && Boolean(session.devServerPort);
}

const NEXT_APP_ROUTE_FILE_RE = /(?:^|\/)app\/(?:.*\/)?(?:page|layout|route|default|loading|error|not-found|template)\.(?:js|jsx|ts|tsx)$/;

export function nextAppRoutePaths(files = []) {
  return [...new Set(files
    .map((file) => (typeof file === 'string' ? file : file?.path))
    .filter((filePath) => typeof filePath === 'string' && NEXT_APP_ROUTE_FILE_RE.test(filePath)))]
    .sort();
}

export function nextAppRouteChange({
  beforeRoutes = [],
  afterFiles = [],
} = {}) {
  const before = [...new Set(beforeRoutes)].sort();
  const after = nextAppRoutePaths(afterFiles);
  const changed = before.length !== after.length
    || before.some((route, index) => route !== after[index]);
  return { changed, before, after };
}

export async function invalidateNextGeneratedRouteTypes(projectDir) {
  const generatedTypeDirs = [
    path.join(projectDir, '.next', 'types'),
    path.join(projectDir, '.next', 'dev', 'types'),
  ];
  let invalidated = false;
  for (const typeDir of generatedTypeDirs) {
    const existed = await fs.stat(typeDir).then((stat) => stat.isDirectory()).catch(() => false);
    if (!existed) continue;
    await fs.rm(typeDir, { recursive: true, force: true });
    invalidated = true;
  }
  return invalidated;
}

export async function resolveContainedPreviewCwd(projectDir, previewCwd = '.') {
  const root = await fs.realpath(projectDir);
  const candidate = path.resolve(root, previewCwd || '.');
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Preview working directory escapes project root: ${previewCwd}`);
  }
  const resolved = await fs.realpath(candidate);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Preview working directory resolves outside project root: ${previewCwd}`);
  }
  return resolved;
}

export async function runControlledLiveNextTypecheck({
  projectDir,
  session,
  beforeRoutes = [],
  afterFiles = [],
  stop = stopServer,
  start = startServer,
  invalidate = invalidateNextGeneratedRouteTypes,
  typecheck = runRepairTypecheck,
  loadManifest = loadScaffoldManifest,
} = {}) {
  const change = nextAppRouteChange({ beforeRoutes, afterFiles });
  const manifest = session?.scaffoldId ? await loadManifest(session.scaffoldId) : null;
  const runtimeDir = await resolveContainedPreviewCwd(projectDir, manifest?.previewCwd || '.');
  if (!change.changed) {
    await typecheck(projectDir, { workingDir: runtimeDir });
    return { ...change, invalidated: false, restarted: false, runtimeDir };
  }

  const projectId = session?.projectId;
  const requestedPort = session?.devServerPort;
  await stop(projectId);

  let invalidated = false;
  let verificationError = null;
  try {
    invalidated = await invalidate(runtimeDir);
  } catch (error) {
    verificationError = error;
  }

  let restartError = null;
  try {
    const restartedPort = await start(projectId, projectDir, requestedPort, { manifest });
    session.devServerPort = restartedPort || requestedPort;
  } catch (error) {
    restartError = error;
  }

  if (verificationError) {
    if (restartError) {
      const combined = new Error(
        `${verificationError.message}\nPreview restart also failed: ${restartError.message}`,
        { cause: verificationError },
      );
      combined.previewRestartError = restartError;
      throw combined;
    }
    throw verificationError;
  }
  if (restartError) throw restartError;
  await typecheck(projectDir, { workingDir: runtimeDir });
  return { ...change, invalidated, restarted: true, runtimeDir };
}

/**
 * Run server-side preview validation, retrying once when the check itself
 * throws. A thrown check is a platform failure; the caller must not count
 * it against the model's repair budget.
 *
 * @returns {Promise<{ ssv: { errors: Array<{message: string}> } | null, platformError: string | null }>}
 */
export async function serverSideValidateWithRetry(run, { retryDelayMs = 1_000 } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const ssv = await run();
      return { ssv: ssv || { errors: [] }, platformError: null };
    } catch (err) {
      lastError = err;
      if (attempt === 0 && retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
  }
  return { ssv: null, platformError: String(lastError?.message || lastError || 'unknown error') };
}
