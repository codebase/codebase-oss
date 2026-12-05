/**
 * Weekly ops digest — one Discord embed every Monday with last week's
 * numbers and the week before in brackets.
 *
 * Data comes from a single Convex roll-up (convex/opsDigest.ts) called for
 * two adjacent UTC weeks, plus the side-effect-free health probes and the
 * release tag. `runOpsDigest` is the one code path for both the scheduler and
 * `node scripts/ops-digest.mjs`: dry-run returns the payload, send posts it.
 *
 * Only one backend instance may post a given week. The guard is a Redis
 * SET NX keyed on the week, with a one-day TTL so a failed post can be
 * retried the same day by hand without re-posting a week that already went.
 */

import { env } from '../lib/env.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('OpsDigest');

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;
export const DEFAULT_DIGEST_CRON = '0 9 * * 1'; // Monday 09:00 UTC
export const DIGEST_LOCK_TTL_SECONDS = DAY_MS / 1000;
export const DIGEST_TITLE = 'Codebase weekly';

// Discord embed limits (https://discord.com/developers/docs/resources/message#embed-object-embed-limits).
export const EMBED_LIMITS = { title: 256, description: 4096, fields: 25, fieldName: 256, fieldValue: 1024, footer: 2048, total: 6000 };

// ─── Windows ──────────────────────────────────────────────────────────

const startOfUtcDay = (ms) => Math.floor(ms / DAY_MS) * DAY_MS;
const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The seven full UTC days before today, and the seven before those. */
export function digestWindows(now = Date.now()) {
  const end = startOfUtcDay(now);
  return {
    current: { start: end - WEEK_MS, end },
    previous: { start: end - 2 * WEEK_MS, end: end - WEEK_MS },
  };
}

export function digestLockKey(window) {
  return `ops-digest:sent:${isoDate(window.end)}`;
}

// ─── Schedule ─────────────────────────────────────────────────────────

/**
 * Minute, hour and weekday from a five-field cron line; the day-of-month and
 * month fields must be `*`. That is the whole vocabulary the digest needs
 * (OPS_DIGEST_CRON exists so staging can fire it on a weekday morning).
 */
export function parseDigestCron(expr = DEFAULT_DIGEST_CRON) {
  const parts = String(expr).trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`OPS_DIGEST_CRON needs five fields, got "${expr}"`);
  const [minute, hour, dom, month, dow] = parts;
  const num = (field, name, max) => {
    if (!/^\d{1,2}$/.test(field)) throw new Error(`OPS_DIGEST_CRON ${name} must be a number, got "${field}"`);
    const value = Number(field);
    if (value > max) throw new Error(`OPS_DIGEST_CRON ${name} out of range: ${value}`);
    return value;
  };
  if (dom !== '*' || month !== '*') throw new Error('OPS_DIGEST_CRON supports only "* *" for day-of-month and month');
  return { minute: num(minute, 'minute', 59), hour: num(hour, 'hour', 23), dow: dow === '*' ? null : num(dow, 'weekday', 6) % 7 };
}

/** Next instant strictly after `now` that matches the schedule (UTC). */
export function nextDigestRunAt(now, schedule = parseDigestCron()) {
  const today = startOfUtcDay(now);
  for (let day = 0; day <= 7; day++) {
    const at = today + day * DAY_MS + schedule.hour * 3_600_000 + schedule.minute * 60_000;
    if (at <= now) continue;
    if (schedule.dow !== null && new Date(at).getUTCDay() !== schedule.dow) continue;
    return at;
  }
  throw new Error('no digest run within the next week');
}

export function isOpsDigestEnabled(e = env) {
  if (e.OPS_DIGEST_ENABLED !== undefined) return e.OPS_DIGEST_ENABLED === true;
  return Boolean(e.DISCORD_ALERTS_WEBHOOK_URL);
}

// ─── Payload ──────────────────────────────────────────────────────────

/** "$1.00" -> 1; null when the configured price is not a plain USD amount. */
export function parseUsdPrice(price) {
  const match = /^\$?\s*(\d+(?:\.\d+)?)$/.exec(String(price ?? '').trim());
  return match ? Number(match[1]) : null;
}

export function summarizeHealth(status, checks = {}) {
  const parts = ['convex', 'llm', 'buildQueue', 'disk'].map((name) => {
    const check = checks[name] || {};
    const extra = name === 'disk' && typeof check.usedPercent === 'number' ? ` ${check.usedPercent}%` : '';
    return `${name} ${check.status || 'unknown'}${extra}`;
  });
  return { status, summary: parts.join(' · ') };
}

/**
 * Assemble the digest. `deps.queryWeek(window)` returns the Convex roll-up,
 * `deps.health()` the probe results; both are injected so tests and the
 * script share this exact path with the scheduler.
 */
