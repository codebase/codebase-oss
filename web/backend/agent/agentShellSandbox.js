import { execSync } from 'child_process';
import { realpathSync } from 'fs';
import path from 'path';
import { env, isDev, isTest } from '../lib/env.js';
import { bindMountArg, execDockerSync, spawnDocker, SWC_NATIVE_CACHE_ENV } from '../lib/sandboxDocker.js';
import { DEFAULT_BUILD_IMAGE } from '../services/buildSandbox.js';

const SHELL_IMAGE = env.BUILDER_IMAGE || DEFAULT_BUILD_IMAGE;
const SHELL_NETWORK = env.SANDBOX_NETWORK || 'build-net';
const SHELL_MEMORY = env.SANDBOX_BUILD_MEMORY_LIMIT || '2g';
const SHELL_CPUS = env.SANDBOX_BUILD_CPU_LIMIT || '2';
const SHELL_PIDS_LIMIT = env.SANDBOX_BUILD_PIDS_LIMIT
  ? String(env.SANDBOX_BUILD_PIDS_LIMIT)
  : '256';
const SHELL_TMPFS_SIZE = env.SANDBOX_BUILD_TMPFS_SIZE || '512m';

// The iptables chain setup-build-net.sh installs. Confinement is Docker
// isolation PLUS this allowlist; neither alone is the sandbox.
const EGRESS_CHAIN = env.SANDBOX_EGRESS_CHAIN || 'BUILD-NET-EGRESS';

// Re-probed rather than memoized for the process lifetime: a single transient
// `docker info` failure used to brick the shell tool until restart, because in
// production an unavailable sandbox means every later command is refused.
const DOCKER_PROBE_TTL_MS = 60_000;
let _dockerAvailable = null;
let _dockerReason = null;
let _dockerProbedAt = 0;

/**
 * Whether the build-net egress allowlist is actually installed and hooked.
 *
 * setup-build-net.sh creates the docker network without root but needs root for
 * the iptables rules, and used to exit 0 silently in between — so "the network
 * exists" said nothing about whether egress was restricted. A host provisioned
 * without sudo produced a sandbox with unrestricted egress that still reported
 * itself sandboxed, and untrusted model-generated code ran with an open path
 * out of the /build bind mount (bd code-t58w).
 *
 * The hook must be in DOCKER-USER, not FORWARD: dockerd re-inserts its own
 * rules above FORWARD on daemon restart, so a FORWARD hook silently stops
 * being consulted.
 */
function egressChainInstalled() {
  const readRules = (chain) => {
    try {
      return execSync(`iptables -S ${chain}`, {
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5_000,
        encoding: 'utf8',
      });
    } catch {
      // Runtime users should not be able to mutate firewall rules. The network
      // setup script grants narrowly scoped sudo access to these two read-only
      // queries so production can verify the root-owned policy.
      return execSync(`sudo -n iptables -S ${chain}`, {
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5_000,
        encoding: 'utf8',
      });
    }
  };

  try {
    // A missing chain exits non-zero; a chain holding only its own -N
    // declaration is a shell, not a policy.
    const rules = readRules(EGRESS_CHAIN);
    if (!/^-A\s/m.test(rules)) return false;
    return readRules('DOCKER-USER').includes(EGRESS_CHAIN);
  } catch {
    return false;
  }
}

function probeSandbox() {
  try {
    execDockerSync(['info'], { stdio: 'ignore', timeout: 5_000 });
    execDockerSync(
      ['network', 'inspect', SHELL_NETWORK],
      { stdio: 'ignore', timeout: 5_000 },
    );
  } catch {
    return { ok: false, reason: `docker or the '${SHELL_NETWORK}' network is unreachable` };
  }
  // Only enforced where we claim to enforce isolation at all — dev hosts are
  // frequently macOS, which has no iptables, and fall back to host exec anyway.
  if (!isolationWaived() && !egressChainInstalled()) {
    return {
      ok: false,
      reason: `the '${EGRESS_CHAIN}' egress allowlist is absent from DOCKER-USER — run backend/docker/setup-build-net.sh as root on this host`,
    };
  }
  return { ok: true, reason: 'sandbox-reachable' };
}

