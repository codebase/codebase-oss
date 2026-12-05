/**
 * Provider availability breaker.
 *
 * Some provider failures are not going to clear on a retry: an expired plan
 * (Zhipu code 1309), an empty credit balance, a revoked key. Before this
 * breaker every turn re-tried the dead provider with backoff (~8 s) and then
 * failed over, and the picker kept offering the model as if it worked.
 *
 * After such a failure the provider is marked unavailable for a cooldown.
 * While it is open, the fallback orchestrator starts turns on the next
 * provider, the model catalogue reports `available: false` with a reason, and
 * ops get one alert. The state is keyed by provider, not model: quota, billing
 * and credentials belong to the account, so every model behind it is dead.
 *
 * The cooldown is deliberately short (default 15 min, env override) so a
 * renewed plan comes back without a deploy; the first real request after the
 * window closes is the probe.
 */
import { createLogger } from '../lib/logger.js';
import { sendOpsAlert, resolveOpsAlert } from '../services/discordAlerts.js';

const log = createLogger('ProviderAvailability');

const DEFAULT_COOLDOWN_MS = 15 * 60_000;
const MIN_COOLDOWN_MS = 10_000;

/** User-facing reason. Never the raw provider body: it names our plan. */
export const UNAVAILABLE_REASON_LABEL = 'Temporarily unavailable';

const _open = new Map(); // providerId -> { reason, model, detail, since, until }

export function providerUnavailableCooldownMs(env = process.env) {
  const raw = Number(env.PROVIDER_UNAVAILABLE_COOLDOWN_MS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_COOLDOWN_MS;
  return Math.max(MIN_COOLDOWN_MS, Math.floor(raw));
}

function alertCode(providerId) {
  return `PROVIDER_UNAVAILABLE_${String(providerId).toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

/**
 * Open the breaker for a provider. Returns true only when this call opened it
 * (a fresh outage), which is also the only time ops are paged.
 */
export function markProviderUnavailable(providerId, {
  model = null,
  reason = 'unavailable',
  detail = '',
  now = Date.now(),
  cooldownMs = providerUnavailableCooldownMs(),
  alert = sendOpsAlert,
} = {}) {
  if (!providerId) return false;
  const existing = getProviderUnavailability(providerId, { now });
  const until = now + cooldownMs;
  _open.set(providerId, {
    reason,
    model,
    detail: String(detail || '').slice(0, 300),
    since: existing?.since ?? now,
    until: Math.max(until, existing?.until ?? 0),
  });
  if (existing) return false;

  log.warn('Provider marked unavailable', { providerId, model, reason, cooldownMs });
  Promise.resolve()
    .then(() => alert({
      code: alertCode(providerId),
      severity: 'critical',
      title: `Provider ${providerId} unavailable (${reason})`,
      message: `Builds on ${model || providerId} are failing over for ${Math.round(cooldownMs / 60_000)} min. `
        + 'Users see the model as temporarily unavailable in the picker.',
      playbook: 'Renew or top up the provider account, or rotate its API key. '
        + 'The breaker closes on its own once the cooldown passes and a request succeeds.',
      fields: detail
        ? [{ name: 'Provider response', value: String(detail).slice(0, 300), inline: false }]
        : [],
      now,
    }))
    .catch((err) => log.warn('Provider unavailable alert failed', { providerId, error: err?.message }));
  return true;
}

/** The open breaker entry for a provider, or null when it is usable. */
export function getProviderUnavailability(providerId, { now = Date.now() } = {}) {
  const entry = _open.get(providerId);
  if (!entry) return null;
  if (entry.until <= now) {
    _open.delete(providerId);
    resolveOpsAlert(alertCode(providerId), {
      title: `Provider ${providerId} cooldown elapsed`,
      message: 'Requests are being sent to it again.',
    }).catch(() => {});
    return null;
  }
  return entry;
}

export function isProviderUnavailable(providerId, opts) {
  return getProviderUnavailability(providerId, opts) !== null;
}

/** Test-only: close every breaker. */
export function _resetProviderAvailabilityForTests() {
  _open.clear();
}