export async function buildDigest({ now = Date.now(), queryWeek, health, env: e = env } = {}) {
  const windows = digestWindows(now);
  const [current, previous] = await Promise.all([queryWeek(windows.current), queryWeek(windows.previous)]);
  if (!current || !previous) throw new Error('ops digest: Convex roll-up unavailable');
  const price = parseUsdPrice(e.X402_PRICE_USD);
  const usd = (week) => (price === null ? null : week.payments.count * price);
  let healthResult = null;
  try {
    healthResult = health ? await health() : null;
  } catch (err) {
    log.warn('Health probe failed for digest', { error: err?.message });
  }
  return {
    generatedAt: new Date(now).toISOString(),
    windows,
    current: { ...current, payments: { ...current.payments, usd: usd(current) } },
    previous: { ...previous, payments: { ...previous.payments, usd: usd(previous) } },
    priceUsd: price,
    health: healthResult,
    release: { sha: e.APP_VERSION || null, name: process.env.npm_package_version || null },
  };
}

// ─── Embed ────────────────────────────────────────────────────────────

const clamp = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
const fmtInt = (n) => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n)) : '–');
const fmtUsd = (n) => (typeof n === 'number' && Number.isFinite(n) ? `$${n.toFixed(2)}` : '–');
const fmtMs = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? `${Math.round(ms / 1000)}s` : '–');
/** "12 [9]" — this week, week before in brackets. */
const pair = (fmt, now, before) => `${fmt(now)} [${fmt(before)}]`;

export function formatDigestEmbed(digest) {
  const { current: c, previous: p } = digest;
  const topFailures = c.builds.topFailures.length
    ? c.builds.topFailures.map((f) => `${f.code} ${f.count}`).join(', ')
    : 'none';
  const fields = [
    {
      name: 'Agent payments (x402)',
      value: [
        `Payments: ${pair(fmtInt, c.payments.count, p.payments.count)}`,
        `USD: ${pair(fmtUsd, c.payments.usd, p.payments.usd)}${digest.priceUsd === null ? '' : ' at current price'}`,
        `Payer wallets: ${pair(fmtInt, c.payments.distinctPayers, p.payments.distinctPayers)}`,
        `Credits granted: ${pair(fmtInt, c.payments.credits, p.payments.credits)}`,
      ].join('\n'),
    },
    {
      name: 'Builds',
      value: [
        `Started: ${pair(fmtInt, c.builds.started, p.builds.started)}`,
        `Completed: ${pair(fmtInt, c.builds.completed, p.builds.completed)}`,
        `Failed: ${pair(fmtInt, c.builds.failed, p.builds.failed)}`,
        `Cancelled: ${pair(fmtInt, c.builds.cancelled, p.builds.cancelled)}`,
        `Median duration: ${pair(fmtMs, c.builds.medianDurationMs, p.builds.medianDurationMs)}`,
        `Top failures: ${topFailures}`,
      ].join('\n'),
    },
    {
      name: 'Publishes',
      value: [
        `Deploys: ${pair(fmtInt, c.publishes.count, p.publishes.count)}`,
        `Ready / error: ${pair(fmtInt, c.publishes.ready, p.publishes.ready)} / ${pair(fmtInt, c.publishes.error, p.publishes.error)}`,
        `Projects: ${pair(fmtInt, c.publishes.distinctProjects, p.publishes.distinctProjects)}`,
        `Rollbacks: ${pair(fmtInt, c.publishes.rollbacks, p.publishes.rollbacks)}`,
        `Gallery unpublishes: ${pair(fmtInt, c.publishes.unpublishes, p.publishes.unpublishes)}`,
      ].join('\n'),
    },
    {
      name: 'Accounts',
      value: [
        `New API keys: ${pair(fmtInt, c.accounts.apiKeysCreated, p.accounts.apiKeysCreated)}`,
        `New wallet accounts: ${pair(fmtInt, c.accounts.walletAccounts, p.accounts.walletAccounts)}`,
      ].join('\n'),
    },
  ];
  if (digest.health) {
    fields.push({ name: `Health now: ${digest.health.status}`, value: digest.health.summary });
  }
  const releaseBits = [digest.release?.sha, digest.release?.name].filter(Boolean);
  if (releaseBits.length) fields.push({ name: 'Release', value: releaseBits.join(' · '), inline: true });
  if (c.truncated || p.truncated) {
    fields.push({ name: 'Note', value: 'Some counts hit the row cap and are partial.' });
  }

  const embed = {
    title: DIGEST_TITLE,
    description: `${isoDate(digest.windows.current.start)} to ${isoDate(digest.windows.current.end - 1)} (UTC); week before in brackets`,
    color: digest.health?.status === 'ok' || !digest.health ? 'blue' : digest.health.status === 'down' ? 'red' : 'yellow',
    fields: fields.slice(0, EMBED_LIMITS.fields).map((f) => ({
      name: clamp(f.name, EMBED_LIMITS.fieldName),
      value: clamp(f.value, EMBED_LIMITS.fieldValue),
      inline: f.inline === true,
    })),
    footer: `Codebase · generated ${digest.generatedAt}`,
  };
  embed.title = clamp(embed.title, EMBED_LIMITS.title);
  embed.description = clamp(embed.description, EMBED_LIMITS.description);
  embed.footer = clamp(embed.footer, EMBED_LIMITS.footer);
  if (embedLength(embed) > EMBED_LIMITS.total) {
    throw new Error(`ops digest embed exceeds ${EMBED_LIMITS.total} characters`);
  }
  return embed;
}

