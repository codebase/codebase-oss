/**
 * Process Manager — Spawns and tracks backend server processes for projects.
 *
 * Used by node-backend and fullstack project types.
 * Each project gets a dedicated port in the 9000-9999 range.
 */

import { createLogger } from '../lib/logger.js';
import { captureError } from '../lib/sentry.js';
import { env, flag } from '../lib/env.js';
import { createPreviewSlotPool, resolveMaxConcurrentPreviews } from '../lib/previewSlots.js';
import { shouldInstallDependencies } from './dependencyFingerprint.js';
import { startPreviewServer, stopPreviewContainer, stopPreviewProcess } from './previewSandbox.js';
import { loadProjectManifest, loadScaffoldManifest, isKnownScaffoldId } from '../agent/scaffoldManifest.js';
import net from 'node:net';
import { access } from 'node:fs/promises';
import path from 'node:path';

const log = createLogger('ProcessManager');

/** projectId → { process, port, startedAt } */
const runningServers = new Map();

/** Port range for project backend servers */
const PORT_MIN = 9000;
const PORT_MAX = 9999;
let nextPort = PORT_MIN;

/** Ports currently in use */
const usedPorts = new Set();

/**
 * Concurrent container-preview cap. Each preview container reserves
 * SANDBOX_PREVIEW_MEMORY_LIMIT (2g) of RAM; see lib/previewSlots.js for the
 * host arithmetic behind the default of 8. Static previews (files served from
 * disk, no container) do not take a slot. When the pool is full the
 * least-recently-used idle preview is stopped to make room; a request only
 * waits (up to 60 s) when every slot is booting or in active use.
 */
const previewSlots = createPreviewSlotPool({
  max: resolveMaxConcurrentPreviews(env),
  acquireTimeoutMs: 60_000,
  evict: async (projectId) => {
    log.info('Preview capacity full — evicting least-recently-used idle preview', { projectId });
    await stopServer(projectId);
  },
});

/** Idle timeout for preview servers (auto-stop after inactivity). */
const PREVIEW_IDLE_TIMEOUT_MS = env.PREVIEW_IDLE_TIMEOUT_MS;
const PREVIEW_RESTART_WINDOW_MS = 5 * 60_000;
const PREVIEW_RESTART_MAX_ATTEMPTS = 3;
const previewRestartAttempts = new Map();
const previewRestartInFlight = new Map();
const serverStartInFlight = new Map();

// Trusted = exists on disk with a manifest. One registry
// (scaffoldManifest.knownScaffoldIds) instead of a private Set that drifts.

/**
 * Return the port a project's preview server is running on, or null if
 * none is running. Lets the baseline-preview path reuse an existing dev
 * server across follow-up builds instead of restarting it.
 * @param {string} projectId
 * @returns {number|null}
 */
export function getRunningPort(projectId) {
  const entry = runningServers.get(projectId);
  return entry ? entry.port : null;
}

/**
 * Return the path prefix a running framework server was configured to serve.
 * Older projects that predate the preview-base contract intentionally return
 * an empty string and keep using the legacy proxy behavior.
 */
export function getServerBasePath(projectId) {
  return runningServers.get(projectId)?.basePath || '';
}

async function supportsPreviewBasePath(projectDir, previewCwd = '.') {
  const root = path.resolve(projectDir, previewCwd || '.');
  for (const name of ['next.config.ts', 'next.config.mjs', 'next.config.js', 'next.config.cjs']) {
    try {
      const source = await (await import('node:fs/promises')).readFile(path.join(root, name), 'utf8');
      if (source.includes('CODEBASE_PREVIEW_BASE_PATH')) return true;
    } catch {
      // Try the next supported Next config filename.
    }
  }
  return false;
}

/**
 * Allocate the next available port.
 * @returns {number}
 */
export function allocatePort() {
  const startPort = nextPort;
  while (usedPorts.has(nextPort)) {
    nextPort++;
    if (nextPort > PORT_MAX) nextPort = PORT_MIN;
    if (nextPort === startPort) throw new Error('No available ports');
  }
  const port = nextPort;
  usedPorts.add(port);
  nextPort++;
  if (nextPort > PORT_MAX) nextPort = PORT_MIN;
  return port;
}

async function canListenOnPort(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    // Preview containers bind only to loopback. A wildcard listener still
    // conflicts with this check, while a service on another interface does not.
    server.listen(port, '127.0.0.1');
  });
}

