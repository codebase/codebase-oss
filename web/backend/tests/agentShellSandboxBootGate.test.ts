import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Derived exactly as backend/lib/env.js does, from a NODE_ENV we control here.
// The previous version of this suite mocked `isProd` directly, which made the
// central bug — an unset NODE_ENV reading as "not production" — unrepresentable.
const mocks = vi.hoisted(() => ({
  execSync: vi.fn(),
  nodeEnv: undefined as string | undefined,
  env: {
    SANDBOX_NETWORK: 'build-net',
    ALLOW_UNSANDBOXED_AGENT_SHELL: undefined as string | undefined,
  },
}));

vi.mock('child_process', () => ({
  execFileSync: vi.fn(),
  execSync: mocks.execSync,
  spawn: vi.fn(),
}));
vi.mock('../lib/env.js', () => ({
  env: mocks.env,
  get isProd() {
    return mocks.nodeEnv === 'production';
  },
  get isDev() {
    return mocks.nodeEnv === 'development';
  },
  get isTest() {
    return mocks.nodeEnv === 'test';
  },
}));
vi.mock('../services/buildSandbox.js', () => ({ DEFAULT_BUILD_IMAGE: 'codebase/build:test' }));

async function load() {
  vi.resetModules();
  return import('../agent/agentShellSandbox.js');
}

/**
 * Model a host: docker reachable or not, egress allowlist installed or not.
 * Docker being up says nothing about whether the iptables chain was ever
 * applied — that gap is bd code-t58w.
 */
