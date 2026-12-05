/**
 * Provider Health Monitor
 *
 * Periodically probes every configured LLM provider and tracks status
 * transitions. Fires Discord alerts on state changes (down/recovered).
 * Exposes current status via getProviderStatuses() for the admin API.
 *
 * Probe approach: GET {baseUrl}/models with 5s timeout. Treats 200, 401,
 * 403 as "alive" (auth issues are config problems, not liveness). 429
 * is "degraded" (alive but rate-limited). 5xx and timeouts are "down".
 *
 * Passive error tracking: call recordProviderError() from the inference
 * stream to count failures per provider. If errors exceed a threshold
 * in a sliding window, status degrades even if the probe passes.
 */

import { createLogger } from '../lib/logger.js';
import {
  PROVIDERS,
  getProviderAnthropicBaseUrl,
  getProviderApiKey,
  getProviderBaseUrl,
} from '../providers/registry.js';
import { sendProviderAlert, sendStatusDashboard, isConfigured as isDiscordConfigured } from './discordAlerts.js';

const log = createLogger('ProviderHealth');

const PROBE_INTERVAL_MS = 60_000;
const PROBE_TIMEOUT_MS = 5_000;
const INFERENCE_PROBE_INTERVAL_MS = 5 * 60_000;
const INFERENCE_PROBE_TIMEOUT_MS = 15_000;
const DASHBOARD_INTERVAL_MS = 10 * 60_000;

const ERROR_WINDOW_MS = 5 * 60_000;
const ERROR_THRESHOLD = 5;

const BILLING_KEYWORDS = /insufficient.?cred|credit.?balance|quota.?(exceed|exhaust)|payment.?(required|failed)|billing.?(issue|error|suspend)|account.?(suspend|disabl|lock)|subscription.?(expire|inactive)|not.?enough.?(credit|token|quota|balance)|spending.?limit|usage.?limit|overdue|delinquent/i;

const _state = new Map();
let _probeTimer = null;
let _inferenceProbeTimer = null;
let _dashboardTimer = null;

function initProviderState(providerId, provider) {
  return {
    providerId,
    name: provider.name || providerId,
    status: 'unknown',
    lastCheck: null,
    lastError: null,
    lastErrorTime: null,
    latencyMs: null,
    httpStatus: null,
    reason: null,
    billingStatus: 'unknown',
    authStatus: 'unknown',
    lastInferenceCheck: null,
    configured: true,
    recentErrors: [],
  };
}

function getConfiguredProviders() {
  const result = [];
  for (const [id, provider] of Object.entries(PROVIDERS)) {
    if (id === 'unknown') continue;
    const key = getProviderApiKey(id);
    const url = getProviderBaseUrl(id) || provider.defaultBaseUrl;
    if (!key || !url) continue;
    const protocol = provider.protocol || 'openai';
    const anthropicBaseUrl = getProviderAnthropicBaseUrl(id);
    const probeUrl = protocol === 'anthropic' && anthropicBaseUrl
      ? anthropicBaseUrl
      : url;
    result.push({
      id,
      provider,
      apiKey: key,
      baseUrl: probeUrl,
      protocol,
      authStyle: provider.authStyle || null,
    });
  }
  return result;
}

function anthropicAuthHeaders(apiKey, authStyle) {
  return authStyle === 'bearer'
    ? { Authorization: `Bearer ${apiKey}` }
    : { 'x-api-key': apiKey };
}

export function buildProbeRequest({ apiKey, baseUrl, protocol, authStyle }) {
  if (protocol === 'anthropic') {
    const root = baseUrl.replace(/\/anthropic\/?$/, '').replace(/\/+$/, '');
    return {
      url: root + '/v1/models',
      headers: {
        ...anthropicAuthHeaders(apiKey, authStyle),
        'anthropic-version': '2023-06-01',
      },
    };
  }
  return {
    url: baseUrl.replace(/\/+$/, '') + '/models',
    headers: { Authorization: `Bearer ${apiKey}` },
  };
}

