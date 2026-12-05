/**
 * Dead-account responses from every provider we route to must trip the
 * unavailable breaker, not the retry-then-fallback path. Evidence: prod
 * 2026-09-28, GLM 5.2 builds kept running on MiniMax because the plan had
 * expired; the other providers phrase the same state differently.
 */
import { describe, expect, it } from 'vitest';
import { classifyProviderError, detectProviderExhaustion } from '../agent/providerErrors.js';

const dead: Array<[string, number, string]> = [
  ['Zhipu 1309 with a numeric code', 429, '{"error":{"code":1309,"message":"expired"}}'],
  ['Zhipu arrears in Chinese', 429, '{"error":{"code":"1113","message":"余额不足或无可用资源包,请充值。"}}'],
  ['Zhipu expired plan in Chinese', 400, '{"error":{"message":"您的套餐已过期"}}'],
  ['Moonshot suspended account', 429, '{"error":{"message":"Your account org-abc <ak-def> is suspended, please check your plan and billing details","type":"exceeded_current_quota_error"}}'],
  ['Moonshot quota error type', 429, '{"error":{"message":"denied","type":"exceeded_current_quota_error"}}'],
  ['MiniMax insufficient balance', 500, '{"base_resp":{"status_code":1008,"status_msg":"insufficient balance"}}'],
  ['MiniMax 1008 code alone', 500, '{"base_resp":{"status_code":1008,"status_msg":"error"}}'],
  ['Xiaomi MiMo balance wording', 403, '{"error":{"message":"Your account balance is insufficient"}}'],
  ['subscription has expired', 429, '{"error":{"message":"Your subscription has expired"}}'],
  ['Cerebras 402', 402, '{"message":"Payment required"}'],
  ['out of credits', 429, '{"message":"Your organization has run out of credits"}'],
];

describe('provider dead-account coverage', () => {
  it.each(dead)('%s trips the breaker', (_name, status, body) => {
    expect(detectProviderExhaustion(status, body, { credentialsCount: false })).not.toBeNull();
  });

  it.each(dead)('%s is redacted as billing', (_name, status, body) => {
    expect(classifyProviderError(`provider API error ${status}: ${body}`).category).toBe('billing');
  });

  it('still leaves plain rate limits retryable', () => {
    expect(detectProviderExhaustion(429, '{"error":{"message":"Rate limit reached for requests","type":"rate_limit_error"}}')).toBeNull();
    expect(detectProviderExhaustion(429, '{"base_resp":{"status_code":1002,"status_msg":"rate limit exceeded(RPM)"}}')).toBeNull();
    expect(detectProviderExhaustion(429, '{"error":{"code":"1302","message":"您的账户已达到速率限制"}}')).toBeNull();
  });
});