function dockerAvailable() {
  const now = Date.now();
  if (_dockerAvailable !== null && now - _dockerProbedAt < DOCKER_PROBE_TTL_MS) {
    return _dockerAvailable;
  }
  const verdict = probeSandbox();
  _dockerAvailable = verdict.ok;
  _dockerReason = verdict.reason;
  _dockerProbedAt = now;
  return _dockerAvailable;
}

/**
 * Whether running model-generated bash unsandboxed is permitted here.
 *
 * Deliberately NOT `!isProd`. isProd is `NODE_ENV === 'production'`, so a
 * production host booted without that variable reads as "not production" and
 * would drop to host exec — inferring safety from an unset variable is the whole
 * defect (bd code-yk5s). Only an explicit dev/test declaration or a named waiver
 * opts out, so an unset or unrecognised NODE_ENV enforces isolation.
 */
export function isolationWaived() {
  if (env.ALLOW_UNSANDBOXED_AGENT_SHELL === 'true') return true;
  return isDev || isTest;
}

/**
 * Boot-time isolation check for the agent shell tool (bd code-yk5s).
 *
 * Advisory by design: the caller logs it, it does not stop the process. Killing
 * the server over a transient `docker info` timeout would take down auth,
 * billing and previews for one tool, and turn the on-call remedy into
 * "set ALLOW_UNSANDBOXED_AGENT_SHELL=true at 3am and never unset it". The
 * per-command guard in toolHandlers is the actual enforcement and re-probes on
 * a TTL, so it self-heals; this exists to make the state loud at startup.
 */
export function assertShellSandboxAvailable() {
  if (isolationWaived()) {
    return {
      ok: true,
      enforced: false,
      reason: env.ALLOW_UNSANDBOXED_AGENT_SHELL === 'true' ? 'explicitly-waived' : 'declared-non-production',
    };
  }
  if (dockerAvailable()) {
    return { ok: true, enforced: true, reason: 'sandbox-reachable' };
  }
  return {
    ok: false,
    enforced: true,
    reason: _dockerReason || `docker or the '${SHELL_NETWORK}' network is unreachable`,
  };
}

function canonicalHostPath(filePath) {
  const resolved = path.resolve(filePath);
  try {
    return realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function containerWorkdir(projectRoot, cwd) {
  const root = canonicalHostPath(projectRoot);
  const dir = canonicalHostPath(cwd || projectRoot);
  const rel = path.relative(root, dir);
  if (rel === '') return '/build';
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Shell sandbox cwd must stay inside project root');
  }
  return path.posix.join('/build', rel.split(path.sep).join('/'));
}

export function buildAgentShellDockerArgs({
  projectRoot,
  cwd = projectRoot,
  command,
  containerName = `codebase-shell-${Date.now().toString(36)}`,
  image = SHELL_IMAGE,
}) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 1000;
  const gid = typeof process.getgid === 'function' ? process.getgid() : 1000;
  const root = canonicalHostPath(projectRoot);

  return [
    'run', '--rm',
    // No `--init`: the production gate (codebase-sandbox-docker) admits only
    // the flags below and denied every shell call while it was here. Bash as
    // PID 1 ignores SIGTERM, which is fine — the kill path uses SIGKILL.
    // tests/sandboxGateConformance.test.ts mirrors the gate's allowlist.
    '--name', containerName,
    '--memory', SHELL_MEMORY,
    '--cpus', SHELL_CPUS,
    '--pids-limit', SHELL_PIDS_LIMIT,
    '--read-only',
    '--tmpfs', `/tmp:noexec,nosuid,size=${SHELL_TMPFS_SIZE}`,
    '--tmpfs', `/home/builder/.npm:size=${SHELL_TMPFS_SIZE},mode=1777`,
    '--network', SHELL_NETWORK,
    '--user', `${uid}:${gid}`,
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '-e', 'NODE_ENV=development',
    '-e', 'TERM=dumb',
    '-e', 'NO_COLOR=1',
    '-e', 'FORCE_COLOR=0',
    '-e', 'CI=1',
    '-e', 'HOME=/tmp',
    '-e', 'npm_config_cache=/tmp/.npm',
    '-e', 'npm_config_include=dev',
    '-e', 'npm_config_fund=false',
    '-e', 'npm_config_audit=false',
    '-e', 'npm_config_update_notifier=false',
    '-e', SWC_NATIVE_CACHE_ENV,
    '-v', bindMountArg(root),
    '-w', containerWorkdir(root, cwd),
    image,
    'bash', '-lc', command,
  ];
}