async function probeProvider({ id, apiKey, baseUrl, protocol, authStyle }) {
  const { url: probeUrl, headers } = buildProbeRequest({
    apiKey,
    baseUrl,
    protocol,
    authStyle,
  });
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(probeUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;

    if (res.ok || res.status === 400 || res.status === 401 || res.status === 403) {
      return { status: 'ok', latencyMs, httpStatus: res.status, reason: null };
    }
    if (res.status === 429) {
      return { status: 'degraded', latencyMs, httpStatus: 429, reason: 'rate limited' };
    }
    return { status: 'down', latencyMs, httpStatus: res.status, reason: `HTTP ${res.status}` };
  } catch (err) {
    return {
      status: 'down',
      latencyMs: Date.now() - start,
      httpStatus: null,
      reason: err.name === 'AbortError' ? `timeout after ${PROBE_TIMEOUT_MS}ms` : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildInferenceRequest({ apiKey, baseUrl, protocol, provider, authStyle }) {
  const model = provider.models?.[0]?.id;
  if (!model) return null;
  if (protocol === 'anthropic') {
    let root = baseUrl.replace(/\/anthropic\/?$/, '').replace(/\/+$/, '');
    return {
      url: root + '/v1/messages',
      headers: {
        ...anthropicAuthHeaders(apiKey, authStyle),
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'h' }] }),
    };
  }
  return {
    url: baseUrl.replace(/\/+$/, '') + '/chat/completions',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'h' }] }),
  };
}

async function inferenceProbe(providerConfig) {
  const req = buildInferenceRequest(providerConfig);
  if (!req) return { billingOk: true, authOk: true, reason: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INFERENCE_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(req.url, { method: 'POST', headers: req.headers, body: req.body, signal: controller.signal });
    if (res.ok) return { billingOk: true, authOk: true, reason: null };
    const text = await res.text().catch(() => '');
    if (res.status === 402 || BILLING_KEYWORDS.test(text)) {
      return { billingOk: false, authOk: true, reason: text.slice(0, 200) };
    }
    // Auth failure on the REAL inference path means the provider is unusable
    // for builds even when GET /models 200s (or 401s but is treated as alive).
    // This is the gap that let a stale CODEBASE_API_KEY silently 401 every d4f
    // build for days while the monitor reported healthy.
    if (res.status === 401 || res.status === 403) {
      return { billingOk: true, authOk: false, reason: `HTTP ${res.status}: ${text.slice(0, 160)}` };
    }
    // 429 / 5xx are transient (the /models liveness probe owns 5xx) — not an auth/billing fault
    return { billingOk: true, authOk: true, reason: null };
  } catch {
    return { billingOk: true, authOk: true, reason: null };
  } finally {
    clearTimeout(timer);
  }
}

async function runInferenceProbes() {
  const providers = getConfiguredProviders();
  const results = await Promise.allSettled(
    providers.map(async (p) => ({ ...p, result: await inferenceProbe(p) })),
  );
  for (const settled of results) {
    if (settled.status === 'rejected') continue;
    const { id, provider, result } = settled.value;

    let state = _state.get(id);
    if (!state) {
      state = initProviderState(id, provider);
      _state.set(id, state);
    }

    const prevBilling = state.billingStatus;
    const prevAuth = state.authStatus;
    state.lastInferenceCheck = Date.now();
    state.billingStatus = result.billingOk ? 'ok' : 'billing_error';
    state.authStatus = result.authOk ? 'ok' : 'auth_error';

    if (!result.billingOk) {
      state.lastError = result.reason;
      state.lastErrorTime = Date.now();
      const previousStatus = state.status;
      state.status = 'down';
      state.reason = 'billing/quota error';
      if (previousStatus !== 'down') {
        log.info('Provider billing failure', { provider: id, reason: result.reason?.slice(0, 100) });
        sendProviderAlert({
          providerId: id, providerName: state.name,
          status: 'down', previousStatus,
          reason: 'billing/quota error: ' + (result.reason?.slice(0, 100) || 'unknown'),
          latencyMs: null,
        }).catch((err) => log.warn('Discord alert failed', { error: err.message }));
      }
    } else if (!result.authOk) {
      // A 401/403 on the real inference path = provider unusable for builds.
      state.lastError = result.reason;
      state.lastErrorTime = Date.now();
      const previousStatus = state.status;
      state.status = 'down';
      state.reason = 'auth failure (bad/expired API key)';
      if (previousStatus !== 'down') {
        log.warn('Provider inference auth failure', { provider: id, reason: result.reason?.slice(0, 120) });
        sendProviderAlert({
          providerId: id, providerName: state.name,
          status: 'down', previousStatus,
          reason: 'inference auth failure (401/403 — likely bad/expired key): ' + (result.reason?.slice(0, 100) || ''),
          latencyMs: null,
        }).catch((err) => log.warn('Discord alert failed', { error: err.message }));
      }
    } else {
      // Both healthy — log recovery; the /models liveness probe fires the
      // down→ok transition alert once effectiveStatus clears (it now honours
      // billingStatus + authStatus).
      if (prevBilling === 'billing_error') log.info('Provider billing recovered', { provider: id });
      if (prevAuth === 'auth_error') log.info('Provider auth recovered', { provider: id });
    }
  }
}

