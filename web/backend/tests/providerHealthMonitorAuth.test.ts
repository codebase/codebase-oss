import { describe, expect, it } from 'vitest';

import {
  buildInferenceRequest,
  buildProbeRequest,
  isProviderStatusHealthyForRouting,
} from '../services/providerHealthMonitor.js';

const bearerProvider = {
  models: [{ id: 'q27fp8' }],
};

describe('provider health monitor authentication', () => {
  it('uses bearer auth for Anthropic-compatible providers that request it', () => {
    const probe = buildProbeRequest({
      apiKey: 'model-key',
      baseUrl: 'https://qwen.example',
      protocol: 'anthropic',
      authStyle: 'bearer',
    });
    const inference = buildInferenceRequest({
      apiKey: 'model-key',
      baseUrl: 'https://qwen.example',
      protocol: 'anthropic',
      authStyle: 'bearer',
      provider: bearerProvider,
    });

    expect(probe.headers.Authorization).toBe('Bearer model-key');
    expect(probe.headers).not.toHaveProperty('x-api-key');
    expect(inference?.headers.Authorization).toBe('Bearer model-key');
    expect(inference?.headers).not.toHaveProperty('x-api-key');
  });

  it('keeps x-api-key auth for native Anthropic providers', () => {
    const probe = buildProbeRequest({
      apiKey: 'anthropic-key',
      baseUrl: 'https://api.anthropic.com',
      protocol: 'anthropic',
    });
    const inference = buildInferenceRequest({
      apiKey: 'anthropic-key',
      baseUrl: 'https://api.anthropic.com',
      protocol: 'anthropic',
      provider: bearerProvider,
    });

    expect(probe.headers['x-api-key']).toBe('anthropic-key');
    expect(probe.headers).not.toHaveProperty('Authorization');
    expect(inference?.headers['x-api-key']).toBe('anthropic-key');
    expect(inference?.headers).not.toHaveProperty('Authorization');
  });
});

describe('provider routing eligibility', () => {
  it('allows an unknown provider during monitor startup', () => {
    expect(isProviderStatusHealthyForRouting(undefined)).toBe(true);
    expect(isProviderStatusHealthyForRouting({
      status: 'unknown',
      billingStatus: 'unknown',
      authStatus: 'unknown',
      recentErrorCount: 0,
    })).toBe(true);
  });

  it.each([
    [{ status: 'down', billingStatus: 'ok', authStatus: 'ok', recentErrorCount: 0 }, 'down'],
    [{ status: 'degraded', billingStatus: 'ok', authStatus: 'ok', recentErrorCount: 0 }, 'degraded'],
    [{ status: 'ok', billingStatus: 'billing_error', authStatus: 'ok', recentErrorCount: 0 }, 'billing'],
    [{ status: 'ok', billingStatus: 'ok', authStatus: 'auth_error', recentErrorCount: 0 }, 'auth'],
    [{ status: 'ok', billingStatus: 'ok', authStatus: 'ok', recentErrorCount: 1 }, 'recent inference error'],
  ])('rejects a provider with %s evidence (%s)', (status) => {
    expect(isProviderStatusHealthyForRouting(status)).toBe(false);
  });

  it('allows a provider only after all health signals are clean', () => {
    expect(isProviderStatusHealthyForRouting({
      status: 'ok',
      billingStatus: 'ok',
      authStatus: 'ok',
      recentErrorCount: 0,
    })).toBe(true);
  });
});
