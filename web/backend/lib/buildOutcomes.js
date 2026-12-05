/**
 * Rolling window of build terminal outcomes.
 *
 * runBuildTurn handles its own errors, so BullMQ marks a failed build as a
 * completed job and the queue's failed-job counter never moves. This module
 * records what the user actually saw (completed / failed / cancelled) so the
 * health loop can page when the failure RATE climbs, regardless of how the
 * failure surfaced.
 *
 * In-process only: a restart forgets the window, which is fine for an alert
 * that looks at the last N builds / M minutes. Each recorded outcome
 * re-evaluates the window and pages Discord directly, so the alert does not
 * depend on anything polling /health; /health reports the same check.
 */
import { env } from './env.js';
import { sendOpsAlert, resolveOpsAlert } from '../services/discordAlerts.js';

const MAX_RETAINED = 200;

export const DEFAULT_BUILD_OUTCOME_THRESHOLDS = {
  /** Look at no more than the last N finished builds... */
  windowBuilds: env.BUILD_OUTCOME_ALERT_WINDOW_BUILDS ?? 20,
  /** ...that finished within the last M ms. */
  windowMs: env.BUILD_OUTCOME_ALERT_WINDOW_MS ?? 30 * 60_000,
  /** Too few builds says nothing about a trend; stay quiet below this. */
  minBuilds: env.BUILD_OUTCOME_ALERT_MIN_BUILDS ?? 5,
  /** Page when failed / (completed + failed) reaches this fraction. */
  failureRate: env.BUILD_OUTCOME_ALERT_FAILURE_RATE ?? 0.5,
};

const CRITICAL_FAILURE_RATE = 0.8;

export function createBuildOutcomeTracker({ now = Date.now, maxRetained = MAX_RETAINED } = {}) {
  /** @type {Array<{ status: string, reason: string|null, at: number }>} */
  const outcomes = [];
  return {
    record({ status, reason = null } = {}) {
      if (!['completed', 'failed', 'cancelled'].includes(status)) return;
      outcomes.push({ status, reason: reason ? String(reason).slice(0, 200) : null, at: now() });
      if (outcomes.length > maxRetained) outcomes.splice(0, outcomes.length - maxRetained);
    },
    recent({ windowBuilds, windowMs }) {
      const cutoff = now() - windowMs;
      return outcomes.filter((o) => o.at >= cutoff).slice(-windowBuilds);
    },
    reset() { outcomes.length = 0; },
    get size() { return outcomes.length; },
  };
}

const defaultTracker = createBuildOutcomeTracker();

let alertFiring = false;

/**
 * Record one build's terminal outcome, then page (or clear) the failure-rate
 * alert. Never throws: telemetry must not change a build's result.
 */
export async function recordBuildOutcome(outcome, {
  tracker = defaultTracker,
  thresholds,
  notify = sendOpsAlert,
  resolve = resolveOpsAlert,
} = {}) {
  try {
    tracker.record(outcome);
    const check = checkBuildOutcomes({ tracker, thresholds });
    const alert = check.alerts?.[0];
    if (alert) {
      alertFiring = true;
      await notify({
        code: alert.code,
        severity: check.status === 'down' ? 'critical' : 'warning',
        title: alert.message,
        playbook: alert.playbook,
      });
    } else if (alertFiring) {
      alertFiring = false;
      await resolve('build_failure_rate_elevated', {
        message: `Failure rate back to ${Math.round(check.failureRate * 100)}% over the last ${check.completed + check.failed} builds`,
      });
    }
  } catch { /* never let alerting break a build */ }
}

export function resetBuildOutcomes() {
  defaultTracker.reset();
  alertFiring = false;
}

/**
 * Health-check shaped evaluation of the recent failure rate. Cancelled builds
 * are user intent, not failures, and are left out of the rate.
 */
export function checkBuildOutcomes({ tracker = defaultTracker, thresholds = {} } = {}) {
  const t = { ...DEFAULT_BUILD_OUTCOME_THRESHOLDS, ...thresholds };
  const recent = tracker.recent(t);
  const failed = recent.filter((o) => o.status === 'failed');
  const completed = recent.filter((o) => o.status === 'completed').length;
  const cancelled = recent.length - failed.length - completed;
  const decided = failed.length + completed;
  const failureRate = decided > 0 ? failed.length / decided : 0;
  const result = {
    status: 'ok',
    builds: recent.length,
    completed,
    failed: failed.length,
    cancelled,
    failureRate: Math.round(failureRate * 100) / 100,
    thresholds: t,
  };
  if (decided < t.minBuilds || failureRate < t.failureRate) return result;

  const reasons = topReasons(failed);
  const critical = failureRate >= CRITICAL_FAILURE_RATE;
  return {
    ...result,
    status: critical ? 'down' : 'degraded',
    alerts: [{
      code: 'build_failure_rate_elevated',
      severity: critical ? 'error' : 'warning',
      message: `${failed.length} of the last ${decided} builds failed (${Math.round(failureRate * 100)}%)`
        + (reasons ? ` — top reasons: ${reasons}` : ''),
      playbook: 'Check provider health (/health) and `pm2 logs`; if a deploy just shipped, follow docs/runbooks/rollback.md.',
    }],
  };
}

function topReasons(failed) {
  const counts = new Map();
  for (const o of failed) {
    const key = o.reason || 'unknown';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([reason, n]) => `${reason} (${n})`)
    .join('; ');
}