/** Characters Discord counts against the 6000 per-embed budget. */
export function embedLength(embed) {
  const fields = (embed.fields || []).reduce((n, f) => n + f.name.length + f.value.length, 0);
  return (embed.title || '').length + (embed.description || '').length + (embed.footer || '').length + fields;
}

// ─── Run ──────────────────────────────────────────────────────────────

async function defaultQueryWeek(window) {
  const { convexQuery } = await import('../lib/convexClient.js');
  const { internal } = await import('../../convex/_generated/api.js');
  return convexQuery(internal.opsDigest.weekly, window);
}

// The probes only — runHealthChecks also pages and mutates alert state.
async function defaultHealth() {
  const { checkConvex, checkLlm, checkDisk, aggregateStatus } = await import('../lib/healthChecks.js');
  const { checkBuildQueueHealth } = await import('../lib/buildQueue.js');
  const [convex, llm, buildQueue, disk] = await Promise.all([checkConvex(), checkLlm(), checkBuildQueueHealth(), checkDisk()]);
  const checks = { convex, llm, buildQueue, disk };
  return summarizeHealth(aggregateStatus(checks), checks);
}

async function defaultPost(embed) {
  const { postEmbed } = await import('./discordAlerts.js');
  return postEmbed(embed);
}

export function redisDigestLock(getClient) {
  return {
    async acquire(key, ttlSeconds) {
      const redis = await getClient();
      return (await redis.set(key, new Date().toISOString(), 'EX', ttlSeconds, 'NX')) === 'OK';
    },
    async release(key) {
      await (await getClient()).del(key);
    },
  };
}

async function defaultLock() {
  const { getRedisClient } = await import('../lib/redis.js');
  return redisDigestLock(async () => getRedisClient());
}

/**
 * @param {{ mode?: 'dry-run'|'send', force?: boolean, now?: number,
 *   queryWeek?: Function, health?: Function, post?: Function, lock?: object, env?: object }} opts
 * @returns {Promise<{ mode: string, sent: boolean, reason?: string, lockKey: string, digest: object, embed: object }>}
 */
export async function runOpsDigest({
  mode = 'dry-run',
  force = false,
  now = Date.now(),
  queryWeek = defaultQueryWeek,
  health = defaultHealth,
  post = defaultPost,
  lock,
  env: e = env,
} = {}) {
  const digest = await buildDigest({ now, queryWeek, health, env: e });
  const embed = formatDigestEmbed(digest);
  const lockKey = digestLockKey(digest.windows.current);
  const result = { mode, sent: false, lockKey, digest, embed };
  if (mode !== 'send') return result;

  const guard = lock || (await defaultLock());
  if (!force) {
    let acquired = false;
    try {
      acquired = await guard.acquire(lockKey, DIGEST_LOCK_TTL_SECONDS);
    } catch (err) {
      log.warn('Digest lock unavailable; not sending', { error: err?.message });
      return { ...result, reason: 'lock-unavailable' };
    }
    if (!acquired) return { ...result, reason: 'already-sent' };
  }

  const delivery = await post(embed);
  if (!delivery?.ok) {
    if (!force) await guard.release(lockKey).catch(() => {});
    log.warn('Digest post failed', { status: delivery?.status, reason: delivery?.reason });
    return { ...result, reason: delivery?.reason || 'post-failed' };
  }
  log.info('Weekly ops digest posted', { week: isoDate(digest.windows.current.start) });
  return { ...result, sent: true };
}

// ─── Scheduler ────────────────────────────────────────────────────────

let _timer = null;

/**
 * Arms a timer for the next cron match and re-arms after each run. A
 * one-shot timeout (not setInterval) keeps the fire time on the schedule
 * across restarts and never exceeds the 24.8-day timer ceiling.
 */
export function startOpsDigestScheduler({
  now = Date.now,
  cron = env.OPS_DIGEST_CRON || DEFAULT_DIGEST_CRON,
  run = (opts) => runOpsDigest(opts),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
} = {}) {
  const handle = { stop: () => stopOpsDigestScheduler(clearTimeoutFn) };
  if (_timer) return handle;
  const schedule = parseDigestCron(cron);
  const arm = () => {
    const at = nextDigestRunAt(now(), schedule);
    _timer = setTimeoutFn(async () => {
      try {
        const result = await run({ mode: 'send', now: now() });
        if (!result.sent) log.info('Weekly ops digest not sent', { reason: result.reason });
      } catch (err) {
        log.warn('Weekly ops digest failed', { error: err?.message });
      }
      if (_timer) arm();
    }, Math.max(0, at - now()));
    _timer.unref?.();
    log.info('Weekly ops digest scheduled', { at: new Date(at).toISOString(), cron });
  };
  arm();
  return handle;
}

export function stopOpsDigestScheduler(clearTimeoutFn = clearTimeout) {
  if (_timer) clearTimeoutFn(_timer);
  _timer = null;
}
