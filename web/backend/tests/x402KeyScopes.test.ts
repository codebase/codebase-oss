/**
 * A paying agent must be able to follow what it bought. The stranger-agent run
 * on 2026-10-05 got 403s reading its balance and could not poll deploys.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error JS module without types
import { X402_KEY_SCOPES } from '../middleware/x402Gate.js';
import { readFileSync } from 'node:fs';

describe('x402 wallet key scopes', () => {
  it('can build, publish, follow deploys and read its balance', () => {
    for (const scope of ['builds:read', 'builds:write', 'projects:read', 'deploys:read', 'deploys:write', 'billing:read']) {
      expect(X402_KEY_SCOPES, scope).toContain(scope);
    }
    const credits = readFileSync(new URL('../routes/v1/credits.js', import.meta.url), 'utf8');
    expect(credits).toContain("router.get('/api/v1/credits/balance', requireApiKey({ anyScopes: ['credits', 'billing:read'] })");
  });

  it('never gets admin or chat scopes', () => {
    expect(X402_KEY_SCOPES.some((s: string) => s.startsWith('admin') || s.startsWith('chat'))).toBe(false);
  });
});
