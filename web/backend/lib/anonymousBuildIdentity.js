import { createHash } from 'node:crypto';

/**
 * Keys for the anonymous free-build entitlement.
 *
 * The browser's anon_* id is chosen by the browser, so it is never part of
 * the key: rotating it (or pairing it with the same IP) minted a fresh free
 * build per value (launch T0.2). The entitlement is keyed on the server-issued
 * signed anonymous cookie (lib/anonymousCookie.js) instead.
 *
 * A cookie can still be discarded, so every NEW anonymous identity that starts
 * a free build is also counted against its client IP for the UTC day
 * (anonymousIpDayIdentifier + FREE_BUILDS_PER_IP_PER_DAY). IP is deliberately
 * not the primary key — that would let one visitor's build block an entire
 * office or carrier NAT — it only bounds how many identities one network can
 * burn through per day.
 */

const DEFAULT_FREE_BUILDS_PER_IP_PER_DAY = 2;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

/** Entitlement key for a verified anonymous cookie id, or null without one. */
export function anonymousBuildIdentifier(anonCookieId) {
  if (typeof anonCookieId !== 'string' || !anonCookieId) return null;
  return `anon_${sha256(`cookie:${anonCookieId}`)}`;
}

/** Per-network, per-UTC-day counter key. The raw IP is never stored. */
export function anonymousIpDayIdentifier(clientIp, now = Date.now()) {
  const ip = String(clientIp || 'unknown');
  const day = new Date(now).toISOString().slice(0, 10);
  return `ipday_${sha256(`ipday:${ip}:${day}`)}`;
}

export function freeBuildsPerIpPerDay(env = process.env) {
  const parsed = Number.parseInt(env.ANON_FREE_BUILDS_PER_IP_PER_DAY ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_FREE_BUILDS_PER_IP_PER_DAY;
}
