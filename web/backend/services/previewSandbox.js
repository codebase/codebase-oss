/**
 * Preview Sandbox — runs a project's dev/start server inside Docker.
 *
 * Mirrors buildSandbox.js in production: Docker-first with a stripped-env
 * local fallback only when explicitly allowed. In local development the
 * default is the stripped-env runner because scaffold node_modules are
 * pre-baked for the host OS; mounting macOS deps into a Linux preview
 * container breaks native optional packages (Next/Tailwind/lightningcss).
 *
 * Each preview binds to port 3000 *inside* the container; the host forwards
 * the allocated `port` to container port 3000.
 */
import { spawn } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createLogger } from '../lib/logger.js';
import { env, isProd } from '../lib/env.js';
import { resolveSecretsForSandbox, toDockerEnvArgs } from './projectSecretsService.js';
import { appIdEnv } from './baseAppId.js';
import { bindMountArg, execDockerSync, spawnDocker } from '../lib/sandboxDocker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATIC_SERVER_SCRIPT = path.join(__dirname, 'staticPreviewServer.js');
// Defaults to the :latest tag present on the host; BUILDER_IMAGE can pin a
// specific tag where that image is built. (See buildSandbox.js for why the
// default must not be a tag the host may lack.)
const DEFAULT_PREVIEW_IMAGE = 'codebase-build-sandbox:latest';

const log = createLogger('PreviewSandbox');

const PREVIEW_IMAGE = env.BUILDER_IMAGE || DEFAULT_PREVIEW_IMAGE;
// 512m was the original default and got OOM-killed for every Next.js
// dev preview: `next dev` + Tailwind compile peaks ~800 MB-1.5 GB before
// it serves a single request. The OOM kill is silent (kernel SIGKILLs
// the next-server child, npm wrapper exits 0), so we'd watch the
// container vanish at ~45s and time out waitForReady at 90s — appearing
// as "Server failed to start" with only the npm-update banner in stderr.
// 2g comfortably covers Next.js dev cold-boot + Vite HMR overhead, and
// the host (31 GB) fits ~12 concurrent previews. Override via
// SANDBOX_PREVIEW_MEMORY_LIMIT for tighter deployments.
const PREVIEW_MEMORY = env.SANDBOX_PREVIEW_MEMORY_LIMIT || '2g';
// Next dev regularly saturates the old 0.5 CPU default for 70-90 seconds,
// making a healthy cold preview outlive the UI's 30-60 second promise. One
// CPU keeps cold starts inside that window while the 16-vCPU preview host can
// still sustain the configured build concurrency. Operators can override it.
const PREVIEW_CPUS = env.SANDBOX_PREVIEW_CPU_LIMIT || '1.0';
const PREVIEW_PIDS_LIMIT = env.SANDBOX_PREVIEW_PIDS_LIMIT
  ? String(env.SANDBOX_PREVIEW_PIDS_LIMIT)
  : '128';
const SANDBOX_ENABLED = isProd ? env.SANDBOX_ENABLED !== false : env.SANDBOX_ENABLED === true;
// Dedicated bridge network for preview containers. The operator is expected to
// pre-create it with iptables egress rules that DROP RFC1918, 127/8 (host
// loopback), and 169.254/16 (cloud IMDS) so a malicious LLM-generated project
// can't reach the host's databases or steal IAM credentials. Without it, a
// preview container shares the host's default bridge and can fetch
// http://127.0.0.1:5432 / http://169.254.169.254 freely. See .settings/audit/
// findings/F16 for the full network setup.
const PREVIEW_NETWORK = env.PREVIEW_DOCKER_NETWORK || 'preview-net';
const CONTAINER_PORT = 3000;
const PREVIEW_BIND_HOST = '127.0.0.1';
const DETACH_LOCAL_PREVIEW = process.platform !== 'win32';

let _dockerAvailable = null;
let _previewNetworkVerified = null;

function normalizePreviewCwd(previewCwd) {
  if (!previewCwd || previewCwd === '.') return '.';
  const normalized = previewCwd.replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (
    normalized.includes('\0') ||
    path.isAbsolute(normalized) ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.includes('/../')
  ) {
    throw new Error(`Invalid previewCwd: ${previewCwd}`);
  }
  return normalized.replace(/\/+$/, '') || '.';
}

function withPreviewPortEnv(baseEnv, portEnv, portValue) {
  const envOut = {
    ...baseEnv,
    PORT: String(portValue),
  };
  if (portEnv && portEnv !== 'PORT') {
    envOut[portEnv] = String(portValue);
  }
  return envOut;
}

