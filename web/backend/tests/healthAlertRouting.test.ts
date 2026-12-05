/**
 * Health alert routing — Q-29 Sentry integration
 *
 * Pins the de-dup contract: a 'degraded' or 'down' status pages Sentry
 * once, repeats during the same outage are silent, and recovery emits a
 * single 'recovered' message.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const captureMessage = vi.fn();

vi.mock('../lib/sentry.js', () => ({
  initSentry: vi.fn(async () => {}),
  sentryRequestMiddleware: (_r: unknown, _s: unknown, next: () => void) => next(),
  sentryErrorHandler: () => (err: unknown, _r: unknown, _s: unknown, next: (e: unknown) => void) => next(err),
  captureError: vi.fn(),
  captureMessage,
}));

// Import after the mock so the module uses the stub.
const healthMod = await import('../lib/healthChecks.js');
const { runHealthChecks, __resetHealthAlertState } = healthMod as unknown as {
  runHealthChecks: (deps?: object) => Promise<{ status: string; checks: object }>;
  __resetHealthAlertState: () => void;
};

function fakeConvex(ok: boolean) {
  return { availabilityFn: async () => ({ available: ok, latencyMs: 1, cached: false, reason: ok ? null : 'boom' }) };
}

function fakeLlm(ok: boolean) {
  return {
    fetchFn: async () => ({ ok, status: ok ? 200 : 500 }),
    providers: { fake: { baseUrl: 'https://example.invalid', apiKey: 'k' } },
  };
}

function healthDeps(convexOk: boolean, llmOk: boolean) {
  return {
    convex: fakeConvex(convexOk),
    llm: fakeLlm(llmOk),
    buildQueue: { statsFn: async () => ({ active: 0, waiting: 0, failed: 0, workerErrors: 0, failedSmokeTests: 0 }) },
    disk: { path: '/synthetic-projects', statfsFn: async () => ({ blocks: 100, bavail: 50, bsize: 4096 }) },
    buildOutcomes: { tracker: { recent: () => [] } },
    notifyOps: async () => {},
    resolveOps: async () => {},
  };
}

// Stub the provider registry lookups the module uses internally.
vi.mock('../providers/registry.js', () => ({
  PROVIDERS: { fake: { baseUrl: 'https://example.invalid' } },
  getProviderBaseUrl: () => 'https://example.invalid',
  getProviderApiKey: () => 'k',
}));

beforeEach(() => {
  captureMessage.mockClear();
  __resetHealthAlertState();
});

describe('runHealthChecks — alert routing', () => {
  it('pages Sentry once when status first goes down', async () => {
    await runHealthChecks(healthDeps(false, true));
    expect(captureMessage).toHaveBeenCalledTimes(1);
    const [msg, level, ctx] = captureMessage.mock.calls[0];
    expect(msg).toBe('Health check down');
    expect(level).toBe('error');
    expect(ctx).toMatchObject({ health_status: 'down', convex_status: 'down' });
  });

  it('pages Sentry once with warning level for degraded', async () => {
    await runHealthChecks(healthDeps(true, false));
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage.mock.calls[0][1]).toBe('warning');
  });

  it('does not page again while status stays bad', async () => {
    await runHealthChecks(healthDeps(false, true));
    await runHealthChecks(healthDeps(false, true));
    await runHealthChecks(healthDeps(false, true));
    expect(captureMessage).toHaveBeenCalledTimes(1);
  });

  it('pages recovery when status returns to ok', async () => {
    await runHealthChecks(healthDeps(false, true));
    captureMessage.mockClear();
    await runHealthChecks(healthDeps(true, true));
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage.mock.calls[0][0]).toBe('Health check recovered');
  });

  it('does not page on steady-ok state', async () => {
    await runHealthChecks(healthDeps(true, true));
    await runHealthChecks(healthDeps(true, true));
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('still pages for explicitly unhealthy disk usage', async () => {
    await runHealthChecks({
      ...healthDeps(true, true),
      disk: { path: '/synthetic-projects', statfsFn: async () => ({ blocks: 100, bavail: 11, bsize: 4096 }) },
    });

    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage.mock.calls[0][2]).toMatchObject({
      health_status: 'degraded',
      disk_status: 'degraded',
      disk_used_percent: 89,
    });
  });

  it('pages degraded health when the build queue saturates', async () => {
    await runHealthChecks({
      ...healthDeps(true, true),
      buildQueue: {
        maxConcurrent: 5,
        thresholds: {
          waitSeconds: 120,
          activeRatio: 1,
          failedJobs: 5,
          workerErrors: 1,
          smokeFailures: 1,
        },
        statsFn: async () => ({ active: 5, waiting: 2, failed: 0, workerErrors: 0, failedSmokeTests: 0 }),
      },
    });

    expect(captureMessage).toHaveBeenCalledTimes(1);
    const [msg, level, ctx] = captureMessage.mock.calls[0];
    expect(msg).toBe('Health check degraded');
    expect(level).toBe('warning');
    expect(ctx).toMatchObject({
      build_queue_status: 'degraded',
      build_queue_alerts: 'queue_wait_saturated,active_builds_saturated',
    });
  });
});