function pruneRecentErrors(errors) {
  const cutoff = Date.now() - ERROR_WINDOW_MS;
  return errors.filter((e) => e.at > cutoff);
}

function effectiveStatus(probeStatus, recentErrors, billingStatus, authStatus) {
  if (billingStatus === 'billing_error') return 'down';
  if (authStatus === 'auth_error') return 'down';
  if (probeStatus === 'down') return 'down';
  const recent = pruneRecentErrors(recentErrors);
  if (recent.length >= ERROR_THRESHOLD) return 'degraded';
  return probeStatus;
}

async function runProbes() {
  const providers = getConfiguredProviders();

  const results = await Promise.allSettled(
    providers.map(async (p) => {
      const result = await probeProvider(p);
      return { ...p, result };
    }),
  );

  for (const settled of results) {
    if (settled.status === 'rejected') continue;
    const { id, provider, result } = settled.value;

    let state = _state.get(id);
    if (!state) {
      state = initProviderState(id, provider);
      _state.set(id, state);
    }

    const previousStatus = state.status;
    state.recentErrors = pruneRecentErrors(state.recentErrors);
    const newStatus = effectiveStatus(result.status, state.recentErrors, state.billingStatus, state.authStatus);

    state.lastCheck = Date.now();
    state.latencyMs = result.latencyMs;
    state.httpStatus = result.httpStatus;
    if (state.billingStatus !== 'billing_error') {
      state.reason = result.reason;
    }

    if (result.status === 'down') {
      state.lastError = result.reason;
      state.lastErrorTime = Date.now();
    }

    state.status = newStatus;

    if (previousStatus !== 'unknown' && previousStatus !== newStatus) {
      log.info('Provider status change', { provider: id, from: previousStatus, to: newStatus, reason: result.reason });
      sendProviderAlert({
        providerId: id,
        providerName: state.name,
        status: newStatus,
        previousStatus,
        reason: result.reason,
        latencyMs: result.latencyMs,
      }).catch((err) => log.warn('Discord alert failed', { error: err.message }));
    }
  }
}

async function sendPeriodicDashboard() {
  if (!isDiscordConfigured()) return;
  const statuses = getProviderStatuses();
  if (statuses.length === 0) return;
  sendStatusDashboard(statuses).catch((err) => log.warn('Dashboard send failed', { error: err.message }));
}

