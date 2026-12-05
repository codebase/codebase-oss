import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  checkBuildOutcomes,
  createBuildOutcomeTracker,
  recordBuildOutcome,
  resetBuildOutcomes,
  // @ts-expect-error — plain JS module
} from '../lib/buildOutcomes.js';
// @ts-expect-error — plain JS module
import { opsAlertsForChecks, aggregateStatus } from '../lib/healthChecks.js';

const thresholds = { windowBuilds: 10, windowMs: 60_000, minBuilds: 4, failureRate: 0.5 };

function trackerAt(clock: { t: number }) {
  return createBuildOutcomeTracker({ now: () => clock.t });
}

beforeEach(() => resetBuildOutcomes());

describe('checkBuildOutcomes', () => {
  it('stays ok below the minimum sample size even if every build failed', () => {
    const tracker = trackerAt({ t: 0 });
    for (let i = 0; i < 3; i++) tracker.record({ status: 'failed', reason: 'boom' });
    expect(checkBuildOutcomes({ tracker, thresholds }).status).toBe('ok');
  });

  it('raises build_failure_rate_elevated with top reasons once the rate crosses the threshold', () => {
    const tracker = trackerAt({ t: 0 });
    tracker.record({ status: 'completed' });
    tracker.record({ status: 'completed' });
    tracker.record({ status: 'failed', reason: 'provider 529' });
    tracker.record({ status: 'failed', reason: 'provider 529' });
    tracker.record({ status: 'failed', reason: 'install failed' });
    const check = checkBuildOutcomes({ tracker, thresholds });
    expect(check.status).toBe('degraded');
    expect(check.failed).toBe(3);
    expect(check.alerts[0]).toMatchObject({ code: 'build_failure_rate_elevated', severity: 'warning' });
    expect(check.alerts[0].message).toContain('provider 529 (2)');
  });

  it('ignores cancellations and outcomes outside the time window', () => {
    const clock = { t: 0 };
    const tracker = trackerAt(clock);
    for (let i = 0; i < 5; i++) tracker.record({ status: 'failed', reason: 'old' });
    clock.t = 120_000;
    for (let i = 0; i < 4; i++) tracker.record({ status: 'completed' });
    for (let i = 0; i < 5; i++) tracker.record({ status: 'cancelled' });
    const check = checkBuildOutcomes({ tracker, thresholds });
    expect(check).toMatchObject({ status: 'ok', failed: 0, completed: 4, cancelled: 5 });
  });

  it('is critical at a very high failure rate and flows through health aggregation', () => {
    const tracker = trackerAt({ t: 0 });
    for (let i = 0; i < 5; i++) tracker.record({ status: 'failed', reason: 'x' });
    const check = checkBuildOutcomes({ tracker, thresholds });
    expect(check.status).toBe('down');
    expect(aggregateStatus({ convex: { status: 'ok' }, buildOutcomes: check })).toBe('degraded');
    expect(opsAlertsForChecks({ buildOutcomes: check })).toEqual([
      expect.objectContaining({ code: 'build_failure_rate_elevated', severity: 'critical' }),
    ]);
  });
});

describe('recordBuildOutcome', () => {
  it('pages once the window turns bad and posts a recovery when it clears', async () => {
    const tracker = trackerAt({ t: 0 });
    const notify = vi.fn().mockResolvedValue({ sent: true });
    const resolve = vi.fn().mockResolvedValue({ sent: true });
    const opts = { tracker, thresholds: { ...thresholds, windowBuilds: 4 }, notify, resolve };

    await recordBuildOutcome({ status: 'completed' }, opts);
    await recordBuildOutcome({ status: 'failed', reason: 'a' }, opts);
    await recordBuildOutcome({ status: 'failed', reason: 'a' }, opts);
    expect(notify).not.toHaveBeenCalled();
    await recordBuildOutcome({ status: 'failed', reason: 'a' }, opts);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ code: 'build_failure_rate_elevated' }));

    for (let i = 0; i < 4; i++) await recordBuildOutcome({ status: 'completed' }, opts);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith('build_failure_rate_elevated', expect.any(Object));
  });

  it('never throws when alert delivery fails', async () => {
    const tracker = trackerAt({ t: 0 });
    const notify = vi.fn().mockRejectedValue(new Error('discord down'));
    const opts = { tracker, thresholds, notify };
    for (let i = 0; i < 5; i++) {
      await expect(recordBuildOutcome({ status: 'failed' }, opts)).resolves.toBeUndefined();
    }
  });
});
