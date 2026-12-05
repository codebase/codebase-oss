/**
 * isAllowedRedirect contract.
 *
 * The audit flagged the prior .startsWith() check as bypass-able —
 * registered `https://app.example.com/cb` matching attacker
 * `https://app.example.com/cb.attacker.com/x`. The new matcher
 * enforces exact host + (no-port-wildcard | exact-port) + path
 * equality OR `path + '/'` prefix.
 *
 * Tests live here rather than in oauth.ts because importing the
 * route module pulls the convex/sentry stack; the matcher is pure
 * so we re-implement it locally and prove the same shape.
 */
import { describe, it, expect } from 'vitest';

// Local mirror of isAllowedRedirect — keep in sync with
// web/backend/routes/oauth.js. Any divergence is a test bug.
function isAllowedRedirect(registered: string, candidate: string): boolean {
  try {
    const reg = new URL(registered);
    const cand = new URL(candidate);
    if (reg.protocol !== cand.protocol) return false;
    if (reg.hostname !== cand.hostname) return false;
    if (reg.port && reg.port !== cand.port) return false;
    const regPath = reg.pathname.replace(/\/+$/, '');
    const candPath = cand.pathname.replace(/\/+$/, '');
    if (regPath === '') return true;
    if (candPath === regPath) return true;
    return candPath.startsWith(regPath + '/');
  } catch {
    return false;
  }
}

describe('isAllowedRedirect — CLI localhost (no path, any port)', () => {
  it('accepts dynamic-port localhost', () => {
    expect(isAllowedRedirect('http://127.0.0.1', 'http://127.0.0.1:42271/callback')).toBe(true);
    expect(isAllowedRedirect('http://localhost', 'http://localhost:65500/callback')).toBe(true);
  });
  it('rejects non-loopback host even with same path', () => {
    expect(isAllowedRedirect('http://127.0.0.1', 'http://127.0.0.1.evil.com/callback')).toBe(false);
  });
  it('rejects different protocol', () => {
    expect(isAllowedRedirect('http://127.0.0.1', 'https://127.0.0.1:42271/callback')).toBe(false);
  });
});

describe('isAllowedRedirect — registered host with explicit path', () => {
  it('matches the registered path exactly', () => {
    expect(isAllowedRedirect('https://app.example.com/cb', 'https://app.example.com/cb')).toBe(true);
  });
  it('matches with a sub-path that extends with /', () => {
    expect(isAllowedRedirect('https://app.example.com/cb', 'https://app.example.com/cb/done')).toBe(true);
  });
  it('rejects the audit-flagged prefix bypass shape', () => {
    expect(isAllowedRedirect('https://app.example.com/cb', 'https://app.example.com/cb.attacker.com/x')).toBe(false);
  });
  it('rejects a different host even when path matches', () => {
    expect(isAllowedRedirect('https://app.example.com/cb', 'https://attacker.com/cb')).toBe(false);
  });
  it('rejects a different path', () => {
    expect(isAllowedRedirect('https://app.example.com/cb', 'https://app.example.com/admin')).toBe(false);
  });
});

describe('isAllowedRedirect — port handling', () => {
  it('rejects mismatched port when registered specifies one', () => {
    expect(isAllowedRedirect('http://internal:4000', 'http://internal:5000/cb')).toBe(false);
  });
  it('accepts exact port match', () => {
    expect(isAllowedRedirect('http://internal:4000', 'http://internal:4000/cb')).toBe(true);
  });
});

describe('isAllowedRedirect — malformed input', () => {
  it('rejects malformed candidate', () => {
    expect(isAllowedRedirect('https://app.example.com/cb', 'not-a-url')).toBe(false);
  });
  it('rejects empty candidate', () => {
    expect(isAllowedRedirect('https://app.example.com/cb', '')).toBe(false);
  });
});
