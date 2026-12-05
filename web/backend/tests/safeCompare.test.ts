/**
 * Secrets presented by callers (the gateway key, share tokens) are compared
 * in constant time, so response timing cannot reveal how much of a guess
 * matched.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { safeEqual } from '../lib/safeCompare.js';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('safeEqual', () => {
  it('matches equal strings only', () => {
    expect(safeEqual('secret-value', 'secret-value')).toBe(true);
    expect(safeEqual('secret-value', 'secret-valuf')).toBe(false);
    expect(safeEqual('secret', 'secret-value')).toBe(false);
    expect(safeEqual('', '')).toBe(false);
  });

  it('refuses non-strings', () => {
    expect(safeEqual(undefined as any, 'x')).toBe(false);
    expect(safeEqual('x', null as any)).toBe(false);
    expect(safeEqual(['x'] as any, 'x')).toBe(false);
  });

  it('is what the gateway key and share token checks use', () => {
    expect(read('../middleware/apiKeyAuth.js')).toMatch(/safeEqual\(raw, staticKey\)/);
    expect(read('../middleware/rateLimit.js')).toMatch(/safeEqual\(rawKey, process\.env\.GATEWAY_API_KEY\)/);
    expect(read('../lib/shareToken.js')).toMatch(/safeEqual\(token, expected\)/);
  });
});
