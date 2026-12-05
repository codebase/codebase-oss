/**
 * Discord Webhook Alerts
 *
 * Thin wrapper around Discord webhook API for sending structured alerts.
 * Supports rich embeds with colored sidebars, rate-limited to avoid spam.
 *
 * Env: DISCORD_ALERTS_WEBHOOK_URL — if unset, all calls are no-ops.
 */

import { createLogger } from '../lib/logger.js';

const log = createLogger('DiscordAlerts');

// Read at call time so a test (or a hot-reloaded secret) can change it; the
// old module-level constant froze whatever the process started with.
function webhookUrl() {
  return process.env.DISCORD_ALERTS_WEBHOOK_URL || '';
}
const RATE_LIMIT_MS = 5_000;

let _lastSendAt = 0;
const _queue = [];
let _draining = false;

const COLORS = {
  green: 0x22c55e,
  red: 0xef4444,
  yellow: 0xeab308,
  blue: 0x3b82f6,
  orange: 0xf97316,
};

export function isConfigured() {
  return !!webhookUrl();
}

/**
 * Send a rich embed to the configured Discord webhook.
 *
 * @param {{ title: string, description?: string, color?: keyof COLORS, fields?: {name:string,value:string,inline?:boolean}[], footer?: string }} opts
 */
export async function sendAlert(opts) {
  if (!webhookUrl()) return;
  _queue.push(toEmbed(opts));
  if (!_draining) _drain();
}

function toEmbed({ title, description, color = 'blue', fields, footer }) {
  return {
    title,
    description: description || undefined,
    color: COLORS[color] ?? COLORS.blue,
    fields: fields || undefined,
    footer: { text: footer || `Codebase · ${new Date().toISOString()}` },
    timestamp: new Date().toISOString(),
  };
}

/**
 * Post one embed now and report the outcome. `sendAlert` is fire-and-forget
 * through the rate-limited queue; a scheduled digest holds a once-per-week
 * lock and must know whether Discord accepted it before keeping that lock.
 *
 * @param {{ title: string, description?: string, color?: keyof COLORS, fields?: {name:string,value:string,inline?:boolean}[], footer?: string }} opts
 * @returns {Promise<{ ok: boolean, status?: number, reason?: string }>}
 */
export async function postEmbed(opts) {
  if (!webhookUrl()) return { ok: false, reason: 'unconfigured' };
  const embed = toEmbed(opts);
  try {
    const res = await fetch(webhookUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: [embed] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      log.warn('Discord webhook failed', { status: res.status, body: await res.text().catch(() => '') });
      return { ok: false, status: res.status, reason: `http-${res.status}` };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    log.warn('Discord webhook error', { error: err.message });
    return { ok: false, reason: err.message };
  }
}

async function _drain() {
  _draining = true;
  while (_queue.length > 0) {
    const sinceLastSend = Date.now() - _lastSendAt;
    if (sinceLastSend < RATE_LIMIT_MS) {
      await new Promise((r) => setTimeout(r, RATE_LIMIT_MS - sinceLastSend));
    }

    const batch = _queue.splice(0, 10);
    _lastSendAt = Date.now();

    try {
      const res = await fetch(webhookUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ embeds: batch }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        log.warn('Discord webhook failed', { status: res.status, body: await res.text().catch(() => '') });
      }
    } catch (err) {
      log.warn('Discord webhook error', { error: err.message });
    }
  }
  _draining = false;
}

/**
 * Send a provider status change alert.
 */
export async function sendProviderAlert({ providerId, providerName, status, previousStatus, reason, latencyMs }) {
  const isDown = status === 'down';
  const isRecovery = previousStatus !== 'ok' && status === 'ok';

  let color = 'green';
  let emoji = ':green_circle:';
  if (isDown) { color = 'red'; emoji = ':red_circle:'; }
  else if (status === 'degraded') { color = 'yellow'; emoji = ':yellow_circle:'; }

  const title = isRecovery
    ? `${emoji} ${providerName} recovered`
    : `${emoji} ${providerName} is ${status}`;

  const fields = [
    { name: 'Provider', value: `\`${providerId}\``, inline: true },
    { name: 'Status', value: status, inline: true },
  ];
  if (latencyMs != null) fields.push({ name: 'Latency', value: `${latencyMs}ms`, inline: true });
  if (reason) fields.push({ name: 'Reason', value: reason.slice(0, 200), inline: false });
  if (previousStatus && previousStatus !== status) {
    fields.push({ name: 'Previous', value: previousStatus, inline: true });
  }

  await sendAlert({ title, color, fields });
}

