import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DAY_MS,
  DIGEST_LOCK_TTL_SECONDS,
  EMBED_LIMITS,
  WEEK_MS,
  buildDigest,
  digestLockKey,
  digestWindows,
  embedLength,
  formatDigestEmbed,
  isOpsDigestEnabled,
  nextDigestRunAt,
  parseDigestCron,
  parseUsdPrice,
  redisDigestLock,
  runOpsDigest,
  startOpsDigestScheduler,
  stopOpsDigestScheduler,
  summarizeHealth,
  // @ts-expect-error — plain JS module
} from '../services/opsDigest.js';
import { createFakeRedis } from './helpers/fakeRedis.js';

// Monday 2026-11-02 09:00:00 UTC — the scheduled fire time.
const MONDAY_9 = Date.UTC(2026, 10, 2, 9, 0, 0);

function week(over: Record<string, unknown> = {}) {
  return {
    truncated: false,
    payments: { count: 0, credits: 0, distinctPayers: 0 },
    builds: { started: 0, completed: 0, failed: 0, cancelled: 0, medianDurationMs: null, topFailures: [] },
    publishes: { count: 0, ready: 0, error: 0, distinctProjects: 0, rollbacks: 0, unpublishes: 0 },
    accounts: { apiKeysCreated: 0, walletAccounts: 0 },
    ...over,
  };
}

const busyWeek = week({
  payments: { count: 4, credits: 800, distinctPayers: 3 },
  builds: { started: 20, completed: 15, failed: 4, cancelled: 1, medianDurationMs: 95_400, topFailures: [{ code: 'qa_failed', count: 3 }, { code: 'rolled_back', count: 1 }] },
  publishes: { count: 6, ready: 5, error: 1, distinctProjects: 4, rollbacks: 1, unpublishes: 2 },
  accounts: { apiKeysCreated: 5, walletAccounts: 2 },
});
const quietWeek = week({ payments: { count: 1, credits: 200, distinctPayers: 1 }, builds: { ...week().builds, started: 3, completed: 3, medianDurationMs: 40_000 } });

/** Roll-up stub keyed by window start so the two calls get different weeks. */
function weeksByStart(map: Record<number, unknown>) {
  const calls: Array<{ start: number; end: number }> = [];
  const queryWeek = async (window: { start: number; end: number }) => {
    calls.push(window);
    const found = map[window.start];
    return found === undefined ? week() : found === null ? null : { ...(found as object), window };
  };
  return { queryWeek, calls };
}

const testEnv = { X402_PRICE_USD: '$1.00', APP_VERSION: 'abc1234', DISCORD_ALERTS_WEBHOOK_URL: 'https://discord.test/hook' };

afterEach(() => stopOpsDigestScheduler());

describe('windows and schedule', () => {
  it('covers the seven full UTC days before today and the seven before those', () => {
    const { current, previous } = digestWindows(MONDAY_9);
    expect(current.end).toBe(Date.UTC(2026, 10, 2));
    expect(current.start).toBe(Date.UTC(2026, 9, 26));
    expect(previous).toEqual({ start: current.start - WEEK_MS, end: current.start });
    expect(digestLockKey(current)).toBe('ops-digest:sent:2026-11-02');
  });

  it('defaults to Monday 09:00 UTC and finds the next match after now', () => {
    const schedule = parseDigestCron();
    expect(schedule).toEqual({ minute: 0, hour: 9, dow: 1 });
    expect(nextDigestRunAt(MONDAY_9 - 1, schedule)).toBe(MONDAY_9);
    expect(nextDigestRunAt(MONDAY_9, schedule)).toBe(MONDAY_9 + WEEK_MS);
    expect(nextDigestRunAt(Date.UTC(2026, 10, 5, 12), schedule)).toBe(MONDAY_9 + WEEK_MS);
    expect(nextDigestRunAt(MONDAY_9, parseDigestCron('30 6 * * *'))).toBe(Date.UTC(2026, 10, 3, 6, 30));
  });

  it('rejects cron lines outside the minute/hour/weekday subset', () => {
    expect(() => parseDigestCron('0 9 * *')).toThrow(/five fields/);
    expect(() => parseDigestCron('0 9 1 * 1')).toThrow(/day-of-month/);
    expect(() => parseDigestCron('*/5 9 * * 1')).toThrow(/minute/);
    expect(() => parseDigestCron('0 25 * * 1')).toThrow(/hour/);
  });

  it('is on when the webhook is set unless OPS_DIGEST_ENABLED says otherwise', () => {
    expect(isOpsDigestEnabled({ DISCORD_ALERTS_WEBHOOK_URL: 'x' })).toBe(true);
    expect(isOpsDigestEnabled({})).toBe(false);
    expect(isOpsDigestEnabled({ DISCORD_ALERTS_WEBHOOK_URL: 'x', OPS_DIGEST_ENABLED: false })).toBe(false);
    expect(isOpsDigestEnabled({ OPS_DIGEST_ENABLED: true })).toBe(true);
  });
});