export function startProviderHealthMonitor() {
  log.info('Starting provider health monitor', { interval: PROBE_INTERVAL_MS, inferenceInterval: INFERENCE_PROBE_INTERVAL_MS });

  runProbes().catch((err) => log.error('Initial probe failed', { error: err.message }));

  _probeTimer = setInterval(() => {
    runProbes().catch((err) => log.error('Probe cycle failed', { error: err.message }));
  }, PROBE_INTERVAL_MS);

  setTimeout(() => {
    runInferenceProbes().catch((err) => log.error('Initial inference probe failed', { error: err.message }));
  }, 5_000);

  _inferenceProbeTimer = setInterval(() => {
    runInferenceProbes().catch((err) => log.error('Inference probe cycle failed', { error: err.message }));
  }, INFERENCE_PROBE_INTERVAL_MS);

  _dashboardTimer = setInterval(() => {
    sendPeriodicDashboard();
  }, DASHBOARD_INTERVAL_MS);

  setTimeout(() => sendPeriodicDashboard(), 10_000);
}

export function stopProviderHealthMonitor() {
  if (_probeTimer) { clearInterval(_probeTimer); _probeTimer = null; }
  if (_inferenceProbeTimer) { clearInterval(_inferenceProbeTimer); _inferenceProbeTimer = null; }
  if (_dashboardTimer) { clearInterval(_dashboardTimer); _dashboardTimer = null; }
  log.info('Provider health monitor stopped');
}

/**
 * Record a provider error from the inference stream (passive tracking).
 * Call this from sendRedactedProviderError or the fallback chain.
 */
export function recordProviderError(providerId, { category, detail } = {}) {
  let state = _state.get(providerId);
  if (!state) {
    const provider = PROVIDERS[providerId];
    if (!provider) return;
    state = initProviderState(providerId, provider);
    _state.set(providerId, state);
  }
  state.recentErrors = pruneRecentErrors(state.recentErrors);
  state.recentErrors.push({ at: Date.now(), category, detail: (detail || '').slice(0, 200) });
  state.lastError = detail || category;
  state.lastErrorTime = Date.now();

  if (category === 'billing') {
    state.billingStatus = 'billing_error';
    state.status = 'down';
    state.reason = 'billing/quota error';
  } else if (category === 'auth') {
    state.authStatus = 'auth_error';
    state.status = 'down';
    state.reason = 'auth failure (bad/expired API key)';
  } else {
    // A real inference failure is stronger evidence than a successful
    // /models liveness probe. Keep the provider out of new Auto routes during
    // the passive-error window while runtime fallback handles the active turn.
    state.status = 'degraded';
    state.reason = `recent inference ${category || 'provider'} error`;
  }
}

export function isProviderStatusHealthyForRouting(status) {
  // Preserve startup availability before the first probe. Once the monitor has
  // evidence of a fault, require a clean passive-error window and healthy
  // billing/auth state before accepting new semantic recommendations.
  if (!status) return true;
  return !['down', 'error', 'degraded'].includes(status.status)
    && status.billingStatus !== 'billing_error'
    && status.authStatus !== 'auth_error'
    && Number(status.recentErrorCount || 0) === 0;
}

export function isProviderHealthyForRouting(providerId) {
  const status = getProviderStatuses()
    .find((provider) => provider.providerId === providerId);
  return isProviderStatusHealthyForRouting(status);
}

/**
 * Get current provider statuses for the admin API.
 */
export function getProviderStatuses() {
  const providers = getConfiguredProviders();
  return providers.map((p) => {
    const state = _state.get(p.id);
    if (!state) {
      return {
        providerId: p.id,
        name: PROVIDERS[p.id]?.name || p.id,
        status: 'unknown',
        lastCheck: null,
        latencyMs: null,
        lastError: null,
        lastErrorTime: null,
        httpStatus: null,
        recentErrorCount: 0,
        billingStatus: 'unknown',
        authStatus: 'unknown',
        lastInferenceCheck: null,
        configured: true,
      };
    }
    return {
      providerId: state.providerId,
      name: state.name,
      status: state.status,
      lastCheck: state.lastCheck,
      latencyMs: state.latencyMs,
      lastError: state.lastError,
      lastErrorTime: state.lastErrorTime,
      httpStatus: state.httpStatus,
      recentErrorCount: pruneRecentErrors(state.recentErrors).length,
      billingStatus: state.billingStatus || 'unknown',
      authStatus: state.authStatus || 'unknown',
      lastInferenceCheck: state.lastInferenceCheck,
      configured: true,
    };
  });
}
