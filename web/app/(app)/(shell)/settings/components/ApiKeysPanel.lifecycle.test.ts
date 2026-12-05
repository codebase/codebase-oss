import { describe, expect, it } from 'vitest';
import { apiKeyLifecycle } from './ApiKeysPanel';

describe('apiKeyLifecycle', () => {
  it('distinguishes expired keys from active and non-expiring credentials', () => {
    const now = 1_000_000;
    expect(apiKeyLifecycle(null, now)).toBe('active');
    expect(apiKeyLifecycle(now + 1, now)).toBe('active');
    expect(apiKeyLifecycle(now, now)).toBe('expired');
    expect(apiKeyLifecycle(now - 1, now)).toBe('expired');
  });
});
