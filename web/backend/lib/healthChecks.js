/**
 * Health Checks (Q-29)
 *
 * Time-boxed probes for Convex (critical) and LLM provider (non-critical).
 * Each check returns { status: 'ok'|'down', latencyMs, ...extras } and
 * never throws — failures are captured into the return shape so the /health
 * handler can aggregate without try/catch scaffolding.
 *
 * The LLM probe hits a cheap list-models endpoint (not a full inference),
 * bounded by a 3s abort timeout so a wedged provider cannot hang the probe.
 */

import { statfs } from 'node:fs/promises';
import { createLogger } from './logger.js';
import { resolveGeneratedProjectsDir } from './projectPaths.js';
import { isConvexAvailable } from './convexClient.js';
import { captureMessage } from './sentry.js';
import { sendOpsAlert, resolveOpsAlert } from '../services/discordAlerts.js';
import { checkBuildQueueHealth } from './buildQueue.js';
import { checkBuildOutcomes } from './buildOutcomes.js';
import { getProviderBaseUrl, getProviderApiKey, PROVIDERS } from '../providers/registry.js';

const log = createLogger('HealthCheck');

const LLM_PROBE_TIMEOUT_MS = 3000;

/**
 * Convex check — treated as critical. Uses the cached health status from
 * convexClient to avoid hammering Convex on every /health call.
 */
export async function checkConvex({ availabilityFn = isConvexAvailable } = {}) {
  const start = Date.now();
  try {
    const result = await availabilityFn();
    const latencyMs = result.latencyMs ?? (Date.now() - start);
    return {
      status: result.available ? 'ok' : 'down',
      latencyMs,
      cached: !!result.cached,
      reason: result.available ? null : (result.reason || result.error || 'unavailable'),
    };
  } catch (err) {
    return { status: 'down', latencyMs: Date.now() - start, reason: err.message };
  }
}

/**
 * LLM provider probe — non-critical. Picks the first provider whose API key
 * is configured and probes a cheap list-models path. A failure here marks
 * the service `degraded`, never `down`.
 */
export async function checkLlm({
  fetchFn = globalThis.fetch,
  timeoutMs = LLM_PROBE_TIMEOUT_MS,
  providers = PROVIDERS,
} = {}) {
  // We only need proof one configured LLM is reachable. The first configured
  // provider may be temporarily down or may not expose /models, so walk the
  // configured set before declaring the whole backend degraded.
  const candidates = [];
  for (const [id, provider] of Object.entries(providers)) {
    const key = getProviderApiKey(id) || provider?.apiKey || null;
    const url = getProviderBaseUrl(id) || provider?.baseUrl || provider?.defaultBaseUrl || null;
    if (key && url) candidates.push({ providerId: id, apiKey: key, baseUrl: url });
  }

  if (candidates.length === 0) {
    return { status: 'down', provider: null, reason: 'no provider configured', latencyMs: 0 };
  }

  let lastResult = null;
  for (const candidate of candidates) {
    const result = await probeLlmProvider({ ...candidate, fetchFn, timeoutMs });
    if (result.status === 'ok') {
      return { ...result, checkedProviders: candidates.length };
    }
    lastResult = result;
  }

  return { ...lastResult, checkedProviders: candidates.length };
}