/**
 * Allocate a port that is free according to both our in-memory registry and
 * the OS. This avoids binding preview iframes to unrelated local services
 * that happened to occupy 9000-9999 before this backend process started.
 * @returns {Promise<number>}
 */
export async function allocateAvailablePort() {
  const startPort = nextPort;
  do {
    const port = nextPort;
    nextPort++;
    if (nextPort > PORT_MAX) nextPort = PORT_MIN;

    if (usedPorts.has(port)) continue;
    if (!(await canListenOnPort(port))) continue;

    usedPorts.add(port);
    return port;
  } while (nextPort !== startPort);

  throw new Error('No available ports');
}

/**
 * Detect if a project is a Next.js project.
 * @param {string} projectDir
 * @param {string} [previewCwd]
 * @returns {Promise<boolean>}
 */
export async function isNextJsProject(projectDir, previewCwd = '.') {
  const fs = await import('fs/promises');
  const path = await import('path');
  const root = path.resolve(projectDir);
  const previewRoot = path.resolve(root, previewCwd || '.');
  const candidates = [root];
  if (
    previewRoot !== root
    && previewRoot.startsWith(`${root}${path.sep}`)
  ) {
    candidates.push(previewRoot);
  }
  for (const candidate of candidates) {
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(candidate, 'package.json'), 'utf-8'));
      if (pkg.dependencies?.next || pkg.devDependencies?.next) return true;
    } catch {
      // A workspace package may be the only package that declares Next.
    }
  }
  return false;
}

function normalizePreviewOptions(optionsOrEntryFile) {
  if (!optionsOrEntryFile || typeof optionsOrEntryFile === 'string') {
    return {
      entryFile: optionsOrEntryFile || null,
      previewCommand: null,
      previewCwd: '.',
      previewReadyPath: '/',
      previewPortEnv: 'PORT',
    };
  }

  const manifest = optionsOrEntryFile.manifest || {};
  return {
    entryFile: optionsOrEntryFile.entryFile || null,
    previewCommand: optionsOrEntryFile.previewCommand ?? manifest.previewCommand ?? null,
    previewCwd: optionsOrEntryFile.previewCwd ?? manifest.previewCwd ?? '.',
    previewReadyPath: optionsOrEntryFile.previewReadyPath ?? manifest.previewReadyPath ?? '/',
    previewPortEnv: optionsOrEntryFile.previewPortEnv ?? manifest.previewPortEnv ?? 'PORT',
    staticServe: optionsOrEntryFile.staticServe ?? false,
    staticServeRoot: optionsOrEntryFile.staticServeRoot ?? manifest.buildOutput ?? '.',
  };
}

async function resolveTrustedPreviewManifest({ projectDir, scaffoldId }) {
  let trustedScaffoldId = scaffoldId || null;

  if (!trustedScaffoldId && projectDir) {
    const projectManifest = await loadProjectManifest(projectDir);
    trustedScaffoldId = projectManifest?.scaffoldId || null;
  }

  const isTrusted = isKnownScaffoldId(trustedScaffoldId);
  if (!isTrusted) {
    return {
      manifest: null,
      scaffoldId: trustedScaffoldId,
    };
  }

  const manifest = trustedScaffoldId
    ? await loadScaffoldManifest(trustedScaffoldId)
    : null;

  return {
    manifest,
    scaffoldId: trustedScaffoldId,
  };
}

function consumePreviewRestartBudget(projectId, now, maxAttempts) {
  const current = previewRestartAttempts.get(projectId);
  if (!current || now - current.windowStartedAt > PREVIEW_RESTART_WINDOW_MS) {
    previewRestartAttempts.set(projectId, { windowStartedAt: now, count: 1 });
    return true;
  }
  if (current.count >= maxAttempts) return false;
  current.count += 1;
  return true;
}

export function resetPreviewRestartState(projectId) {
  if (projectId) {
    previewRestartAttempts.delete(projectId);
    previewRestartInFlight.delete(projectId);
    return;
  }
  previewRestartAttempts.clear();
  previewRestartInFlight.clear();
}