describe('buildDigest', () => {
  it('queries the current and previous week and prices x402 payments at the configured rate', async () => {
    const { current, previous } = digestWindows(MONDAY_9);
    const { queryWeek, calls } = weeksByStart({ [current.start]: busyWeek, [previous.start]: quietWeek });
    const digest = await buildDigest({ now: MONDAY_9, queryWeek, env: testEnv, health: async () => summarizeHealth('ok', { disk: { status: 'ok', usedPercent: 41 } }) });
    expect(calls).toEqual([current, previous]);
    expect(digest.current.payments).toEqual({ count: 4, credits: 800, distinctPayers: 3, usd: 4 });
    expect(digest.previous.payments.usd).toBe(1);
    expect(digest.release.sha).toBe('abc1234');
    expect(digest.health).toEqual({ status: 'ok', summary: 'convex unknown · llm unknown · buildQueue unknown · disk ok 41%' });
  });

  it('leaves USD unknown when the price is not a plain dollar amount, and survives a failed health probe', async () => {
    const { queryWeek } = weeksByStart({});
    const digest = await buildDigest({ now: MONDAY_9, queryWeek, env: { X402_PRICE_USD: '1 USDC' }, health: async () => { throw new Error('probe down'); } });
    expect(parseUsdPrice('$2.50')).toBe(2.5);
    expect(parseUsdPrice('1 USDC')).toBeNull();
    expect(digest.current.payments.usd).toBeNull();
    expect(digest.health).toBeNull();
  });

  it('fails loudly when the roll-up is unavailable instead of posting zeros', async () => {
    const { current } = digestWindows(MONDAY_9);
    const { queryWeek } = weeksByStart({ [current.start]: null });
    await expect(buildDigest({ now: MONDAY_9, queryWeek, env: testEnv })).rejects.toThrow(/unavailable/);
  });
});

describe('formatDigestEmbed', () => {
  async function digestFor(current: unknown, previous: unknown, extra: Record<string, unknown> = {}) {
    const w = digestWindows(MONDAY_9);
    const { queryWeek } = weeksByStart({ [w.current.start]: current, [w.previous.start]: previous });
    return buildDigest({ now: MONDAY_9, queryWeek, env: testEnv, ...extra });
  }

  it('renders plain numbers with the week before in brackets', async () => {
    const embed = formatDigestEmbed(await digestFor(busyWeek, quietWeek, { health: async () => summarizeHealth('degraded', { llm: { status: 'down' } }) }));
    expect(embed.title).toBe('Codebase weekly');
    expect(embed.description).toBe('2026-10-26 to 2026-11-01 (UTC); week before in brackets');
    const byName = Object.fromEntries(embed.fields.map((f: any) => [f.name, f.value]));
    expect(byName['Agent payments (x402)']).toContain('Payments: 4 [1]');
    expect(byName['Agent payments (x402)']).toContain('USD: $4.00 [$1.00] at current price');
    expect(byName['Builds']).toContain('Median duration: 95s [40s]');
    expect(byName['Builds']).toContain('Top failures: qa_failed 3, rolled_back 1');
    expect(byName['Publishes']).toContain('Ready / error: 5 [0] / 1 [0]');
    expect(byName['Accounts']).toContain('New wallet accounts: 2 [0]');
    expect(byName['Health now: degraded']).toContain('llm down');
    expect(byName['Release']).toContain('abc1234');
    expect(embed.color).toBe('yellow');
    expect(JSON.stringify(embed)).not.toMatch(/:[a-z_]+:/); // no emoji shortcodes
  });

  it('shows dashes for an empty week and no failures', async () => {
    const embed = formatDigestEmbed(await digestFor(week(), week()));
    const builds = embed.fields.find((f: any) => f.name === 'Builds').value;
    expect(builds).toContain('Median duration: – [–]');
    expect(builds).toContain('Top failures: none');
    expect(embed.fields.some((f: any) => f.name === 'Note')).toBe(false);
  });

  it('stays inside Discord limits even with hostile failure codes and flags capped weeks', async () => {
    const hostile = week({ truncated: true, builds: { ...week().builds, failed: 3, topFailures: [{ code: 'x'.repeat(2000), count: 3 }] } });
    const embed = formatDigestEmbed(await digestFor(hostile, week()));
    for (const field of embed.fields) {
      expect(field.name.length).toBeLessThanOrEqual(EMBED_LIMITS.fieldName);
      expect(field.value.length).toBeLessThanOrEqual(EMBED_LIMITS.fieldValue);
    }
    expect(embed.fields.length).toBeLessThanOrEqual(EMBED_LIMITS.fields);
    expect(embedLength(embed)).toBeLessThanOrEqual(EMBED_LIMITS.total);
    expect(embed.fields.at(-1).name).toBe('Note');
  });
});

