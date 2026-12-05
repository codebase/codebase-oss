/**
 * App-backend (TrailBase) capability — is the per-app data backend usable
 * from this process right now?
 *
 * The backend tools and pre-build provisioning depend on a TrailBase admin
 * route and a control plane this process does not own. When either is broken
 * (the admin table route answered 404 in production), every backend_* call
 * fails the same way and the build used to die in a tool-error spiral. This
 * module keeps one cached answer per process so the platform stops offering
 * the backend while it is broken, and classifies thrown errors so a platform
 * outage is never mistaken for a model's bad arguments.
 */
import { createLogger } from './logger.js';

const log = createLogger('BackendCapability');

export const BACKEND_CAPABILITY_TTL_MS = 5 * 60 * 1000;
export const BACKEND_UNAVAILABLE_ALERT_CODE = 'app_backend_unavailable';

/** Thrown for failures whose cause is the platform, not the tool arguments. */
export class TrailbasePlatformError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number | null }} [options]
   */
  constructor(message, { status = null } = {}) {
    super(message);
    this.name = 'TrailbasePlatformError';
    this.backendPlatformFailure = true;
    this.status = status;
  }
}

/** HTTP statuses from TrailBase/control-plane routes that mean "platform broken". */
export function isPlatformHttpStatus(status) {
  return status === 401 || status === 403 || status === 404 || status === 405 || status >= 500;
}

const NETWORK_FAILURE_RE = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|socket hang up|aborted due to timeout|operation was aborted/i;
const PROVISIONING_FAILURE_RE = /no backend for app|did not become healthy|register failed|failed to provision backend|CONTROL_PLANE_SECRET not configured/i;

/**
 * True when a backend tool failure came from the platform (HTTP 404/5xx,
 * connection refused, timeout, provisioning) rather than from arguments the
 * model can fix (bad column type, reserved column name, invalid identifier).
 */
export function isBackendPlatformFailure(err) {
  if (!err) return false;
  if (err.backendPlatformFailure === true) return true;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  const message = String(err.message ?? err);
  const causeCode = String(err.cause?.code ?? '');
  return NETWORK_FAILURE_RE.test(message)
    || NETWORK_FAILURE_RE.test(causeCode)
    || PROVISIONING_FAILURE_RE.test(message);
}

let cached = null; // { usable, reason, checkedAt }
let inflight = null;

function isFresh(entry, now) {
  return Boolean(entry) && now - entry.checkedAt < BACKEND_CAPABILITY_TTL_MS;
}

/** Synchronous read of the cached verdict: true only while a fresh "down" is cached. */
export function isBackendKnownUnavailable(now = Date.now()) {
  return isFresh(cached, now) && !cached.usable;
}

async function alertDown(reason) {
  try {
    const { sendOpsAlert } = await import('../services/discordAlerts.js');
    await sendOpsAlert({
      code: BACKEND_UNAVAILABLE_ALERT_CODE,
      severity: 'warning',
      title: 'App backend (TrailBase) unavailable — builds fall back to localStorage',
      message: String(reason).slice(0, 500),
      playbook: 'Check the TrailBase control plane /status and that the admin table route (/api/_admin/table) is served for app instances.',
    });
  } catch (err) {
    log.warn('Could not send app-backend ops alert', { error: err.message });
  }
}

async function alertRecovered() {
  try {
    const { resolveOpsAlert } = await import('../services/discordAlerts.js');
    await resolveOpsAlert(BACKEND_UNAVAILABLE_ALERT_CODE, { title: 'App backend (TrailBase) recovered' });
  } catch { /* recovery notice is best-effort */ }
}

function record(usable, reason, now, { quiet = false } = {}) {
  const wasDown = Boolean(cached) && !cached.usable;
  cached = { usable, reason, checkedAt: now };
  // An environment with no control plane configured is a deliberate setup,
  // not an outage: cache the answer without paging anyone.
  if (quiet) return;
  if (!usable && !wasDown) {
    log.warn('App backend unavailable — backend tools and provisioning disabled', { reason });
    void alertDown(reason);
  } else if (usable && wasDown) {
    log.info('App backend available again');
    void alertRecovered();
  }
}

/**
 * Latch the backend as unavailable for this process (until the TTL lapses and
 * a fresh probe runs). Called when a live tool call hits a platform failure.
 */
export function markBackendUnavailable(reason, now = Date.now()) {
  if (isBackendKnownUnavailable(now)) return;
  record(false, reason, now);
}

async function defaultProbe() {
  const { probeTrailbaseAdminRoute } = await import('./trailbaseOrchestrator.js');
  return probeTrailbaseAdminRoute();
}

/**
 * Cached capability check. Probes at most once per TTL per process; concurrent
 * callers share one probe. Never throws — a probe that throws counts as down.
 *
 * @returns {Promise<boolean>} whether backend tools/provisioning may be offered
 */
export async function ensureBackendCapability({ probe = defaultProbe, now = Date.now } = {}) {
  if (isFresh(cached, now())) return cached.usable;
  if (!inflight) {
    inflight = (async () => {
      let verdict;
      try {
        verdict = await probe();
      } catch (err) {
        verdict = { usable: false, reason: `capability probe failed: ${err.message}` };
      }
      record(Boolean(verdict?.usable), verdict?.reason || '', now(), {
        quiet: verdict?.unconfigured === true,
      });
      return cached.usable;
    })().finally(() => { inflight = null; });
  }
  return inflight;
}

/** Test-only: forget the cached verdict. */
export function _resetBackendCapabilityForTests() {
  cached = null;
  inflight = null;
}
