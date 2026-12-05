/**
 * Docker-path lifecycle of the agent shell: output is bounded, and abort,
 * timeout and overflow all kill the container asynchronously. Driven by a
 * fake `docker` binary on PATH so the real sandbox code path runs.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

let binDir: string;
let stateDir: string;
let projectRoot: string;
const savedPath = process.env.PATH;

const FAKE_DOCKER = `#!/bin/bash
state="$FAKE_DOCKER_STATE"
case "$1" in
  info|network) exit 0 ;;
  kill)
    echo "$2" >> "$state/kills"
    if [ -n "$FAKE_DOCKER_KILL_DELAY" ]; then sleep "$FAKE_DOCKER_KILL_DELAY"; fi
    if [ -f "$state/run.pid" ]; then kill -9 "$(cat "$state/run.pid")" 2>/dev/null; fi
    exit 0 ;;
  run)
    echo "$@" > "$state/run.args"
    echo $$ > "$state/run.pid"
    # Model bash as container PID 1: SIGTERM to the client is ignored.
    trap '' TERM
    case "$(cat "$state/mode")" in
      flood) while :; do printf '%01024d\\n' 0; done ;;
      hang) while :; do sleep 0.05; done ;;
      ok) echo hello; exit 0 ;;
    esac ;;
esac
exit 0
`;

async function setMode(mode: string) {
  await fs.writeFile(path.join(stateDir, 'mode'), mode);
}

async function kills() {
  return (await fs.readFile(path.join(stateDir, 'kills'), 'utf-8').catch(() => '')).trim().split('\n').filter(Boolean);
}

async function waitFor(fn: () => Promise<boolean>, ms = 3000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

async function load() {
  return import('../agent/agentShellSandbox.js');
}

beforeAll(async () => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'fake-docker-')));
  binDir = path.join(base, 'bin');
  stateDir = path.join(base, 'state');
  projectRoot = path.join(base, 'project');
  await fs.mkdir(binDir);
  await fs.mkdir(stateDir);
  await fs.mkdir(projectRoot);
  await fs.writeFile(path.join(binDir, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  process.env.PATH = `${binDir}:${savedPath}`;
  process.env.FAKE_DOCKER_STATE = stateDir;
});

afterAll(async () => {
  process.env.PATH = savedPath;
  delete process.env.FAKE_DOCKER_STATE;
  delete process.env.FAKE_DOCKER_KILL_DELAY;
  await fs.rm(path.dirname(binDir), { recursive: true, force: true }).catch(() => {});
});

afterEach(async () => {
  // Never leave a fake "container" running if an assertion failed.
  const pid = Number(await fs.readFile(path.join(stateDir, 'run.pid'), 'utf-8').catch(() => ''));
  if (pid) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
});

beforeEach(async () => {
  delete process.env.FAKE_DOCKER_KILL_DELAY;
  await fs.rm(path.join(stateDir, 'kills'), { force: true });
  await fs.rm(path.join(stateDir, 'run.pid'), { force: true });
});

describe('agent shell Docker lifecycle', () => {
  it('starts containers without --init: the production gate does not admit it', async () => {
    const { buildAgentShellDockerArgs } = await load();
    const args = buildAgentShellDockerArgs({ projectRoot, command: 'true', containerName: 'c' });
    expect(args).not.toContain('--init');
    expect(args.slice(0, 2)).toEqual(['run', '--rm']);
  });

  it('materializes SWC native addons on the exec-capable project mount, not noexec /tmp', async () => {
    const { buildAgentShellDockerArgs } = await load();
    const args = buildAgentShellDockerArgs({ projectRoot, command: 'true', containerName: 'c' });
    expect(args).toContain('SWC_NATIVE_BINDING_CACHE=/build/node_modules/.cache/swc-native');
    expect(args[args.indexOf('--tmpfs') + 1]).toMatch(/^\/tmp:noexec,/);
  });

  it('caps a flooding command with a head+tail buffer and kills the container', async () => {
    await setMode('flood');
    const { runAgentShellInDocker } = await load();
    const result: any = await runAgentShellInDocker({
      projectRoot, command: 'yes', timeout: 30_000, sessionId: 'flood',
    });
    expect(result.available).toBe(true);
    expect(result.outputLimitExceeded).toBe(true);
    expect(result.stdout.length).toBeLessThanOrEqual(2 * 1024 * 1024 + 200);
    expect(result.stdout).toMatch(/truncated/);
    expect(await waitFor(async () => (await kills()).length > 0)).toBe(true);
  }, 20_000);

  it('kills the container on abort even though PID 1 ignores SIGTERM', async () => {
    await setMode('hang');
    const { runAgentShellInDocker } = await load();
    const controller = new AbortController();
    const pending = runAgentShellInDocker({
      projectRoot, command: 'sleep 999', timeout: 60_000, signal: controller.signal, sessionId: 'abort',
    });
    await waitFor(async () => !!(await fs.stat(path.join(stateDir, 'run.pid')).catch(() => null)));
    controller.abort();
    const started = Date.now();
    await pending;
    expect(Date.now() - started).toBeLessThan(2000);
    expect(await waitFor(async () => (await kills()).some((k) => k.startsWith('codebase-shell-abort')))).toBe(true);
  }, 20_000);

  it('kills on timeout without blocking the event loop on docker kill', async () => {
    await setMode('hang');
    process.env.FAKE_DOCKER_KILL_DELAY = '2';
    const { runAgentShellInDocker } = await load();
    let ticks = 0;
    const ticker = setInterval(() => { ticks++; }, 20);
    const started = Date.now();
    const result: any = await runAgentShellInDocker({
      projectRoot, command: 'sleep 999', timeout: 300, sessionId: 'timeout',
    });
    const elapsed = Date.now() - started;
    await new Promise((r) => setTimeout(r, 200));
    clearInterval(ticker);
    expect(result.timedOut).toBe(true);
    expect(elapsed).toBeLessThan(1500);
    // A synchronous docker kill would freeze the loop for the kill delay.
    expect(ticks).toBeGreaterThan(10);
    expect(await waitFor(async () => (await kills()).some((k) => k.startsWith('codebase-shell-timeout')))).toBe(true);
  }, 20_000);

  it('returns normal output unchanged', async () => {
    await setMode('ok');
    const { runAgentShellInDocker } = await load();
    const result: any = await runAgentShellInDocker({ projectRoot, command: 'echo', timeout: 10_000, sessionId: 'ok' });
    expect(result.code).toBe(0);
    expect(result.stdout).toBe('hello\n');
    expect(result.outputLimitExceeded).toBeFalsy();
  });
});