describe('runOpsDigest', () => {
  const { current, previous } = digestWindows(MONDAY_9);
  const deps = () => {
    const { queryWeek } = weeksByStart({ [current.start]: busyWeek, [previous.start]: quietWeek });
    const post = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    return { queryWeek, post, health: async () => null, env: testEnv, now: MONDAY_9 };
  };

  it('dry-run builds the payload without touching the lock or Discord', async () => {
    const d = deps();
    const lock = { acquire: vi.fn(), release: vi.fn() };
    const result = await runOpsDigest({ ...d, mode: 'dry-run', lock });
    expect(result.sent).toBe(false);
    expect(result.embed.title).toBe('Codebase weekly');
    expect(result.lockKey).toBe('ops-digest:sent:2026-11-02');
    expect(lock.acquire).not.toHaveBeenCalled();
    expect(d.post).not.toHaveBeenCalled();
  });

  it('only the instance that wins the lock posts; a second instance stays quiet', async () => {
    const redis = createFakeRedis();
    const lock = redisDigestLock(async () => redis);
    const first = deps();
    const second = deps();
    expect(await runOpsDigest({ ...first, mode: 'send', lock })).toMatchObject({ sent: true });
    expect(await runOpsDigest({ ...second, mode: 'send', lock })).toMatchObject({ sent: false, reason: 'already-sent' });
    expect(first.post).toHaveBeenCalledTimes(1);
    expect(second.post).not.toHaveBeenCalled();
    expect(redis.ttls.get('ops-digest:sent:2026-11-02')).toBe(DIGEST_LOCK_TTL_SECONDS);
  });

  it('releases the lock when Discord rejects the post so a retry can send', async () => {
    const redis = createFakeRedis();
    const lock = redisDigestLock(async () => redis);
    const failing = deps();
    failing.post.mockResolvedValue({ ok: false, status: 429, reason: 'http-429' });
    expect(await runOpsDigest({ ...failing, mode: 'send', lock })).toMatchObject({ sent: false, reason: 'http-429' });
    expect(redis.values.has('ops-digest:sent:2026-11-02')).toBe(false);
    expect(await runOpsDigest({ ...deps(), mode: 'send', lock })).toMatchObject({ sent: true });
  });

  it('fails closed when the lock store is unreachable, and --force bypasses the lock', async () => {
    const d = deps();
    const lock = { acquire: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')), release: vi.fn() };
    expect(await runOpsDigest({ ...d, mode: 'send', lock })).toMatchObject({ sent: false, reason: 'lock-unavailable' });
    expect(d.post).not.toHaveBeenCalled();
    expect(await runOpsDigest({ ...d, mode: 'send', lock, force: true })).toMatchObject({ sent: true });
    expect(lock.acquire).toHaveBeenCalledTimes(1);
  });
});

describe('startOpsDigestScheduler', () => {
  it('arms a timer for the next Monday 09:00 UTC, runs in send mode, then re-arms', async () => {
    let clock = MONDAY_9 - 2 * DAY_MS;
    const timers: Array<{ fn: () => Promise<void>; delay: number }> = [];
    const setTimeoutFn = vi.fn((fn: any, delay: number) => { timers.push({ fn, delay }); return { unref: vi.fn() }; });
    const clearTimeoutFn = vi.fn();
    const run = vi.fn().mockResolvedValue({ sent: true });

    const handle = startOpsDigestScheduler({ now: () => clock, run, setTimeoutFn, clearTimeoutFn });
    expect(timers).toHaveLength(1);
    expect(timers[0].delay).toBe(2 * DAY_MS);

    clock = MONDAY_9;
    await timers[0].fn();
    expect(run).toHaveBeenCalledWith({ mode: 'send', now: MONDAY_9 });
    expect(timers).toHaveLength(2);
    expect(timers[1].delay).toBe(WEEK_MS);

    // A second start while armed does not double-schedule.
    startOpsDigestScheduler({ now: () => clock, run, setTimeoutFn, clearTimeoutFn });
    expect(timers).toHaveLength(2);

    handle.stop();
    expect(clearTimeoutFn).toHaveBeenCalled();
    run.mockRejectedValueOnce(new Error('boom'));
    await timers[1].fn(); // a failing run neither throws nor re-arms after stop
    expect(timers).toHaveLength(2);
  });

  it('honours OPS_DIGEST_CRON', () => {
    const timers: number[] = [];
    startOpsDigestScheduler({ now: () => MONDAY_9, cron: '15 10 * * *', run: vi.fn(), setTimeoutFn: (_fn: any, delay: number) => { timers.push(delay); return {}; }, clearTimeoutFn: vi.fn() });
    expect(timers).toEqual([75 * 60_000]);
  });
});