/**
 * Send a full status dashboard embed (for periodic updates).
 */
export async function sendStatusDashboard(providerStatuses) {
  if (!webhookUrl()) return;

  const lines = providerStatuses.map((p) => {
    const emoji = p.status === 'ok' ? ':green_circle:' : p.status === 'degraded' ? ':yellow_circle:' : ':red_circle:';
    const latency = p.latencyMs != null ? ` (${p.latencyMs}ms)` : '';
    return `${emoji} **${p.name}**${latency}`;
  });

  const allOk = providerStatuses.every((p) => p.status === 'ok');
  const color = allOk ? 'green' : providerStatuses.some((p) => p.status === 'down') ? 'red' : 'yellow';

  await sendAlert({
    title: allOk ? ':white_check_mark: All providers healthy' : ':warning: Provider status update',
    description: lines.join('\n'),
    color,
    footer: `${providerStatuses.length} providers monitored`,
  });
}

// ─── Operational alerts (launch T1.6) ─────────────────────────────────
//
// One entry point for "a human should look at this": queue health codes,
// disk pressure, Stripe webhook failures, debit failures. Each alert carries
// a stable `code` and a `playbook` — the same fields the /health JSON has
// carried all along, which nobody was reading. De-duplicated per code so a
// condition that persists pages once, and clears with a recovery message.

const OPS_ALERT_DEDUP_MS = 10 * 60 * 1000;
const _opsLastSent = new Map(); // code -> { at, severity }

const SEVERITY = {
  warning: { color: 'yellow', emoji: ':warning:' },
  critical: { color: 'red', emoji: ':rotating_light:' },
};

/**
 * @param {{ code: string, severity?: 'warning'|'critical', title: string,
 *   message?: string, playbook?: string, fields?: {name:string,value:string,inline?:boolean}[],
 *   now?: number }} alert
 * @returns {Promise<{ sent: boolean, reason?: string }>}
 */
export async function sendOpsAlert({ code, severity = 'warning', title, message, playbook, fields = [], now = Date.now() }) {
  if (!code) return { sent: false, reason: 'no-code' };
  const last = _opsLastSent.get(code);
  if (last && now - last.at < OPS_ALERT_DEDUP_MS && last.severity === severity) {
    return { sent: false, reason: 'deduped' };
  }
  _opsLastSent.set(code, { at: now, severity });
  if (!webhookUrl()) {
    log.warn('Ops alert dropped: DISCORD_ALERTS_WEBHOOK_URL is not set', { code, severity, title });
    return { sent: false, reason: 'unconfigured' };
  }
  const style = SEVERITY[severity] || SEVERITY.warning;
  await sendAlert({
    title: `${style.emoji} ${title}`,
    description: message,
    color: style.color,
    fields: [
      { name: 'Code', value: `\`${code}\``, inline: true },
      { name: 'Severity', value: severity, inline: true },
      ...(playbook ? [{ name: 'Playbook', value: playbook.slice(0, 900), inline: false }] : []),
      ...fields,
    ],
  });
  return { sent: true };
}

/** Clear a code so the next occurrence pages again; posts a recovery note if it had fired. */
export async function resolveOpsAlert(code, { title, message } = {}) {
  const had = _opsLastSent.delete(code);
  if (!had || !webhookUrl()) return { sent: false };
  await sendAlert({
    title: `:white_check_mark: ${title || `${code} recovered`}`,
    description: message,
    color: 'green',
    fields: [{ name: 'Code', value: `\`${code}\``, inline: true }],
  });
  return { sent: true };
}

/** Test-only: forget de-dup state. */
export function _resetOpsAlertsForTests() {
  _opsLastSent.clear();
}