async function probeLlmProvider({ providerId, apiKey, baseUrl, fetchFn, timeoutMs }) {
  // Probe path: most OpenAI-compatible APIs expose GET {base}/models.
  const probeUrl = baseUrl.replace(/\/+$/, '') + '/models';
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(probeUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    if (res.ok) {
      return { status: 'ok', provider: providerId, latencyMs, httpStatus: res.status };
    }
    const reason = res.status === 401 || res.status === 403
      ? `authentication failed (HTTP ${res.status})`
      : `HTTP ${res.status}`;
    return {
      status: 'down',
      provider: providerId,
      latencyMs,
      httpStatus: res.status,
      reason,
    };
  } catch (err) {
    return {
      status: 'down',
      provider: providerId,
      latencyMs: Date.now() - start,
      reason: err.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Aggregate overall status: down if convex is down, degraded if llm is down,
 * otherwise ok.
 */
// Disk pressure on the volume that holds customer projects (launch T1.7).
// Every build writes node_modules + a framework build there; a 128G worker
// exhausts in the low thousands of builds with no signal. The gauge is a
// health check so the same alert path that watches the queue watches disk.
// Thresholds are fractions of capacity; 'unknown' when the volume cannot be
// read never degrades the service (a misconfigured path is not an outage).
export const DISK_HIGH_PERCENT = 85;
export const DISK_CRITICAL_PERCENT = 95;

export async function checkDisk({
  path = resolveGeneratedProjectsDir(),
  statfsFn = statfs,
} = {}) {
  try {
    const stats = await statfsFn(path);
    const totalBytes = Number(stats.blocks) * Number(stats.bsize);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    const usedPercent = totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0;
    const alerts = [];
    if (usedPercent >= DISK_CRITICAL_PERCENT) {
      alerts.push({
        code: 'disk-critical',
        message: `Project volume ${usedPercent}% full — new builds will start failing on install`,
        playbook: 'Run `node scripts/archive-idle-generated-projects.mjs --apply` on the host; if still above 90%, lower --idle-days.',
      });
    } else if (usedPercent >= DISK_HIGH_PERCENT) {
      alerts.push({
        code: 'disk-high',
        message: `Project volume ${usedPercent}% full`,
        playbook: 'Run `node scripts/archive-idle-generated-projects.mjs` (dry run) and review, then --apply.',
      });
    }
    return {
      status: usedPercent >= DISK_CRITICAL_PERCENT ? 'down' : usedPercent >= DISK_HIGH_PERCENT ? 'degraded' : 'ok',
      path,
      totalBytes,
      freeBytes,
      usedPercent,
      ...(alerts.length ? { alerts } : {}),
    };
  } catch (error) {
    return { status: 'unknown', path, reason: error?.message || String(error) };
  }
}

export function aggregateStatus(checks) {
  if (checks.convex?.status === 'down') return 'down';
  if (checks.llm?.status === 'down') return 'degraded';
  if (checks.buildQueue?.status === 'down') return 'degraded';
  if (checks.buildQueue?.status === 'degraded') return 'degraded';
  if (checks.disk?.status === 'down' || checks.disk?.status === 'degraded') return 'degraded';
  if (checks.buildOutcomes?.status === 'down' || checks.buildOutcomes?.status === 'degraded') return 'degraded';
  return 'ok';
}

// Alert de-dup: only page Sentry the first time a bad status is observed.
// Repeating a 'degraded' or 'down' every 15s after the first detection would
// drown the dashboard; we wait for status to clear before alerting again.
let _lastAlertedStatus = 'ok';

/**
 * Every failing check becomes one operational alert with a stable code and
 * a playbook. Queue and disk checks already carry structured alerts; the
 * others get a `<check>-down` code with their reason. Returns the codes so
 * recovery can clear exactly what fired.
 */
export function opsAlertsForChecks(checks) {
  const alerts = [];
  for (const [name, check] of Object.entries(checks)) {
    if (!check || check.status === 'ok' || check.status === 'unknown') continue;
    const severity = check.status === 'down' ? 'critical' : 'warning';
    if (Array.isArray(check.alerts) && check.alerts.length > 0) {
      for (const alert of check.alerts) {
        alerts.push({
          code: alert.code,
          severity,
          title: alert.message || `${name} ${check.status}`,
          playbook: alert.playbook,
        });
      }
      continue;
    }
    alerts.push({
      code: `${name}-down`,
      severity,
      title: `${name} is ${check.status}`,
      message: check.reason || undefined,
      playbook: name === 'convex'
        ? 'Check the Convex container and CONVEX_SELF_HOSTED_URL; builds are refused (fail closed) while it is down.'
        : name === 'llm'
          ? 'Provider probe failed — check provider keys and the provider status page; Codebase Auto falls back where it can.'
          : undefined,
    });
  }
  return alerts;
}

let _firedOpsCodes = new Set();

export async function runHealthChecks(deps = {}) {
  const [convex, llm, buildQueue, disk] = await Promise.all([
    checkConvex(deps.convex || {}),
    checkLlm(deps.llm || {}),
    checkBuildQueueHealth(deps.buildQueue || {}),
    checkDisk(deps.disk || {}),
  ]);
  const buildOutcomes = checkBuildOutcomes(deps.buildOutcomes || {});
  const checks = { convex, llm, buildQueue, disk, buildOutcomes };
  const status = aggregateStatus(checks);
  if (status !== 'ok') {
    log.error('Health check failed', {
      status,
      convex: convex.status,
      llm: llm.status,
      buildQueue: buildQueue.status,
      disk: disk.status,
      diskUsedPercent: disk.usedPercent ?? null,
      buildFailureRate: buildOutcomes.failureRate,
    });
    if (_lastAlertedStatus === 'ok') {
      captureMessage(`Health check ${status}`, status === 'down' ? 'error' : 'warning', {
        health_status: status,
        convex_status: convex.status,
        llm_status: llm.status,
        build_queue_status: buildQueue.status,
        build_queue_alerts: buildQueue.alerts?.map((alert) => alert.code).join(',') || null,
        disk_status: disk.status,
        disk_used_percent: disk.usedPercent ?? null,
        convex_reason: convex.reason ?? null,
        llm_reason: llm.reason ?? null,
        build_queue_reason: buildQueue.reason ?? null,
      });
    }
  } else if (_lastAlertedStatus !== 'ok') {
    log.info('Health check recovered', { from: _lastAlertedStatus });
    captureMessage('Health check recovered', 'info', { from: _lastAlertedStatus });
  }
  _lastAlertedStatus = status;

  // Discord: page on each failing code (de-duplicated inside sendOpsAlert),
  // and post a recovery for codes that stopped firing (launch T1.6).
  const notify = deps.notifyOps || sendOpsAlert;
  const resolve = deps.resolveOps || resolveOpsAlert;
  const current = opsAlertsForChecks(checks);
  const currentCodes = new Set(current.map((alert) => alert.code));
  for (const alert of current) {
    await notify(alert).catch((err) => log.warn('Ops alert failed', { code: alert.code, error: err?.message }));
  }
  for (const code of _firedOpsCodes) {
    if (!currentCodes.has(code)) {
      await resolve(code).catch((err) => log.warn('Ops alert resolve failed', { code, error: err?.message }));
    }
  }
  _firedOpsCodes = currentCodes;
  return { status, checks };
}

// In-process health loop. The ops alerts above (Discord + Sentry) fire from
// runHealthChecks, which used to run only when something requested /health —
// in practice Caddy's upstream probe. Caddy now probes /health/live so a
// Convex blip can't pull the backend out of rotation; this loop keeps the
// dependency checks and their alerts running on their own.
export const HEALTH_MONITOR_INTERVAL_MS = 60_000;
let _monitorTimer = null;

export function startHealthMonitor({
  intervalMs = HEALTH_MONITOR_INTERVAL_MS,
  run = runHealthChecks,
} = {}) {
  if (_monitorTimer) return _monitorTimer;
  let running = false;
  const tick = async () => {
    if (running) return; // a slow probe must not stack runs
    running = true;
    try {
      await run();
    } catch (err) {
      log.warn('Health monitor run failed', { error: err?.message });
    } finally {
      running = false;
    }
  };
  _monitorTimer = setInterval(tick, intervalMs);
  _monitorTimer.unref?.();
  return _monitorTimer;
}

export function stopHealthMonitor() {
  if (_monitorTimer) clearInterval(_monitorTimer);
  _monitorTimer = null;
}

/**
 * Test-only hook to reset the de-dup state so unit tests can start from
 * a known baseline. Never call this in production code.
 */
export function __resetHealthAlertState() {
  _lastAlertedStatus = 'ok';
  _firedOpsCodes = new Set();
}