/**
 * Ensure a manifest-backed preview process is running for a project.
 *
 * Preview ports are runtime leases: Convex/project metadata can still say a
 * proxy preview is ready after the process idles out, the host restarts, or
 * the dev-server container exits. This helper restarts from the canonical
 * scaffold manifest, never from a project-writable command string.
 *
 * @param {object} opts
 * @param {string} opts.projectId
 * @param {string} opts.projectDir
 * @param {string} [opts.scaffoldId]
 * @param {Function} [opts.getRunningPortFn]
 * @param {Function} [opts.allocatePortFn]
 * @param {Function} [opts.startServerFn]
 * @param {Function} [opts.now]
 * @param {number} [opts.maxAttempts]
 * @returns {Promise<{ok: boolean, port?: number, restarted: boolean, needed: boolean, reason?: string, error?: string, previewMode?: string, scaffoldId?: string}>}
 */
export async function ensurePreviewRunning(opts) {
  const {
    projectId,
    projectDir,
    scaffoldId,
    getRunningPortFn = getRunningPort,
    getStartingServerFn = (id) => serverStartInFlight.get(id),
    allocatePortFn = allocateAvailablePort,
    startServerFn = startServer,
    now = Date.now,
    maxAttempts = PREVIEW_RESTART_MAX_ATTEMPTS,
    needsInstallFn = shouldInstallDependencies,
    installDependenciesFn = installPreviewDependencies,
    onProgress = (message) => notifyProjectProgress(projectId, message),
  } = opts || {};

  if (!projectId || !projectDir) {
    return { ok: false, restarted: false, needed: false, reason: 'missing-project' };
  }

  const runningPort = getRunningPortFn(projectId);
  if (runningPort) {
    return { ok: true, restarted: false, needed: true, port: runningPort };
  }

  // Baseline preview startup and an iframe's cold-start recovery can arrive at
  // the same time. Reuse the baseline start instead of launching a second
  // Next/Vite process against the same project cache directory.
  const pendingStart = getStartingServerFn(projectId);
  if (pendingStart) {
    try {
      const port = await pendingStart;
      return { ok: true, restarted: false, needed: true, port };
    } catch (error) {
      return {
        ok: false,
        restarted: false,
        needed: true,
        reason: 'start-failed',
        error: error.message,
      };
    }
  }

  const resolved = await resolveTrustedPreviewManifest({ projectDir, scaffoldId });
  const manifest = resolved.manifest;
  const isStaticPreview = manifest?.previewMode === 'static';
  const staticEntry = manifest?.expectedEntry
    || path.join(manifest?.buildOutput || '.', 'index.html');
  const staticOutputReady = isStaticPreview
    && await access(path.join(projectDir, staticEntry)).then(() => true).catch(() => false);
  // Static scaffolds can also declare a dev command for live build updates.
  // Once production output exists, serve that artifact instead of restarting
  // Vite in dev mode with a different URL contract.
  const isStaticServe = isStaticPreview && (staticOutputReady || !manifest?.previewCommand);
  if (!manifest?.previewCommand && !isStaticServe) {
    return {
      ok: false,
      restarted: false,
      needed: false,
      reason: 'no-preview-command',
      scaffoldId: resolved.scaffoldId || undefined,
    };
  }

  const inFlight = previewRestartInFlight.get(projectId);
  if (inFlight) return inFlight;

  if (!consumePreviewRestartBudget(projectId, now(), maxAttempts)) {
    log.warn('Preview restart suppressed: attempt cap reached', {
      projectId,
      scaffoldId: resolved.scaffoldId,
      maxAttempts,
    });
    return {
      ok: false,
      restarted: false,
      needed: true,
      reason: 'restart-cap',
      previewMode: manifest.previewMode,
      scaffoldId: resolved.scaffoldId || undefined,
    };
  }

  const port = await allocatePortFn();
  const restart = (async () => {
    try {
      // The nightly retention timer drops node_modules from projects idle for
      // 2+ days, and previews never install on their own. Reinstall (from the
      // same dependency fingerprint the build uses) before starting a dev
      // server, so a returning user's preview comes back instead of crashing.
      // Static output is served from disk and needs no dependencies.
      if (!isStaticServe && await needsInstallFn(projectDir)) {
        onProgress?.('Reinstalling dependencies…');
        log.info('Preview dependencies missing or stale — reinstalling', { projectId, scaffoldId: resolved.scaffoldId });
        const install = await installDependenciesFn(projectDir, {
          sessionId: projectId,
          scaffoldId: resolved.scaffoldId,
          onProgress: (message) => onProgress?.(message),
        });
        if (!install?.success) {
          usedPorts.delete(port);
          return {
            ok: false,
            restarted: false,
            needed: true,
            reason: 'install-failed',
            error: install?.error || 'dependency install failed',
            previewMode: manifest.previewMode,
            scaffoldId: resolved.scaffoldId || undefined,
          };
        }
      }
      const startOpts = isStaticServe
        ? { staticServe: true, staticServeRoot: manifest.buildOutput || '.' }
        : { manifest };
      const startedPort = await startServerFn(projectId, projectDir, port, startOpts);
      log.info('Preview server restarted from manifest', {
        projectId,
        scaffoldId: resolved.scaffoldId,
        port: startedPort || port,
        command: manifest.previewCommand,
      });
      return {
        ok: true,
        restarted: true,
        needed: true,
        port: startedPort || port,
        previewMode: manifest.previewMode,
        scaffoldId: resolved.scaffoldId || undefined,
      };
    } catch (err) {
      log.warn('Preview server restart failed', {
        projectId,
        scaffoldId: resolved.scaffoldId,
        port,
        error: err.message,
      });
      return {
        ok: false,
        restarted: false,
        needed: true,
        reason: 'start-failed',
        error: err.message,
        previewMode: manifest.previewMode,
        scaffoldId: resolved.scaffoldId || undefined,
      };
    }
  })();

  previewRestartInFlight.set(projectId, restart);
  try {
    return await restart;
  } finally {
    if (previewRestartInFlight.get(projectId) === restart) {
      previewRestartInFlight.delete(projectId);
    }
  }
}