function mockHost({ docker = true, egress = true } = {}) {
  mocks.execSync.mockImplementation((cmd: string) => {
    if (String(cmd).startsWith('docker ')) {
      if (!docker) throw new Error('Cannot connect to the Docker daemon');
      return '';
    }
    if (String(cmd) === 'iptables -S BUILD-NET-EGRESS') {
      if (!egress) throw new Error('No chain/target/match by that name');
      return [
        '-N BUILD-NET-EGRESS',
        '-A BUILD-NET-EGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT',
        '-A BUILD-NET-EGRESS -j REJECT --reject-with icmp-admin-prohibited',
      ].join('\n');
    }
    if (String(cmd) === 'iptables -S DOCKER-USER') {
      return egress
        ? '-N DOCKER-USER\n-A DOCKER-USER -i br-build-net -j BUILD-NET-EGRESS'
        : '-N DOCKER-USER';
    }
    return '';
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.nodeEnv = 'production';
  mocks.env.ALLOW_UNSANDBOXED_AGENT_SHELL = undefined;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('shell sandbox isolation gate (bd code-yk5s)', () => {
  it('enforces isolation when NODE_ENV is unset', async () => {
    // The original defect: a production host booted without NODE_ENV read as
    // "not production" and dropped to host exec. Safety must never be inferred
    // from an absent variable.
    mocks.nodeEnv = undefined;
    mocks.execSync.mockImplementation(() => {
      throw new Error('Cannot connect to the Docker daemon');
    });
    const { isolationWaived, assertShellSandboxAvailable } = await load();

    expect(isolationWaived()).toBe(false);
    expect(assertShellSandboxAvailable()).toMatchObject({ ok: false, enforced: true });
  });

  it('enforces isolation on an unrecognised NODE_ENV', async () => {
    mocks.nodeEnv = 'staging';
    mocks.execSync.mockImplementation(() => {
      throw new Error('no docker');
    });
    const { isolationWaived } = await load();

    expect(isolationWaived()).toBe(false);
  });

  it('passes production when docker, the network and the egress chain are all up', async () => {
    mockHost();
    const { assertShellSandboxAvailable } = await load();

    expect(assertShellSandboxAvailable()).toMatchObject({ ok: true, enforced: true });
  });

  it('uses the read-only sudo fallback when the runtime user cannot inspect iptables directly', async () => {
    mocks.execSync.mockImplementation((cmd: string) => {
      const command = String(cmd);
      if (command.startsWith('docker ')) return '';
      if (command.startsWith('iptables -S ')) throw new Error('Permission denied');
      if (command === 'sudo -n iptables -S BUILD-NET-EGRESS') {
        return '-N BUILD-NET-EGRESS\n-A BUILD-NET-EGRESS -j REJECT';
      }
      if (command === 'sudo -n iptables -S DOCKER-USER') {
        return '-N DOCKER-USER\n-A DOCKER-USER -i br-build-net -j BUILD-NET-EGRESS';
      }
      return '';
    });
    const { assertShellSandboxAvailable } = await load();

    expect(assertShellSandboxAvailable()).toMatchObject({ ok: true, enforced: true });
  });

  it('reports unavailable production isolation without demanding an exit', async () => {
    mocks.execSync.mockImplementation(() => {
      throw new Error('Cannot connect to the Docker daemon');
    });
    const { assertShellSandboxAvailable } = await load();

    const verdict = assertShellSandboxAvailable();
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('build-net');
  });

  it('waives only on an explicit dev declaration', async () => {
    mocks.nodeEnv = 'development';
    const { isolationWaived, assertShellSandboxAvailable } = await load();

    expect(isolationWaived()).toBe(true);
    expect(assertShellSandboxAvailable()).toMatchObject({
      ok: true,
      enforced: false,
      reason: 'declared-non-production',
    });
    expect(mocks.execSync).not.toHaveBeenCalled();
  });

  it('waives on a named opt-out even in production', async () => {
    mocks.env.ALLOW_UNSANDBOXED_AGENT_SHELL = 'true';
    const { assertShellSandboxAvailable } = await load();

    // Disabling isolation must be an affirmative, self-describing statement.
    expect(assertShellSandboxAvailable()).toMatchObject({
      ok: true,
      enforced: false,
      reason: 'explicitly-waived',
    });
  });

  it('re-probes docker after the cache TTL instead of bricking until restart', async () => {
    vi.useFakeTimers();
    mocks.execSync.mockImplementation(() => {
      throw new Error('transient');
    });
    const { assertShellSandboxAvailable } = await load();
    expect(assertShellSandboxAvailable().ok).toBe(false);

    mockHost();
    expect(assertShellSandboxAvailable().ok).toBe(false);

    vi.advanceTimersByTime(61_000);
    expect(assertShellSandboxAvailable().ok).toBe(true);
  });
});

describe('build-net egress verification (bd code-t58w)', () => {
  it('refuses production when the egress allowlist was never applied', async () => {
    // setup-build-net.sh creates the network without root but needs root for
    // the rules. Docker up + network present must not read as "sandboxed".
    mockHost({ egress: false });
    const { assertShellSandboxAvailable } = await load();

    const verdict = assertShellSandboxAvailable();
    expect(verdict).toMatchObject({ ok: false, enforced: true });
    expect(verdict.reason).toContain('BUILD-NET-EGRESS');
  });

  it('refuses when the chain exists but is not hooked into DOCKER-USER', async () => {
    // dockerd re-inserts its rules above FORWARD on restart, so a chain that
    // is defined but unhooked enforces nothing.
    mocks.execSync.mockImplementation((cmd: string) => {
      if (String(cmd).startsWith('docker ')) return '';
      if (String(cmd) === 'iptables -S BUILD-NET-EGRESS') {
        return '-N BUILD-NET-EGRESS\n-A BUILD-NET-EGRESS -j REJECT';
      }
      if (String(cmd) === 'iptables -S DOCKER-USER') return '-N DOCKER-USER';
      return '';
    });
    const { assertShellSandboxAvailable } = await load();

    expect(assertShellSandboxAvailable().ok).toBe(false);
  });

  it('refuses when the chain is declared but holds no rules', async () => {
    mocks.execSync.mockImplementation((cmd: string) => {
      if (String(cmd).startsWith('docker ')) return '';
      if (String(cmd) === 'iptables -S BUILD-NET-EGRESS') return '-N BUILD-NET-EGRESS';
      if (String(cmd) === 'iptables -S DOCKER-USER') {
        return '-N DOCKER-USER\n-A DOCKER-USER -i br-build-net -j BUILD-NET-EGRESS';
      }
      return '';
    });
    const { assertShellSandboxAvailable } = await load();

    expect(assertShellSandboxAvailable().ok).toBe(false);
  });

  it('does not require iptables where isolation is waived', async () => {
    // Dev hosts are frequently macOS, which has no iptables at all.
    mocks.nodeEnv = 'development';
    mockHost({ egress: false });
    const { assertShellSandboxAvailable } = await load();

    expect(assertShellSandboxAvailable()).toMatchObject({ ok: true, enforced: false });
  });
});
