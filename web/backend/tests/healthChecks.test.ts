import { describe, it, expect, vi } from 'vitest';
import { checkConvex, checkDisk, checkLlm, aggregateStatus, opsAlertsForChecks, runHealthChecks, __resetHealthAlertState } from '../lib/healthChecks.js';

describe('checkConvex', () => {
  it('returns ok when availability reports available', async () => {
    const result = await checkConvex({
      availabilityFn: async () => ({ available: true, latencyMs: 42, cached: false }),
    });
    expect(result.status).toBe('ok');
    expect(result.latencyMs).toBe(42);
    expect(result.reason).toBeNull();
  });

  it('returns down when availability reports unavailable', async () => {
    const result = await checkConvex({
      availabilityFn: async () => ({ available: false, reason: 'no client' }),
    });
    expect(result.status).toBe('down');
    expect(result.reason).toBe('no client');
  });

  it('returns down when availability throws', async () => {
    const result = await checkConvex({
      availabilityFn: async () => { throw new Error('boom'); },
    });
    expect(result.status).toBe('down');
    expect(result.reason).toBe('boom');
  });
});

describe('checkLlm', () => {
  const stubEnv = (key: string) => {
    const prev = process.env[key];
    process.env[key] = 'test-key';
    return () => { if (prev === undefined) delete process.env[key]; else process.env[key] = prev; };
  };

  it('returns ok on HTTP 200 from probe', async () => {
    const restore = stubEnv('ANTHROPIC_API_KEY');
    try {
      const fetchFn = vi.fn(async () => ({ ok: true, status: 200 }));
      const result = await checkLlm({ fetchFn: fetchFn as any, timeoutMs: 1000 });
      expect(result.status).toBe('ok');
      expect(result.httpStatus).toBe(200);
      expect(fetchFn).toHaveBeenCalledOnce();
    } finally { restore(); }
  });

  it('returns down when provider authentication fails', async () => {
    const restore = stubEnv('ANTHROPIC_API_KEY');
    try {
      const fetchFn = vi.fn(async () => ({ ok: false, status: 401 }));
      const result = await checkLlm({ fetchFn: fetchFn as any, timeoutMs: 1000 });
      expect(result.status).toBe('down');
      expect(result.httpStatus).toBe(401);
      expect(result.reason).toContain('authentication failed');
    } finally { restore(); }
  });

  it('returns down on 500', async () => {
    const restore = stubEnv('ANTHROPIC_API_KEY');
    try {
      const fetchFn = vi.fn(async () => ({ ok: false, status: 500 }));
      const result = await checkLlm({ fetchFn: fetchFn as any, timeoutMs: 1000 });
      expect(result.status).toBe('down');
      expect(result.reason).toContain('500');
    } finally { restore(); }
  });

  it('continues to another configured provider when the first probe fails', async () => {
    const fetchFn = vi.fn(async (url: string) => (
      url.includes('first.invalid')
        ? { ok: false, status: 404 }
        : { ok: true, status: 200 }
    ));

    const result = await checkLlm({
      fetchFn: fetchFn as any,
      timeoutMs: 1000,
      providers: {
        first: { apiKey: 'first-key', baseUrl: 'https://first.invalid/v1' },
        second: { apiKey: 'second-key', baseUrl: 'https://second.invalid/v1' },
      } as any,
    });

    expect(result.status).toBe('ok');
    expect(result.provider).toBe('second');
    expect(result.checkedProviders).toBe(2);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('respects timeout — aborts and returns down', async () => {
    const restore = stubEnv('ANTHROPIC_API_KEY');
    try {
      const fetchFn = vi.fn((_url: string, opts: any) => new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          const err = new Error('aborted'); err.name = 'AbortError'; reject(err);
        });
      }));
      const start = Date.now();
      const result = await checkLlm({ fetchFn: fetchFn as any, timeoutMs: 50 });
      const elapsed = Date.now() - start;
      expect(result.status).toBe('down');
      expect(result.reason).toMatch(/timeout/);
      expect(elapsed).toBeLessThan(1000); // far under 3s cap, even on loaded CI
    } finally { restore(); }
  });

  it('returns down when no provider is configured', async () => {
    // Pass empty providers map so registry finds nothing.
    const result = await checkLlm({ providers: {} as any });
    expect(result.status).toBe('down');
    expect(result.provider).toBeNull();
    expect(result.reason).toMatch(/no provider/);
  });
});

describe('aggregateStatus', () => {
  it('ok when both ok', () => {
    expect(aggregateStatus({ convex: { status: 'ok' }, llm: { status: 'ok' } } as any)).toBe('ok');
  });
  it('degraded when only llm down', () => {
    expect(aggregateStatus({ convex: { status: 'ok' }, llm: { status: 'down' } } as any)).toBe('degraded');
  });
  it('down when convex down (even if llm ok)', () => {
    expect(aggregateStatus({ convex: { status: 'down' }, llm: { status: 'ok' } } as any)).toBe('down');
  });
  it('down when both down (convex wins)', () => {
    expect(aggregateStatus({ convex: { status: 'down' }, llm: { status: 'down' } } as any)).toBe('down');
  });
});