export function previewPortBinding(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Preview host port must be a valid integer');
  }
  return `${PREVIEW_BIND_HOST}:${port}:${CONTAINER_PORT}`;
}

async function isDockerAvailable() {
  if (_dockerAvailable !== null) return _dockerAvailable;
  try {
    execDockerSync(['info'], { stdio: 'ignore', timeout: 5_000 });
    _dockerAvailable = true;
  } catch {
    _dockerAvailable = false;
  }
  return _dockerAvailable;
}

function previewNetworkExists() {
  if (_previewNetworkVerified !== null) return _previewNetworkVerified;
  try {
    execDockerSync(['network', 'inspect', PREVIEW_NETWORK], { stdio: 'ignore', timeout: 5_000 });
    _previewNetworkVerified = true;
  } catch {
    _previewNetworkVerified = false;
  }
  return _previewNetworkVerified;
}

/**
 * Spawn a preview server. Returns a shape compatible with child_process.spawn
 * so callers can treat the container like any other tracked process.
 *
 * @param {object} args
 * @param {string} args.projectId
 * @param {string} args.projectDir
 * @param {number} args.port - host port to expose
 * @param {'next-dev'|'next-start'|'node'|'custom'} args.kind
 * @param {string} [args.entryFile] - required when kind === 'node'
 * @param {string} [args.command] - required when kind === 'custom'
 * @param {string} [args.previewCwd] - relative cwd for custom commands
 * @param {string} [args.previewPortEnv] - env var that receives the port
 * @param {string} [args.previewBasePath] - trusted Next base path for namespaced previews
 * @returns {Promise<{ proc: import('child_process').ChildProcess, containerName: string | null }>}
 */