export function runAgentShellInDocker({
  projectRoot,
  cwd = projectRoot,
  command,
  timeout,
  signal,
  sessionId = 'unknown',
}) {
  if (!dockerAvailable()) {
    return Promise.resolve({ available: false });
  }

  return new Promise((resolve) => {
    const containerName = `codebase-shell-${String(sessionId).slice(0, 12)}-${Date.now().toString(36)}`;
    const args = buildAgentShellDockerArgs({ projectRoot, cwd, command, containerName });
    // The abort signal is handled here rather than passed to spawn: killing
    // the docker CLI client leaves the container running.
    const child = spawnDocker(args, { stdio: ['ignore', 'pipe', 'pipe'] });

    const stdout = createHeadTailBuffer();
    const stderr = createHeadTailBuffer();
    let settled = false;

    const finish = (result, { kill = false } = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (kill) {
        killContainerAsync(containerName);
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
      }
      resolve({ available: true, stdout: stdout.toString(), stderr: stderr.toString(), ...result });
    };

    const timer = setTimeout(() => {
      finish({ timedOut: true, code: 'SIGTERM' }, { kill: true });
    }, timeout);

    function onAbort() {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      finish({ error: err, code: 1 }, { kill: true });
    }
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    const onData = (buffer) => (chunk) => {
      if (settled) return;
      if (buffer.push(chunk)) {
        finish({
          code: 1,
          outputLimitExceeded: true,
        }, { kill: true });
      }
    };
    child.stdout.on('data', onData(stdout));
    child.stderr.on('data', onData(stderr));
    child.on('close', (code) => finish({ code: code ?? 1 }));
    child.on('error', (err) => finish({ error: err, code: 1 }, { kill: true }));
  });
}

/**
 * Same ceiling as the host path's execAsync maxBuffer (2MB per stream). Past
 * it the command is killed and the first and last halves are kept, so a
 * flooding command can neither exhaust the backend heap nor hide its tail.
 */
export const SHELL_OUTPUT_LIMIT_CHARS = 2 * 1024 * 1024;
const DOCKER_KILL_TIMEOUT_MS = 10_000;

export function createHeadTailBuffer(limit = SHELL_OUTPUT_LIMIT_CHARS) {
  const half = Math.floor(limit / 2);
  let head = '';
  let tail = '';
  let total = 0;
  return {
    /** Append a chunk; returns true once the limit has been exceeded. */
    push(chunk) {
      let text = chunk.toString();
      total += text.length;
      if (head.length < half) {
        const take = text.slice(0, half - head.length);
        head += take;
        text = text.slice(take.length);
      }
      if (text) {
        tail += text;
        if (tail.length > half) tail = tail.slice(-half);
      }
      return total > limit;
    },
    toString() {
      if (total <= limit) return head + tail;
      const dropped = total - head.length - tail.length;
      return `${head}\n...[${dropped} chars truncated: output exceeded ${limit} chars, command killed]...\n${tail}`;
    },
  };
}

/** Fire-and-forget `docker kill` bounded by a timeout; never blocks the loop. */
function killContainerAsync(containerName) {
  try {
    const killer = spawnDocker(['kill', containerName], {
      stdio: 'ignore',
      timeout: DOCKER_KILL_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    killer.on('error', () => {});
  } catch { /* docker CLI missing — nothing more to do */ }
}