describe('checkDisk (launch T1.7)', () => {
  const statfsFor = (total: number, avail: number) => async () => ({ bsize: 1, blocks: total, bavail: avail } as any);

  it('reports the generated-projects volume with used percent', async () => {
    const result = await checkDisk({ path: '/data/generated-projects', statfsFn: statfsFor(1000, 600) });
    expect(result).toMatchObject({ status: 'ok', path: '/data/generated-projects', totalBytes: 1000, freeBytes: 600, usedPercent: 40 });
  });

  it('degrades at 85% and goes down at 95% with a playbook', async () => {
    const warn = await checkDisk({ statfsFn: statfsFor(1000, 140) });
    expect(warn.status).toBe('degraded');
    expect(warn.alerts?.[0]).toMatchObject({ code: 'disk-high' });
    const crit = await checkDisk({ statfsFn: statfsFor(1000, 40) });
    expect(crit.status).toBe('down');
    expect(crit.alerts?.[0]).toMatchObject({ code: 'disk-critical' });
    expect(crit.alerts?.[0].playbook).toMatch(/archive-idle-generated-projects/);
  });

  it('never fails the whole health check when the volume cannot be read', async () => {
    const result = await checkDisk({ statfsFn: async () => { throw new Error('ENOENT'); } });
    expect(result).toMatchObject({ status: 'unknown', reason: 'ENOENT' });
    expect(aggregateStatus({ convex: { status: 'ok' }, disk: result } as any)).toBe('ok');
  });

  it('a full disk degrades the service; it does not report down for the build path', () => {
    expect(aggregateStatus({ convex: { status: 'ok' }, disk: { status: 'down' } } as any)).toBe('degraded');
    expect(aggregateStatus({ convex: { status: 'ok' }, disk: { status: 'degraded' } } as any)).toBe('degraded');
  });
});

describe('runHealthChecks integration', () => {
  it('returns status + checks shape', async () => {
    // Disable LLM probe by passing empty providers; convex check exercised too.
    const result = await runHealthChecks({
      convex: { availabilityFn: async () => ({ available: true, latencyMs: 5 }) } as any,
      llm: { providers: {} } as any,
      buildQueue: {
        statsFn: async () => ({ active: 0, waiting: 0, failed: 0, workerErrors: 0, failedSmokeTests: 0 }),
      } as any,
      disk: { statfsFn: async () => ({ bsize: 1, blocks: 100, bavail: 90 }) } as any,
    });
    expect(result.checks.disk.status).toBe('ok');
    expect(result.checks.convex.status).toBe('ok');
    expect(result.checks.llm.status).toBe('down');
    expect(result.status).toBe('degraded');
  });
});

describe('operational alerting from health checks (launch T1.6)', () => {
  const okDeps = {
    convex: { availabilityFn: async () => ({ available: true, latencyMs: 5 }) } as any,
    llm: { providers: {} } as any, // probe disabled → llm 'down' with a reason
    buildQueue: { statsFn: async () => ({ active: 0, waiting: 0, failed: 0, workerErrors: 0, failedSmokeTests: 0 }) } as any,
  };

  it('turns structured check alerts into coded ops alerts and generic failures into <check>-down', () => {
    const alerts = opsAlertsForChecks({
      convex: { status: 'down', reason: 'ECONNREFUSED' },
      disk: { status: 'degraded', alerts: [{ code: 'disk-high', message: 'Project volume 88% full', playbook: 'archive' }] },
      buildQueue: { status: 'ok' },
      llm: { status: 'unknown' },
    });
    expect(alerts).toEqual([
      expect.objectContaining({ code: 'convex-down', severity: 'critical', message: 'ECONNREFUSED' }),
      expect.objectContaining({ code: 'disk-high', severity: 'warning', title: 'Project volume 88% full', playbook: 'archive' }),
    ]);
  });

  it('pages each failing code once and posts recovery when it clears', async () => {
    __resetHealthAlertState();
    const notifyOps = vi.fn().mockResolvedValue({ sent: true });
    const resolveOps = vi.fn().mockResolvedValue({ sent: true });
    let free = 5;
    const disk = { statfsFn: async () => ({ bsize: 1, blocks: 100, bavail: free }) } as any;

    await runHealthChecks({ ...okDeps, disk, notifyOps, resolveOps });
    expect(notifyOps).toHaveBeenCalledWith(expect.objectContaining({ code: 'disk-critical', severity: 'critical' }));
    expect(notifyOps).toHaveBeenCalledWith(expect.objectContaining({ code: 'llm-down' }));
    expect(resolveOps).not.toHaveBeenCalled();

    free = 90; // disk recovers, llm still down
    await runHealthChecks({ ...okDeps, disk, notifyOps, resolveOps });
    expect(resolveOps).toHaveBeenCalledWith('disk-critical');
    expect(resolveOps).not.toHaveBeenCalledWith('llm-down');
  });
});