export async function startPreviewServer({
  projectId,
  projectDir,
  port,
  kind,
  entryFile,
  command,
  previewCwd,
  previewPortEnv = 'PORT',
  previewBasePath = '',
}) {
  const useDocker = SANDBOX_ENABLED && (await isDockerAvailable());
  const safePreviewCwd = normalizePreviewCwd(previewCwd);
  const localPreviewDir = safePreviewCwd === '.'
    ? projectDir
    : path.join(projectDir, safePreviewCwd);
  const containerPreviewDir = safePreviewCwd === '.'
    ? '/build'
    : `/build/${safePreviewCwd}`;

  // Static-serve: lightweight file server for trusted platform output.
  // Safe in production — serves files only, no user code execution.
  // --watch gives the preview the live reload HMR gives Vite and Next
  // previews: the agent writes the static scaffold in place while the
  // customer watches, and the page follows the files instead of showing the
  // starter until the build ends.
  if (kind === 'static-serve') {
    const serveRoot = entryFile || projectDir;
    log.info('Starting static-serve preview', { projectId, port, serveRoot });
    const proc = spawn('node', [STATIC_SERVER_SCRIPT, '--port', String(port), '--root', serveRoot, '--watch'], {
      env: { PATH: process.env.PATH, NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
    });
    return { proc, containerName: null };
  }

  // The local fallback runs the project's dev server with the parent's HOME and
  // network namespace — fine for developer workstations, unsafe in production
  // where it would let a malicious project read sibling files and call out to
  // host services. Refuse to start unless explicit Docker isolation is in use.
  if (!useDocker && isProd) {
    throw new Error('Refusing to start preview in production without sandbox isolation (SANDBOX_ENABLED=false or Docker unavailable).');
  }

  // next-dev runs with NODE_ENV=development so HMR + error overlays work.
  // feature-workspace-optimization.md §1 — skips the npm run build step.
  const nodeEnv = kind === 'next-dev' || kind === 'custom' ? 'development' : 'production';

  // Fetch the project's user-supplied env vars (preview scope) once,
  // before either spawn path. resolveSecretsForSandbox returns {} on any
  // failure so a missing secrets store can't block previews from starting.
  const projectSecrets = await resolveSecretsForSandbox({
    projectId,
    scope: 'preview',
    source: 'preview_sandbox',
  });

  if (!useDocker) {
    // Per-preview HOME so the dev server cannot read the parent process's
    // ~/.npmrc, ~/.aws, ~/.ssh — the parent's HOME would otherwise leak npm
    // tokens, AWS creds, SSH keys to a malicious LLM-generated project. Best
    // effort cleanup on exit; OS tmp reaper handles anything we miss.
    const fakeHome = mkdtempSync(path.join(tmpdir(), 'codebase-preview-home-'));
    log.info('Preview running without Docker (stripped env)', { projectId, port, kind, fakeHome });
    const childEnv = withPreviewPortEnv({
      PATH: process.env.PATH,
      HOME: fakeHome,
      LANG: process.env.LANG || 'C.UTF-8',
      NODE_ENV: nodeEnv,
      // The project's onchain namespace (scaffold-base reads it; public by
      // construction), then user-supplied env vars (decrypted from
      // projectSecrets). Last so they can't shadow the sandbox-essential keys.
      ...appIdEnv(projectId),
      ...projectSecrets,
      ...(previewBasePath ? { CODEBASE_PREVIEW_BASE_PATH: previewBasePath } : {}),
    }, previewPortEnv, port);
    const localSpawnOptions = {
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: DETACH_LOCAL_PREVIEW,
    };
    let proc;
    if (kind === 'next-dev') {
      proc = spawn('npx', ['next', 'dev', '--turbopack', '-p', String(port)], {
        cwd: projectDir, ...localSpawnOptions,
      });
    } else if (kind === 'next-start') {
      proc = spawn('npx', ['next', 'start', '-p', String(port)], {
        cwd: projectDir, ...localSpawnOptions,
      });
    } else if (kind === 'custom') {
      if (!command) throw new Error('Preview command is required for custom preview kind');
      proc = spawn('sh', ['-c', command], {
        cwd: localPreviewDir, ...localSpawnOptions,
      });
    } else {
      proc = spawn('node', [entryFile], {
        cwd: projectDir, ...localSpawnOptions,
      });
    }
    proc.on('exit', () => {
      try { rmSync(fakeHome, { recursive: true, force: true }); } catch { /* tmp reaper will catch it */ }
    });
    return { proc, containerName: null };
  }

  // Refuse the network-isolated path if the operator hasn't pre-created the
  // dedicated bridge. In production this is a hard fail (operator skipped
  // the F16 setup); outside production we log a warning and proceed on the
  // default bridge so dev workflows aren't blocked while ops catches up.
  const useIsolatedNetwork = previewNetworkExists();
  if (!useIsolatedNetwork && isProd) {
    throw new Error(`Refusing to start preview: docker network "${PREVIEW_NETWORK}" not found. Create it with the egress rules from .settings/audit/findings/F16.`);
  }
  if (!useIsolatedNetwork) {
    log.warn('Preview running on default bridge network — host services reachable from preview', { network: PREVIEW_NETWORK });
  }

  const containerName = `codebase-preview-${projectId.slice(0, 12)}-${Date.now().toString(36)}`;
  let cmd;
  if (kind === 'next-dev') {
    // --turbopack matches the platform's build path; plain webpack `next dev`
    // can't resolve wagmi v3's optional import('accounts') and never starts.
    cmd = `npx next dev --turbopack -p ${CONTAINER_PORT}`;
  } else if (kind === 'next-start') {
    cmd = `npx next start -p ${CONTAINER_PORT}`;
  } else if (kind === 'custom') {
    if (!command) throw new Error('Preview command is required for custom preview kind');
    cmd = command;
  } else {
    cmd = `node ${JSON.stringify(entryFile)}`;
  }

  const dockerArgs = [
    'run', '--rm',
    '--name', containerName,
    '--memory', PREVIEW_MEMORY,
    '--cpus', PREVIEW_CPUS,
    '--pids-limit', PREVIEW_PIDS_LIMIT,
    '--user', 'node',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    // Read-only rootfs (matches the build sandbox): a malicious project can't
    // tamper with the image or drop persistent binaries. The project source is
    // a separate rw bind mount (`-v projectDir:/build`), so `.next`, node
    // build caches, etc. still write fine — they live under /build, not the
    // rootfs. Only container-internal writes (HOME, /tmp) need a tmpfs.
    '--read-only',
    // Writable scratch. The `node` user's HOME (/home/node) is now read-only,
    // and `next dev` / turbopack write telemetry, config, and swc temp files
    // to HOME + /tmp — so redirect HOME to this tmpfs. 64m is ample for a
    // dev server that does not install packages (deps are pre-baked).
    '--tmpfs', '/tmp:size=64m',
  ];
  if (useIsolatedNetwork) {
    dockerArgs.push('--network', PREVIEW_NETWORK);
  }
  dockerArgs.push(
    // Preview traffic must pass through the authenticated backend proxy.
    // Publishing on every interface would expose user code directly to VLAN peers.
    '-p', previewPortBinding(port),
    '-v', bindMountArg(projectDir),
    '-w', containerPreviewDir,
    '-e', `NODE_ENV=${nodeEnv}`,
    '-e', `PORT=${CONTAINER_PORT}`,
    // HOME + npm cache on the writable tmpfs so a read-only /home/node doesn't
    // EACCES the dev server on first write. Placed before the user-secret env
    // args so toDockerEnvArgs' filter rejects any user attempt to override.
    '-e', 'HOME=/tmp',
    '-e', 'npm_config_cache=/tmp/.npm',
  );
  if (previewPortEnv && previewPortEnv !== 'PORT') {
    dockerArgs.push('-e', `${previewPortEnv}=${CONTAINER_PORT}`);
  }
  if (previewBasePath) {
    dockerArgs.push('-e', `CODEBASE_PREVIEW_BASE_PATH=${previewBasePath}`);
  }
  // User-supplied env vars — pushed AFTER the sandbox essentials so the
  // toDockerEnvArgs filter rejects any user-supplied PATH/HOME/NODE_ENV
  // attempt and so the docker CLI sees the sandbox vars first (later
  // -e wins on conflict, but the filter prevents the conflict).
  dockerArgs.push(...toDockerEnvArgs({ ...appIdEnv(projectId), ...projectSecrets }));
  dockerArgs.push(PREVIEW_IMAGE, 'sh', '-c', cmd);

  const proc = spawnDocker(dockerArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

  log.info('Preview container starting', { projectId, port, containerName, kind, network: useIsolatedNetwork ? PREVIEW_NETWORK : 'default' });
  return { proc, containerName };
}

/**
 * Stop a running preview container (if any). Safe to call when the container
 * has already exited.
 */
export function stopPreviewContainer(containerName) {
  if (!containerName) return;
  try {
    execDockerSync(['kill', containerName], { stdio: 'ignore', timeout: 5_000 });
  } catch {
    // already gone
  }
}

/**
 * Remove preview containers left behind by a crashed or hard-restarted backend.
 *
 * This runs once during backend startup, before the new process can own any
 * previews. Docker keeps containers alive when the `docker run` client is
 * orphaned, so graceful shutdown alone cannot guarantee cleanup.
 */
export function cleanupOrphanedPreviewContainers({
  execDocker = execDockerSync,
  force = false,
} = {}) {
  if (!force && !SANDBOX_ENABLED) return { removed: 0, skipped: true };

  try {
    const raw = execDocker(
      [
        'ps',
        '-a',
        '--filter',
        'name=^/codebase-preview-',
        '--format',
        '{{.Names}}',
      ],
      { encoding: 'utf-8', timeout: 5_000 },
    );
    const containerIds = String(raw || '')
      .split(/\s+/)
      .map((id) => id.trim())
      .filter(Boolean);

    for (const containerId of containerIds) {
      try {
        execDocker(['kill', containerId], { stdio: 'ignore', timeout: 5_000 });
      } catch {
        // It may have exited between listing and cleanup.
      }
    }

    if (containerIds.length > 0) {
      log.info('Removed orphaned preview containers at startup', {
        count: containerIds.length,
      });
    }
    return { removed: containerIds.length, skipped: false };
  } catch (error) {
    log.warn('Orphaned preview container cleanup failed (non-fatal)', {
      error: error.message,
    });
    return { removed: 0, skipped: false, error: error.message };
  }
}

/**
 * Stop a locally spawned preview process and any children it created.
 *
 * Next's `npx next dev` wrapper forks a long-lived `next-server` child. If we
 * signal only the wrapper, that child can survive and keep compiling forever.
 * Local preview processes are spawned as their own process group on POSIX, so
 * a negative pid reaches the wrapper plus descendants; fall back to the direct
 * child signal for older processes and Windows.
 */
export function stopPreviewProcess(proc, signal = 'SIGTERM') {
  if (!proc?.pid) return;

  if (DETACH_LOCAL_PREVIEW) {
    try {
      process.kill(-proc.pid, signal);
      return;
    } catch (err) {
      if (err?.code !== 'ESRCH') {
        log.debug('Preview process-group signal failed; falling back to child signal', {
          pid: proc.pid,
          signal,
          error: err.message,
        });
      }
    }
  }

  try {
    proc.kill(signal);
  } catch {
    // Already gone.
  }
}