/** Lazy so processManager doesn't load the build sandbox until it's needed. */
async function installPreviewDependencies(projectDir, opts) {
  const { prepareProjectDependencies } = await import('./buildSandbox.js');
  return prepareProjectDependencies(projectDir, opts);
}

/**
 * Tell every open workspace on this project what the preview is doing, as a
 * `progress` event (rendered as the current step). Lazy import: the session
 * manager imports this module.
 */
async function notifyProjectProgress(projectId, message) {
  try {
    const [{ sessions }, { broadcast }] = await Promise.all([
      import('../agent/sessionManager.js'),
      import('../ws/protocol.js'),
    ]);
    for (const entry of sessions.values()) {
      if (entry?.projectId !== projectId || !entry.wsClients?.size) continue;
      broadcast(entry.wsClients, 'progress', { message, data: 'Preview dependencies' });
    }
  } catch (err) {
    log.debug('Preview progress notify failed', { projectId, error: err?.message });
  }
}

/**
 * Detect the server entry file in a project directory.
 * @param {string} projectDir
 * @returns {Promise<string|null>}
 */
export async function detectEntryFile(projectDir) {
  const fs = await import('fs/promises');
  const path = await import('path');

  // Check package.json for "main" or "start" script
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf-8'));
    if (pkg.main) return pkg.main;
  } catch {}

  // Common entry file names
  const candidates = ['server.js', 'app.js', 'index.js', 'main.js', 'server.mjs', 'app.mjs', 'index.mjs'];
  for (const name of candidates) {
    try {
      await fs.access(path.join(projectDir, name));
      return name;
    } catch {}
  }

  return null;
}

/**
 * Start a project's backend server.
 * @param {string} projectId
 * @param {string} projectDir
 * @param {number} port
 * @param {string|object} [entryFile] - Override entry file, or manifest preview options.
 * @returns {Promise<number>} The port the server is running on
 */
