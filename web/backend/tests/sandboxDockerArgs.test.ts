/**
 * Docker-args contract tests for buildSandbox and previewSandbox.
 *
 * The modules' full integration path requires a running Docker daemon, which
 * is unavailable on most dev machines and CI. These tests instead mock
 * child_process so we can assert the hardening flags the wrappers pass to
 * `docker run`. If someone later drops --memory, --cpus, --read-only,
 * --cap-drop ALL, or --security-opt no-new-privileges, this test fails.
 *
 * Acceptance-signal mapping (Q-4):
 *   2. CPU/memory limits enforced → asserted via --memory / --cpus flags
 *   3. Crash in container does not kill host node → implicit: spawn returns a
 *      child process whose lifecycle is independent of the parent, plus
 *      --pids-limit bounds fork-bomb blast radius
 *   1. Env stripping → previewSandbox fallback env allowlist asserted below
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';

type SpawnCall = { cmd: string; args: string[]; opts: unknown };

const spawnCalls: SpawnCall[] = [];
const childKills: Array<{ pid: number; signal?: string }> = [];
let nextFakePid = 4242;

function fakeChild() {
  const ee: any = new EventEmitter();
  ee.pid = nextFakePid++;
  ee.stdout = new EventEmitter();
  ee.stderr = new EventEmitter();
  ee.kill = (signal?: string) => {
    childKills.push({ pid: ee.pid, signal });
  };
  return ee;
}

vi.mock('child_process', () => ({
  execSync: vi.fn((cmd: string) => {
    if (cmd.startsWith('docker info')) return Buffer.from('ok');
    if (cmd.startsWith('docker network inspect')) return Buffer.from('ok');
    if (cmd.startsWith('docker image inspect')) return Buffer.from('ok');
    if (cmd.startsWith('docker kill')) return Buffer.from('');
    return Buffer.from('');
  }),
  spawn: vi.fn((cmd: string, args: string[], opts: unknown) => {
    spawnCalls.push({ cmd, args, opts });
    return fakeChild();
  }),
}));

beforeEach(() => {
  spawnCalls.length = 0;
  childKills.length = 0;
  nextFakePid = 4242;
  vi.resetModules();
  process.env.SANDBOX_ENABLED = 'true';
});

afterEach(() => {
  delete process.env.SANDBOX_ENABLED;
});

async function spawnBuildAndCollectArgs({ withDependencies = false } = {}): Promise<{ args: string[]; dir: string }> {
  const { buildProject } = await import('../services/buildSandbox.js');
  const os = await import('os');
  const fs = await import('fs/promises');
  const path = await import('path');
  const dir = path.join(os.tmpdir(), `sandbox-args-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  if (withDependencies) {
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({
      dependencies: { react: '^19.0.0' },
    }));
  }
  // Fire and forget — the fake child never emits 'close' so buildProject
  // never resolves. We only need spawn to have been called.
  void buildProject(dir, { sessionId: 'test-session' });
  for (let i = 0; i < 20 && !spawnCalls.some((c) => c.cmd === 'docker'); i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
  const dockerCall = spawnCalls.find((c) => c.cmd === 'docker' && c.args.includes('run'));
  expect(dockerCall, 'expected docker spawn').toBeDefined();
  return { args: dockerCall!.args, dir };
}

describe('buildSandbox — Docker args contract', () => {
  it('applies CPU, memory, pids, read-only, cap-drop, and no-new-privileges', async () => {
    const { args } = await spawnBuildAndCollectArgs();

    // Resource caps
    expect(args).toContain('--memory');
    expect(args).toContain('--cpus');
    expect(args).toContain('--pids-limit');
    // Filesystem hardening
    expect(args).toContain('--read-only');
    // Privilege drops
    const capDropIdx = args.indexOf('--cap-drop');
    expect(capDropIdx).toBeGreaterThanOrEqual(0);
    expect(args[capDropIdx + 1]).toBe('ALL');
    const secOptIdx = args.indexOf('--security-opt');
    expect(secOptIdx).toBeGreaterThanOrEqual(0);
    expect(args[secOptIdx + 1]).toBe('no-new-privileges');
    // Network confinement
    expect(args).toContain('--network');
    // Non-root user. We now pass the host UID:GID at runtime instead
    // of the image's `builder` account so writes through the bind mount
    // land with host-readable ownership (otherwise Vite/Next can't
    // create the `*.timestamp-*` files they emit next to their config
    // and EACCES out before the build starts). Security posture is the
    // same: not root, not 0, no privilege escalation.
    const userIdx = args.indexOf('--user');
    expect(userIdx).toBeGreaterThanOrEqual(0);
    const userArg = args[userIdx + 1];
    expect(userArg, '--user must be numeric uid:gid, not a name')
      .toMatch(/^\d+:\d+$/);
    expect(userArg.split(':')[0], '--user must not be root (0)').not.toBe('0');
  });

  it('bind-mounts only projectDir at /build — no host paths leak via -v', async () => {
    // Q-4 signal #1: container cannot read host .env.local or anything outside
    // the project directory. Lock the -v shape so a future "convenience" mount
    // (e.g. ~/.npmrc, /var/cache) cannot re-expose host state.
    const { args, dir } = await spawnBuildAndCollectArgs();

    const volumeIdxs = args.reduce<number[]>((acc, a, i) => (a === '-v' ? [...acc, i] : acc), []);
    expect(volumeIdxs, 'exactly one -v mount expected').toHaveLength(1);

    const mount = args[volumeIdxs[0] + 1];
    expect(mount).toBe(`${dir}:/build`);
    // Defence in depth: assert no mount points at suspicious host locations.
    for (const v of volumeIdxs.map((i) => args[i + 1])) {
      expect(v).not.toMatch(/(^|[:/])\.env(\.local)?(:|$)/);
      expect(v).not.toMatch(/(^|:)\/etc(:|\/)/);
      expect(v).not.toMatch(/(^|:)\/root(:|\/)/);
    }
  });

  it('passes only the allowlisted env vars into the container — no host secret leak', async () => {
    // Inject fake host secrets and prove none reach the -e list.
    process.env.SECRET_FIXTURE_AWS = 'aws-exfil-target';
    process.env.SECRET_FIXTURE_OPENAI = 'sk-exfil-target';
    try {
      const { args } = await spawnBuildAndCollectArgs({ withDependencies: true });
      const eIdxs = args.reduce<number[]>((acc, a, i) => (a === '-e' ? [...acc, i] : acc), []);
      const envKeys = eIdxs.map((i) => args[i + 1].split('=')[0]);

      // Allowlist — if this expands, reviewer must re-confirm none of the additions
      // can carry host state (e.g. anything sourced from process.env).
      // HOME uses the bounded /tmp tmpfs while npm's potentially large cache
      // uses a temporary directory inside the already-isolated project mount.
      // Both values are hard-coded constants, never sourced from process.env,
      // so they cannot smuggle host state in.
      expect(new Set(envKeys)).toEqual(new Set([
        'NODE_ENV',
        'npm_config_fund',
        'npm_config_audit',
        'HOME',
        'npm_config_cache',
        'SWC_NATIVE_BINDING_CACHE',
      ]));
      const envValues = new Map(eIdxs.map((i) => {
        const [key, ...value] = args[i + 1].split('=');
        return [key, value.join('=')];
      }));
      expect(envValues.get('HOME')).toBe('/tmp');
      expect(envValues.get('npm_config_cache')).toBe('/build/.codebase/npm-cache');
      // SWC's addon carrier dlopens from this cache; /tmp is noexec.
      expect(envValues.get('SWC_NATIVE_BINDING_CACHE')).toBe('/build/node_modules/.cache/swc-native');

      const tmpfsMounts = args.reduce<string[]>((acc, arg, i) => (
        arg === '--tmpfs' ? [...acc, args[i + 1]] : acc
      ), []);
      expect(tmpfsMounts.some((mount) => mount.startsWith('/tmp:'))).toBe(true);
      expect(tmpfsMounts.some((mount) => mount.startsWith('/home/builder/.npm:'))).toBe(false);
      expect(envKeys).not.toContain('SECRET_FIXTURE_AWS');
      expect(envKeys).not.toContain('SECRET_FIXTURE_OPENAI');
    } finally {
      delete process.env.SECRET_FIXTURE_AWS;
      delete process.env.SECRET_FIXTURE_OPENAI;
    }
  });
});

describe('buildSandbox — crash isolation', () => {
  it('resolves to { success:false } on non-zero container exit, never throws into the host', async () => {
    // Q-4 signal #3: a container crash must not propagate as an unhandled
    // throw on the host node process. buildInDocker's child.on('close')
    // handler must resolve the promise for any exit code.
    const cp = await import('child_process');
    const spawnMock = vi.mocked(cp.spawn);
    spawnMock.mockImplementationOnce(((_cmd: string, _args: string[], _opts: unknown) => {
      const ee: any = new EventEmitter();
      ee.stdout = new EventEmitter();
      ee.stderr = new EventEmitter();
      ee.kill = () => {};
      // Schedule a crash: stderr then exit 137 (OOM / SIGKILL shape).
      queueMicrotask(() => {
        ee.stderr.emit('data', Buffer.from('fatal: out of memory\n'));
        ee.emit('close', 137);
      });
      return ee;
    }) as unknown as typeof cp.spawn);

    const { buildProject } = await import('../services/buildSandbox.js');
    const os = await import('os');
    const fs = await import('fs/promises');
    const path = await import('path');
    const dir = path.join(os.tmpdir(), `sandbox-crash-${Date.now()}`);
    await fs.mkdir(dir, { recursive: true });

    const result = await buildProject(dir, { sessionId: 'crash-test' });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/out of memory|137/);
    expect(typeof result.duration).toBe('number');
  });

  it('preserves the actionable tail of long failed build output', async () => {
    const cp = await import('child_process');
    const spawnMock = vi.mocked(cp.spawn);
    spawnMock.mockImplementationOnce(((_cmd: string, _args: string[], _opts: unknown) => {
      const ee: any = new EventEmitter();
      ee.stdout = new EventEmitter();
      ee.stderr = new EventEmitter();
      ee.kill = () => {};
      queueMicrotask(() => {
        ee.stdout.emit('data', Buffer.from(`${'non-fatal warning\n'.repeat(500)}FATAL_TYPE_ERROR_AT_END\n`));
        ee.emit('close', 1);
      });
      return ee;
    }) as unknown as typeof cp.spawn);

    const { buildProject } = await import('../services/buildSandbox.js');
    const os = await import('os');
    const fs = await import('fs/promises');
    const path = await import('path');
    const dir = path.join(os.tmpdir(), `sandbox-tail-${Date.now()}`);
    await fs.mkdir(dir, { recursive: true });

    const result = await buildProject(dir, { sessionId: 'tail-test' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('FATAL_TYPE_ERROR_AT_END');
    expect(result.error).toContain('earlier build output omitted');
    expect(result.error?.length).toBeLessThanOrEqual(6_100);
  });

  it('keeps stdout compiler errors when stderr only has a wrapper summary', async () => {
    const cp = await import('child_process');
    const spawnMock = vi.mocked(cp.spawn);
    spawnMock.mockImplementationOnce(((_cmd: string, _args: string[], _opts: unknown) => {
      const ee: any = new EventEmitter();
      ee.stdout = new EventEmitter();
      ee.stderr = new EventEmitter();
      ee.kill = () => {};
      queueMicrotask(() => {
        ee.stdout.emit('data', Buffer.from(
          "./components/sidebar.tsx:204:20\nType error: Cannot find name 'onNew'.\n",
        ));
        ee.stderr.emit('data', Buffer.from(
          'ERROR run failed: command exited (1)\n',
        ));
        ee.emit('close', 1);
      });
      return ee;
    }) as unknown as typeof cp.spawn);

    const { buildProject } = await import('../services/buildSandbox.js');
    const os = await import('os');
    const fs = await import('fs/promises');
    const path = await import('path');
    const dir = path.join(os.tmpdir(), `sandbox-split-output-${Date.now()}`);
    await fs.mkdir(dir, { recursive: true });

    const result = await buildProject(dir, { sessionId: 'split-output-test' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('Cannot find name');
    expect(result.error).toContain('ERROR run failed');
  });
});

describe('buildSandbox — two-phase network', () => {
  it('runs install on build-net then build on --network none, with explicit sh -c commands', async () => {
    // Q-4: a malicious dep executed at build time must have no egress path.
    // Install needs the npm registry (build-net); build must be offline.
    const cp = await import('child_process');
    const spawnMock = vi.mocked(cp.spawn);
    spawnMock.mockImplementation(((cmd: string, args: string[], _opts: unknown) => {
      spawnCalls.push({ cmd, args, opts: _opts });
      const ee: any = new EventEmitter();
      ee.stdout = new EventEmitter();
      ee.stderr = new EventEmitter();
      ee.kill = () => {};
      queueMicrotask(() => ee.emit('close', 0));
      return ee;
    }) as unknown as typeof cp.spawn);

    const { buildProject } = await import('../services/buildSandbox.js');
    const os = await import('os');
    const fs = await import('fs/promises');
    const path = await import('path');
    const dir = path.join(os.tmpdir(), `sandbox-two-phase-${Date.now()}`);
    await fs.mkdir(dir, { recursive: true });

    const result = await buildProject(dir, {
      sessionId: 'two-phase',
      forceInstall: true,
      buildEnv: {
        NEXT_PUBLIC_BASE_NETWORK: 'mainnet',
        PRIVATE_KEY: 'must-not-enter-build',
      },
    });
    expect(result.success).toBe(true);

    const dockerCalls = spawnCalls.filter(
      (c) => c.cmd === 'docker' && c.args.includes('run'),
    );
    expect(dockerCalls, 'expected two docker run calls (install + build)').toHaveLength(2);

    const [install, build] = dockerCalls;

    // Install: registry-only bridge network.
    const installNetIdx = install.args.indexOf('--network');
    expect(install.args[installNetIdx + 1]).toBe(process.env.SANDBOX_NETWORK || 'build-net');
    // Explicit sh -c string must include --ignore-scripts (belt & suspenders).
    const installShCIdx = install.args.indexOf('-c');
    expect(installShCIdx).toBeGreaterThan(-1);
    const installCmd = install.args[installShCIdx + 1];
    expect(installCmd).toMatch(/npm install/);
    expect(installCmd).toMatch(/--ignore-scripts/);

    // Build: no network at all.
    const buildNetIdx = build.args.indexOf('--network');
    expect(build.args[buildNetIdx + 1]).toBe('none');
    const buildShCIdx = build.args.indexOf('-c');
    expect(buildShCIdx).toBeGreaterThan(-1);
    expect(build.args[buildShCIdx + 1]).toMatch(/npm run build/);
    expect(install.args).not.toContain('NEXT_PUBLIC_BASE_NETWORK=mainnet');
    expect(build.args).toContain('NEXT_PUBLIC_BASE_NETWORK=mainnet');
    expect(build.args).not.toContain('PRIVATE_KEY=must-not-enter-build');
  });

  it('skips the install container when dependency fingerprint is unchanged', async () => {
    const cp = await import('child_process');
    const spawnMock = vi.mocked(cp.spawn);
    spawnMock.mockImplementation(((cmd: string, args: string[], _opts: unknown) => {
      spawnCalls.push({ cmd, args, opts: _opts });
      const ee: any = new EventEmitter();
      ee.stdout = new EventEmitter();
      ee.stderr = new EventEmitter();
      ee.kill = () => {};
      queueMicrotask(() => ee.emit('close', 0));
      return ee;
    }) as unknown as typeof cp.spawn);

    const { buildProject } = await import('../services/buildSandbox.js');
    const { writeDependencyFingerprint } = await import('../services/dependencyFingerprint.js');
    const os = await import('os');
    const fs = await import('fs/promises');
    const path = await import('path');
    const dir = path.join(os.tmpdir(), `sandbox-skip-install-${Date.now()}`);
    await fs.mkdir(path.join(dir, 'node_modules'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'fixture', version: '0.0.0', scripts: { build: 'vite build' } }),
    );
    await writeDependencyFingerprint(dir, { source: 'test' });

    const result = await buildProject(dir, { sessionId: 'skip-install' });
    expect(result.success).toBe(true);

    const dockerCalls = spawnCalls.filter(
      (c) => c.cmd === 'docker' && c.args.includes('run'),
    );
    expect(dockerCalls, 'expected one docker run call (build only)').toHaveLength(1);

    const build = dockerCalls[0];
    const buildNetIdx = build.args.indexOf('--network');
    expect(build.args[buildNetIdx + 1]).toBe('none');
    const buildShCIdx = build.args.indexOf('-c');
    expect(build.args[buildShCIdx + 1]).toMatch(/npm run build/);
    expect(build.args[buildShCIdx + 1]).not.toMatch(/npm install/);
  });
});

describe('Dockerfile.build — postinstall lifecycle scripts blocked', () => {
  it('pins the production build image path away from floating latest tags', async () => {
    const fs = await import('fs/promises');
    const path = await import('path');
    const dockerfile = await fs.readFile(
      path.resolve(__dirname, '../docker/Dockerfile.build'),
      'utf-8',
    );
    const buildSandbox = await fs.readFile(
      path.resolve(__dirname, '../services/buildSandbox.js'),
      'utf-8',
    );
    const previewSandbox = await fs.readFile(
      path.resolve(__dirname, '../services/previewSandbox.js'),
      'utf-8',
    );

    expect(dockerfile).toMatch(/ARG NODE_VERSION=22\.16\.0/);
    expect(dockerfile).toMatch(/FROM node:\$\{NODE_VERSION\}-slim/);
    // Both sandbox services must reference the codebase-build-sandbox image.
    // The default is :latest (see commit 50742a22 — pinning to a tag the host
    // lacks caused a platform-wide outage). The specific tag remains selectable
    // via the BUILDER_IMAGE env variable.
    expect(buildSandbox).toMatch(/codebase-build-sandbox:/);
    expect(previewSandbox).toMatch(/codebase-build-sandbox:/);
  });

  it('CMD passes --ignore-scripts to npm install', async () => {
    // Q-4: pin the flag at the file level so a "simplify the Dockerfile"
    // refactor cannot quietly re-enable npm lifecycle scripts — the primary
    // postinstall-exfil vector sandboxing exists to close.
    const fs = await import('fs/promises');
    const path = await import('path');
    const dockerfile = await fs.readFile(
      path.resolve(__dirname, '../docker/Dockerfile.build'),
      'utf-8',
    );
    const cmdLine = dockerfile
      .split('\n')
      .find((l) => l.trim().startsWith('CMD'));
    expect(cmdLine, 'CMD line missing from Dockerfile.build').toBeTruthy();
    expect(cmdLine!).toMatch(/npm install[^&]*--ignore-scripts/);
  });
});

describe('previewSandbox — Docker args contract', () => {
  it('reaps only containers carrying the preview name prefix at startup', async () => {
    const { cleanupOrphanedPreviewContainers } = await import('../services/previewSandbox.js');
    const calls: string[][] = [];
    const execDocker = (args: string[]) => {
      calls.push(args);
      if (args[0] === 'ps') return 'preview-a\npreview-b\n';
      return '';
    };

    const result = cleanupOrphanedPreviewContainers({ execDocker, force: true });

    expect(result).toEqual({ removed: 2, skipped: false });
    expect(calls[0]).toEqual([
      'ps',
      '-a',
      '--filter',
      'name=^/codebase-preview-',
      '--format',
      '{{.Names}}',
    ]);
    expect(calls.slice(1)).toEqual([
      ['kill', 'preview-a'],
      ['kill', 'preview-b'],
    ]);
  });

  it('applies CPU, memory, pids, cap-drop, no-new-privileges, and non-root user', async () => {
    const { startPreviewServer } = await import('../services/previewSandbox.js');
    await startPreviewServer({
      projectId: 'proj-xyz-000',
      projectDir: '/tmp/fixture-preview',
      port: 9100,
      kind: 'node',
      entryFile: 'server.js',
    });

    const dockerCall = spawnCalls.find((c) => c.cmd === 'docker' && c.args.includes('run'));
    expect(dockerCall).toBeDefined();
    const args = dockerCall!.args;

    expect(args).toContain('--memory');
    expect(args).toContain('--cpus');
    expect(args[args.indexOf('--cpus') + 1]).toBe('1.0');
    expect(args).toContain('--pids-limit');
    const capDropIdx = args.indexOf('--cap-drop');
    expect(args[capDropIdx + 1]).toBe('ALL');
    const secOptIdx = args.indexOf('--security-opt');
    expect(args[secOptIdx + 1]).toBe('no-new-privileges');
    const userIdx = args.indexOf('--user');
    expect(args[userIdx + 1]).toBe('node');
  });

  it('passes a trusted namespaced base path to Next previews', async () => {
    const { startPreviewServer } = await import('../services/previewSandbox.js');
    await startPreviewServer({
      projectId: 'proj-next-base',
      projectDir: '/tmp/fixture-preview',
      port: 9102,
      kind: 'next-dev',
      previewBasePath: '/preview/proj-next-base',
    });

    const dockerCall = spawnCalls.find((c) => c.cmd === 'docker' && c.args.includes('run'));
    expect(dockerCall).toBeDefined();
    expect(dockerCall!.args).toContain('CODEBASE_PREVIEW_BASE_PATH=/preview/proj-next-base');
  });
});

describe('previewSandbox — project secrets injection', () => {
  it('injects resolved secrets as -e args into the docker run, after the sandbox-essential env', async () => {
    vi.doMock('../services/projectSecretsService.js', () => ({
      resolveSecretsForSandbox: vi.fn(async () => ({
        STRIPE_SECRET_KEY: 'sk_test_abc',
        GITHUB_CLIENT_ID: 'gh_abc',
      })),
      toDockerEnvArgs: (m: Record<string, string>) =>
        Object.entries(m).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    }));
    const { startPreviewServer } = await import('../services/previewSandbox.js');
    await startPreviewServer({
      projectId: 'proj-secret-001',
      projectDir: '/tmp/fixture-preview',
      port: 9120,
      kind: 'node',
      entryFile: 'server.js',
    });
    const dockerCall = spawnCalls.find((c) => c.cmd === 'docker' && c.args.includes('run'));
    expect(dockerCall).toBeDefined();
    const args = dockerCall!.args;
    const eIdxs = args.reduce<number[]>((acc, v, i) => (v === '-e' ? acc.concat(i) : acc), []);
    const envKeys = eIdxs.map((i) => args[i + 1].split('=')[0]);
    expect(envKeys).toContain('STRIPE_SECRET_KEY');
    expect(envKeys).toContain('GITHUB_CLIENT_ID');
    // Sandbox-essential vars come BEFORE the user-supplied ones
    expect(envKeys.indexOf('NODE_ENV')).toBeLessThan(envKeys.indexOf('STRIPE_SECRET_KEY'));
    // The injected value reaches the spawn argv intact
    const stripeArg = args[eIdxs[envKeys.indexOf('STRIPE_SECRET_KEY')] + 1];
    expect(stripeArg).toBe('STRIPE_SECRET_KEY=sk_test_abc');
    vi.doUnmock('../services/projectSecretsService.js');
  });

  it('local fallback merges resolved secrets into child env (after sandbox keys)', async () => {
    process.env.SANDBOX_ENABLED = 'false';
    vi.doMock('../services/projectSecretsService.js', () => ({
      resolveSecretsForSandbox: vi.fn(async () => ({
        STRIPE_SECRET_KEY: 'sk_test_local',
      })),
      toDockerEnvArgs: () => [],
    }));
    const { startPreviewServer } = await import('../services/previewSandbox.js');
    await startPreviewServer({
      projectId: 'proj-secret-002',
      projectDir: '/tmp/fixture-preview',
      port: 9121,
      kind: 'node',
      entryFile: 'server.js',
    });
    const call = spawnCalls.find((c) => c.cmd === 'node');
    expect(call).toBeDefined();
    const env = (call!.opts as { env: Record<string, string> }).env;
    expect(env.STRIPE_SECRET_KEY).toBe('sk_test_local');
    expect(env.NODE_ENV).toBe('production'); // sandbox-essential not shadowed
    // The base-kit namespace reaches previews too, so preview scores and the
    // published app share one appId; a project may still pin its own.
    expect(env.NEXT_PUBLIC_APP_ID).toMatch(/^0x[0-9a-f]{64}$/);
    vi.doUnmock('../services/projectSecretsService.js');
  });

  it('passes the project app id to the container before user-supplied env, letting the user override it', async () => {
    vi.doMock('../services/projectSecretsService.js', () => ({
      resolveSecretsForSandbox: vi.fn(async () => ({ NEXT_PUBLIC_APP_ID: '0xpinned' })),
      toDockerEnvArgs: (m: Record<string, string>) =>
        Object.entries(m).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    }));
    const { startPreviewServer } = await import('../services/previewSandbox.js');
    await startPreviewServer({
      projectId: 'proj-appid-001',
      projectDir: '/tmp/fixture-preview',
      port: 9122,
      kind: 'next-dev',
    });
    const dockerCall = spawnCalls.find((c) => c.cmd === 'docker' && c.args.includes('run'));
    expect(dockerCall).toBeDefined();
    const appIdArgs = dockerCall!.args.filter((a) => a.startsWith('NEXT_PUBLIC_APP_ID='));
    expect(appIdArgs).toEqual(['NEXT_PUBLIC_APP_ID=0xpinned']);
    vi.doUnmock('../services/projectSecretsService.js');
  });
});

describe('previewSandbox — local fallback env allowlist', () => {
  it('does not leak arbitrary host env vars to the preview process', async () => {
    process.env.SANDBOX_ENABLED = 'false';
    process.env.SHOULD_NOT_LEAK_TO_PREVIEW = 'secret-value';
    const { startPreviewServer } = await import('../services/previewSandbox.js');
    await startPreviewServer({
      projectId: 'proj-xyz-000',
      projectDir: '/tmp/fixture-preview',
      port: 9101,
      kind: 'node',
      entryFile: 'server.js',
    });
    delete process.env.SHOULD_NOT_LEAK_TO_PREVIEW;

    const call = spawnCalls.find((c) => c.cmd === 'node');
    expect(call).toBeDefined();
    const env = (call!.opts as { env: Record<string, string> }).env;
    expect(env.SHOULD_NOT_LEAK_TO_PREVIEW).toBeUndefined();
    expect(env.NODE_ENV).toBe('production');
    expect(env.PORT).toBe('9101');
  });

  it('starts previews in a process group and stops the whole group', async () => {
    process.env.SANDBOX_ENABLED = 'false';
    const cp = await import('child_process');
    const spawnMock = vi.mocked(cp.spawn);
    spawnMock.mockImplementation(((cmd: string, args: string[], opts: unknown) => {
      spawnCalls.push({ cmd, args, opts });
      return fakeChild();
    }) as unknown as typeof cp.spawn);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    try {
      const { startPreviewServer, stopPreviewProcess } = await import('../services/previewSandbox.js');
      const { proc } = await startPreviewServer({
        projectId: 'proj-next-000',
        projectDir: '/tmp/fixture-preview',
        port: 9102,
        kind: 'next-dev',
      });

      const call = spawnCalls.find((c) => c.cmd === 'npx');
      expect(call).toBeDefined();
      expect((call!.opts as { detached?: boolean }).detached).toBe(process.platform !== 'win32');

      stopPreviewProcess(proc, 'SIGTERM');
      if (process.platform === 'win32') {
        expect(childKills).toContainEqual({ pid: proc.pid, signal: 'SIGTERM' });
      } else {
        expect(killSpy).toHaveBeenCalledWith(-proc.pid, 'SIGTERM');
      }
    } finally {
      killSpy.mockRestore();
      delete process.env.SANDBOX_ENABLED;
    }
  });
});

describe('wallet-account project folders (x402:0x… owners)', () => {
  // Production 2026-10-05: `-v <…/x402:0x…/app>:/build` split on the id's
  // colon and every dependency install died with `invalid mode: /build`.
  const WALLET = 'x402:0xfc14c71745859356d23989282fbd24d9fc61c34b';

  async function walletProjectDir(owner: string) {
    const os = await import('os');
    const fs = await import('fs/promises');
    const path = await import('path');
    const dir = path.join(os.tmpdir(), `wallet-mount-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, owner, 'coin-flip');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' } }));
    return dir;
  }

  const hostPart = (args: string[]) => args[args.indexOf('-v') + 1].slice(0, -':/build'.length);

  it('build install mounts the userDirName folder with no colon in the host part', async () => {
    const { userDirName } = await import('../lib/projectPaths.js');
    const dir = await walletProjectDir(userDirName(WALLET));
    const { buildProject } = await import('../services/buildSandbox.js');
    void buildProject(dir, { sessionId: 'wallet-build' });
    for (let i = 0; i < 20 && !spawnCalls.some((c) => c.cmd === 'docker'); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const dockerCall = spawnCalls.find((c) => c.cmd === 'docker' && c.args.includes('run'));
    expect(dockerCall).toBeDefined();
    expect(hostPart(dockerCall!.args)).toBe(dir);
    expect(hostPart(dockerCall!.args)).not.toContain(':');
  });

  it('build refuses a raw colon path with a clear error instead of spawning docker', async () => {
    const dir = await walletProjectDir(WALLET);
    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(dir, { sessionId: 'wallet-legacy' });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Refusing to mount/);
    expect(spawnCalls.some((c) => c.cmd === 'docker' && c.args.includes('run'))).toBe(false);
  });

  it('preview mounts the userDirName folder and refuses a raw colon path', async () => {
    const { userDirName } = await import('../lib/projectPaths.js');
    const { startPreviewServer } = await import('../services/previewSandbox.js');
    const safeDir = await walletProjectDir(userDirName(WALLET));
    await startPreviewServer({ projectId: 'wallet-prev-1', projectDir: safeDir, port: 9101, kind: 'node', entryFile: 'server.js' });
    const dockerCall = spawnCalls.find((c) => c.cmd === 'docker' && c.args.includes('run'));
    expect(hostPart(dockerCall!.args)).toBe(safeDir);
    expect(hostPart(dockerCall!.args)).not.toContain(':');

    const legacyDir = await walletProjectDir(WALLET);
    await expect(startPreviewServer({ projectId: 'wallet-prev-2', projectDir: legacyDir, port: 9102, kind: 'node', entryFile: 'server.js' }))
      .rejects.toThrow(/Refusing to mount/);
  });
});
