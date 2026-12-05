import { execSync } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

const SANDBOX_IMAGE = 'codebase-build-sandbox:node22.16.0-npm10-git1';

function dockerShellReady() {
  try {
    execSync('docker info', { stdio: 'ignore', timeout: 5_000 });
    execSync('docker network inspect build-net', { stdio: 'ignore', timeout: 5_000 });
    execSync(`docker image inspect ${SANDBOX_IMAGE}`, { stdio: 'ignore', timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

const describeIfDocker = dockerShellReady() ? describe : describe.skip;

describeIfDocker('agent shell sandbox e2e', () => {
  let tempRoot: string | null = null;
  let hostOnly: string | null = null;

  afterEach(async () => {
    delete process.env.AGENT_SHELL_SANDBOX;
    if (tempRoot) await fs.rm(tempRoot, { recursive: true, force: true });
    if (hostOnly) await fs.rm(hostOnly, { force: true });
    tempRoot = null;
    hostOnly = null;
  });

  it('runs the shell tool inside the Docker sandbox', async () => {
    process.env.AGENT_SHELL_SANDBOX = 'true';
    const { createToolHandlers } = await import('../agent/toolHandlers.js');

    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-shell-e2e-'));
    hostOnly = path.join(os.tmpdir(), `host-only-${Date.now()}.txt`);
    await fs.writeFile(hostOnly, 'host secret sentinel');
    await fs.writeFile(
      path.join(tempRoot, 'package.json'),
      JSON.stringify({ name: 'sandbox-e2e', version: '0.0.0' }),
    );
    await fs.mkdir(path.join(tempRoot, 'sub'));

    const handlers = createToolHandlers(tempRoot, {
      sessionId: 'shell-e2e',
      projectId: 'shell-e2e',
      enforceReadBeforeEdit: false,
    });
    const command = [
      'set -eu',
      'echo PWD=$(pwd)',
      'git --version',
      'echo HOME=$HOME',
      'test $(pwd) = /build/sub',
      'test -f /build/package.json',
      `test ! -e ${JSON.stringify(hostOnly)}`,
      'echo sandbox-ok',
    ].join('; ');

    const result = await handlers.shell({ command, workdir: 'sub', timeout_ms: 30_000 });

    expect(result).toContain('PWD=/build/sub');
    expect(result).toContain('git version');
    expect(result).toContain('HOME=/tmp');
    expect(result).toContain('sandbox-ok');
    expect(result).toContain('Exit code: 0');
  });
});