async function startServerOnce(projectId, projectDir, port, entryFile) {
  // Kill existing server for this project
  await stopServer(projectId);

  const previewOptions = normalizePreviewOptions(entryFile);
  // Bound concurrent container previews so a burst can't OOM the host.
  // Acquire AFTER stopping this project's own existing preview (stopServer
  // released its slot) so a re-preview doesn't count twice. Static previews
  // are served from disk and skip the pool. On capacity failure free the
  // port the caller pre-allocated so it isn't leaked.
  let releaseSlot = () => {};
  if (!previewOptions.staticServe) {
    try {
      releaseSlot = await previewSlots.acquire(projectId);
    } catch (capErr) {
      usedPorts.delete(port);
      throw capErr;
    }
  }
  // Detect Next from the PROJECT (package.json), independent of how it's
  // launched. scaffold-next ships a custom previewCommand (`npm run dev …`),
  // so keying Next-ness off the command string misses it — and it then gets
  // the 30s "custom" readiness budget instead of the 90s Next cold-compile
  // budget, so Docker+Next first-compile is SIGKILLed (exit 137) before it's
  // ready. `nextDetected` is used for the readiness timeout below.
  const nextDetected = await isNextJsProject(projectDir, previewOptions.previewCwd);
  const previewBasePath = nextDetected
    && !previewOptions.staticServe
    && await supportsPreviewBasePath(projectDir, previewOptions.previewCwd)
    ? `/preview/${encodeURIComponent(projectId)}`
    : '';
  const isNext = previewOptions.previewCommand ? false : nextDetected;
  let kind, resolvedEntry;
  // FEATURE_PREVIEW_DEV_MODE: skip production build and serve via `next dev`
  // (HMR) for fast first preview. See feature-workspace-optimization.md §1.
  // Default ON — flip to "false" to revert.
  const devMode = flag('FEATURE_PREVIEW_DEV_MODE', true);
  if (previewOptions.staticServe) {
    kind = 'static-serve';
    const serveRoot = previewOptions.staticServeRoot || '.';
    resolvedEntry = path.resolve(projectDir, serveRoot);
    log.info('Starting static-serve preview', { projectId, port, serveRoot: resolvedEntry });
  } else if (previewOptions.previewCommand) {
    kind = 'custom';
    log.info('Starting manifest preview command', {
      projectId,
      port,
      cwd: previewOptions.previewCwd,
      readyPath: previewOptions.previewReadyPath,
    });
  } else if (isNext) {
    kind = devMode ? 'next-dev' : 'next-start';
    log.info('Starting Next.js preview', { projectId, port, mode: kind });
  } else {
    resolvedEntry = previewOptions.entryFile || await detectEntryFile(projectDir);
    if (!resolvedEntry) throw new Error('No server entry file found');
    kind = 'node';
  }

  let proc;
  let containerName;
  try {
    ({ proc, containerName } = await startPreviewServer({
      projectId,
      projectDir,
      port,
      kind,
      entryFile: resolvedEntry,
      command: previewOptions.previewCommand,
      previewCwd: previewOptions.previewCwd,
      previewPortEnv: previewOptions.previewPortEnv,
      previewBasePath,
    }));
  } catch (err) {
    usedPorts.delete(port);
    releaseSlot();
    throw err;
  }

  let stderr = '';
  proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });
  proc.on('exit', (code, signal) => {
    log.info('Preview process exited', { projectId, code, signal, containerName });
    if (code && code !== 0) {
      captureError(new Error(`Preview process exited code=${code} signal=${signal || 'none'}`), {
        project_id: projectId,
        command: kind,
        exit_code: code,
        signal: signal || null,
        stderr_tail: stderr.slice(-4000),
      });
    }
    runningServers.delete(projectId);
    usedPorts.delete(port);
    releaseSlot();
  });

  // Wait for server to be ready. Next.js cold-boot inside a fresh Docker
  // container has to: patch the lockfile, run the swc-loader install,
  // do a first-compile of the page tree (turbopack/webpack), then bind
  // — which on our build hosts consistently runs 35-70s for non-trivial
  // pages. The old 30s cap was killing every Next.js preview before it
  // had a chance to come up, which made every Next.js QA gate fail and
  // showed up as "0% QA passed" in benchmarks. 90s is a comfortable
  // ceiling for first-compile and still well under the build queue's
  // 15-min top-level cap. Custom preview commands keep the 30s budget
  // since they're scaffold-author-specified (vanilla / vite / etc.).
  // Any Next project gets the 90s cold-compile budget — even when launched via
  // a custom previewCommand (scaffold-next runs `npm run dev`, so the command
  // string says "npm", not "next"). Without this it falls into the 30s branch
  // and Docker+Next first-compile is SIGKILLed (exit 137) before it's ready.
  // waitForReady returns the instant the server responds, so a longer ceiling
  // only adds headroom for slow first-compiles (e.g. wagmi-heavy Base apps on a
  // CPU-limited preview) — fast scaffolds are unaffected.
  const readyTimeout = kind === 'static-serve' ? 5_000
    : nextDetected ? 180_000
    : (previewOptions.previewCommand ? 30_000 : 15_000);
  try {
    const readyPath = previewBasePath
      ? `${previewBasePath}${previewOptions.previewReadyPath === '/' ? '/' : previewOptions.previewReadyPath}`
      : previewOptions.previewReadyPath;
    await waitForReady(port, readyTimeout, readyPath);
  } catch (err) {
    // Server didn't start — clean up. stopPreviewContainer is a SYNC
    // function that returns undefined, so the old `.catch(() => {})`
    // here threw "Cannot read properties of undefined (reading
    // 'catch')" — masking the real "preview server didn't boot in
    // time" error from postBuildPreview's outer handler. The container
    // helper already swallows its own errors via try/catch internally;
    // no extra promise plumbing needed.
    if (containerName) {
      stopPreviewContainer(containerName);
    } else {
      stopPreviewProcess(proc, 'SIGTERM');
    }
    usedPorts.delete(port);
    releaseSlot();
    const startErr = new Error(`Server failed to start: ${stderr.trim() || err.message}`);
    captureError(startErr, {
      project_id: projectId,
      command: kind,
      port,
      stderr_tail: stderr.slice(-4000),
    });
    throw startErr;
  }

  const idleTimer = setTimeout(() => {
    log.info('Preview server idle timeout — stopping', { projectId, port });
    stopServer(projectId).catch(() => {});
  }, PREVIEW_IDLE_TIMEOUT_MS);
  idleTimer.unref?.();
  previewSlots.markReady(projectId);

  runningServers.set(projectId, {
    process: proc, port, startedAt: Date.now(), idleTimer, containerName, releaseSlot,
    basePath: previewBasePath,
  });

  log.info('Server started', {
    projectId,
    port,
    pid: proc.pid,
    entryFile: resolvedEntry,
    kind,
    readyPath: previewOptions.previewReadyPath,
  });
  return port;
}

