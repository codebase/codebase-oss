import { env } from '../lib/env.js';

const QUERY_TIMEOUT_MS = 4_000;

const QUERIES = {
  up: 'up{job="vllm"}',
  running: 'vllm:num_requests_running{job="vllm"}',
  waiting: 'vllm:num_requests_waiting{job="vllm"}',
  kvCacheUsage: 'vllm:kv_cache_usage_perc{job="vllm"}',
  outputTokensPerSecond: 'codebase:vllm_generation_tokens_per_second:rate5m',
  ttftP95Seconds: 'codebase:vllm_ttft_seconds:p95_5m',
  tpotP95Seconds: 'codebase:vllm_tpot_seconds:p95_5m',
  specAcceptanceRatio: 'codebase:vllm_spec_acceptance_ratio:rate5m',
  alerts: 'ALERTS{alertstate="firing"}',
};

function cleanBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function finiteNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function queryPrometheus(baseUrl, expression, fetchImpl) {
  const url = new URL(`${baseUrl}/api/v1/query`);
  url.searchParams.set('query', expression);
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Prometheus returned HTTP ${response.status}`);
  const payload = await response.json();
  if (payload?.status !== 'success' || !Array.isArray(payload?.data?.result)) {
    throw new Error('Prometheus returned an invalid query response');
  }
  return payload.data.result;
}

function endpointRecord(records, instance) {
  if (!records.has(instance)) {
    records.set(instance, {
      instance,
      modelName: null,
      modelFamily: null,
      modelTier: null,
      up: false,
      running: 0,
      waiting: 0,
      kvCacheUsage: null,
      outputTokensPerSecond: null,
      ttftP95Seconds: null,
      tpotP95Seconds: null,
      specAcceptanceRatio: null,
    });
  }
  return records.get(instance);
}

/**
 * Build the compact admin health summary. Detailed time-series data remains in
 * Grafana; this response is intentionally bounded and contains no credentials,
 * target addresses, or raw Prometheus expressions.
 */
export async function getInferenceHealth({
  fetchImpl = globalThis.fetch,
  prometheusUrl = env.PROMETHEUS_ADMIN_URL,
  grafanaUrl = env.GRAFANA_ADMIN_URL,
  now = Date.now(),
} = {}) {
  const baseUrl = cleanBaseUrl(prometheusUrl);
  if (!baseUrl) {
    return {
      configured: false,
      status: 'unknown',
      endpoints: [],
      alerts: [],
      grafanaUrl: null,
      timestamp: new Date(now).toISOString(),
    };
  }

  const entries = await Promise.all(
    Object.entries(QUERIES).map(async ([key, expression]) => [
      key,
      await queryPrometheus(baseUrl, expression, fetchImpl),
    ]),
  );
  const results = Object.fromEntries(entries);
  const records = new Map();

  for (const [metricName, series] of Object.entries(results)) {
    if (metricName === 'alerts') continue;
    for (const sample of series) {
      const instance = String(sample?.metric?.instance || '').trim();
      if (!instance) continue;
      const record = endpointRecord(records, instance);
      record.modelName ??= sample.metric.model_name || null;
      record.modelFamily ??= sample.metric.model_family || null;
      record.modelTier ??= sample.metric.model_tier || null;
      const value = finiteNumber(sample?.value?.[1]);
      if (metricName === 'up') record.up = value === 1;
      else if (value !== null) record[metricName] = value;
    }
  }

  const alerts = results.alerts.map((sample) => ({
    name: sample.metric.alertname || 'Unknown alert',
    severity: sample.metric.severity || 'unknown',
    instance: sample.metric.instance || null,
  }));
  const endpoints = [...records.values()].sort((a, b) => a.instance.localeCompare(b.instance));
  const anyDown = endpoints.some((endpoint) => !endpoint.up);
  const anyCritical = alerts.some((alert) => alert.severity === 'critical');
  const anyWarning = alerts.some((alert) => alert.severity === 'warning');

  return {
    configured: true,
    status: anyDown || anyCritical ? 'down' : anyWarning ? 'degraded' : 'ok',
    endpoints,
    alerts,
    grafanaUrl: /^https:\/\//.test(String(grafanaUrl || '')) ? grafanaUrl : null,
    timestamp: new Date(now).toISOString(),
  };
}
