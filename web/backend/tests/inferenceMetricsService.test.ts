import { describe, expect, it, vi } from 'vitest';
import { getInferenceHealth } from '../services/inferenceMetricsService.js';

function sample(metric: Record<string, string>, value: number) {
  return { metric, value: [1_785_000_000, String(value)] };
}

function fetchFor(results: Record<string, unknown[]>) {
  return vi.fn(async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    const query = url.searchParams.get('query') ?? '';
    const result = results[query] ?? [];
    return new Response(JSON.stringify({ status: 'success', data: { result } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

describe('getInferenceHealth', () => {
  it('returns an explicit unconfigured shape without querying the network', async () => {
    const fetchImpl = vi.fn();
    const result = await getInferenceHealth({
      prometheusUrl: undefined,
      fetchImpl,
      now: 1_785_000_000_000,
    });

    expect(result).toMatchObject({
      configured: false,
      status: 'unknown',
      endpoints: [],
      alerts: [],
      grafanaUrl: null,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('combines bounded Prometheus samples by endpoint', async () => {
    const labels = {
      instance: 'qwen27b',
      model_name: 'q27fp8',
      model_family: 'qwen',
      model_tier: 'planner',
    };
    const fetchImpl = fetchFor({
      'up{job="vllm"}': [sample(labels, 1)],
      'vllm:num_requests_running{job="vllm"}': [sample(labels, 2)],
      'vllm:num_requests_waiting{job="vllm"}': [sample(labels, 1)],
      'vllm:kv_cache_usage_perc{job="vllm"}': [sample(labels, 0.42)],
      'codebase:vllm_generation_tokens_per_second:rate5m': [sample(labels, 81.5)],
      'codebase:vllm_ttft_seconds:p95_5m': [sample(labels, 0.7)],
      'codebase:vllm_tpot_seconds:p95_5m': [sample(labels, 0.0095)],
      'codebase:vllm_spec_acceptance_ratio:rate5m': [sample(labels, 0.88)],
      'ALERTS{alertstate="firing"}': [],
    });

    const result = await getInferenceHealth({
      prometheusUrl: 'http://10.11.40.30:9090/',
      grafanaUrl: 'https://grafana.codebase.tools/d/codebase-vllm-fleet',
      fetchImpl,
      now: 1_785_000_000_000,
    });

    expect(result.status).toBe('ok');
    expect(result.grafanaUrl).toBe('https://grafana.codebase.tools/d/codebase-vllm-fleet');
    expect(result.endpoints).toEqual([
      expect.objectContaining({
        instance: 'qwen27b',
        modelName: 'q27fp8',
        up: true,
        running: 2,
        waiting: 1,
        kvCacheUsage: 0.42,
        outputTokensPerSecond: 81.5,
        ttftP95Seconds: 0.7,
        tpotP95Seconds: 0.0095,
        specAcceptanceRatio: 0.88,
      }),
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(9);
  });

  it('marks the fleet down for a down endpoint or critical alert', async () => {
    const fetchImpl = fetchFor({
      'up{job="vllm"}': [sample({ instance: 'deepseek-v4-flash' }, 0)],
      'ALERTS{alertstate="firing"}': [
        sample({
          alertname: 'VllmEndpointDown',
          severity: 'critical',
          instance: 'deepseek-v4-flash',
        }, 1),
      ],
    });
    const result = await getInferenceHealth({
      prometheusUrl: 'http://prometheus.internal:9090',
      fetchImpl,
    });

    expect(result.status).toBe('down');
    expect(result.alerts).toEqual([{
      name: 'VllmEndpointDown',
      severity: 'critical',
      instance: 'deepseek-v4-flash',
    }]);
  });

  it('does not return a non-HTTPS Grafana URL', async () => {
    const result = await getInferenceHealth({
      prometheusUrl: 'http://prometheus.internal:9090',
      grafanaUrl: 'http://127.0.0.1:3000',
      fetchImpl: fetchFor({}),
    });
    expect(result.grafanaUrl).toBeNull();
  });

  it('rejects an invalid Prometheus response', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await expect(getInferenceHealth({
      prometheusUrl: 'http://prometheus.internal:9090',
      fetchImpl,
    })).rejects.toThrow('invalid query response');
  });
});