export async function startServer(projectId, projectDir, port, entryFile) {
  const existingStart = serverStartInFlight.get(projectId);
  if (existingStart) {
    // Callers normally allocate before asking us to start. Return that unused
    // lease immediately when another start already owns the project.
    usedPorts.delete(port);
    return existingStart;
  }

  const start = startServerOnce(projectId, projectDir, port, entryFile);
  serverStartInFlight.set(projectId, start);
  try {
    return await start;
  } finally {
    if (serverStartInFlight.get(projectId) === start) {
      serverStartInFlight.delete(projectId);
    }
  }
}

/**
 * Stop a project's backend server.
 * @param {string} projectId
 */
export async function stopServer(projectId) {
  const entry = runningServers.get(projectId);
  if (!entry) return;

  if (entry.idleTimer) clearTimeout(entry.idleTimer);

  try {
    stopPreviewProcess(entry.process, 'SIGTERM');
    // Give it 3 seconds to die, then SIGKILL
    await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        stopPreviewProcess(entry.process, 'SIGKILL');
        resolve();
      }, 3000);
      entry.process.on('exit', () => { clearTimeout(timeout); resolve(); });
    });
  } catch {}

  // If this preview ran in a container, make sure it's gone even if the
  // `docker run` client process already exited without removing it.
  stopPreviewContainer(entry.containerName);

  usedPorts.delete(entry.port);
  runningServers.delete(projectId);
  // Release the concurrency slot (idempotent — the process exit handler may
  // also fire). Older entries created before this deploy have no releaseSlot.
  entry.releaseSlot?.();
  log.info('Server stopped', { projectId });
}

/**
 * Get the port a project's server is running on, or null.
 * @param {string} projectId
 * @returns {number|null}
 */
export function getServerPort(projectId) {
  return runningServers.get(projectId)?.port || null;
}

/**
 * Reset the idle timer for a project's server. Call on preview traffic.
 * @param {string} projectId
 */
export function touchServer(projectId) {
  const entry = runningServers.get(projectId);
  if (!entry) return;
  previewSlots.touch(projectId);
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => {
    log.info('Preview server idle timeout — stopping', { projectId, port: entry.port });
    stopServer(projectId).catch(() => {});
  }, PREVIEW_IDLE_TIMEOUT_MS);
  entry.idleTimer.unref?.();
}

/**
 * Stop all running servers (for graceful shutdown).
 */
export async function stopAll() {
  const ids = [...runningServers.keys()];
  await Promise.all(ids.map(id => stopServer(id)));
  log.info('All servers stopped', { count: ids.length });
}

/**
 * Poll until a server responds on the given port.
 */
async function waitForReady(port, timeoutMs, readyPath = '/') {
  const pathPart = readyPath && readyPath.startsWith('/') ? readyPath : '/';
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(`http://localhost:${port}${pathPart}`, {
        signal: AbortSignal.timeout(2000),
      });
      if (resp.ok || resp.status < 500) return;
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`Server on port ${port}${pathPart} not ready after ${timeoutMs}ms`);
}
