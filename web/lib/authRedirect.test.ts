import { describe, it, expect } from 'vitest';
import {
  resolveSameOriginPath,
  resolveSignInRedirect,
  safeReturnPath,
  type RedirectEnv,
} from './authRedirect';

const BASE = 'https://codebase.dev';
const ENV_OFF: RedirectEnv = {
  tauriRuntimeEnabled: false,
  tauriOAuthCallback: 'codebase://auth/callback',
};
const ENV_ON: RedirectEnv = {
  tauriRuntimeEnabled: true,
  tauriOAuthCallback: 'codebase://auth/callback',
};

describe('resolveSignInRedirect', () => {
  it('resolves relative URLs against baseUrl', () => {
    expect(resolveSignInRedirect('/dashboard', BASE, ENV_OFF)).toBe(`${BASE}/dashboard`);
  });

  it('allows same-origin absolute URLs', () => {
    expect(resolveSignInRedirect(`${BASE}/welcome`, BASE, ENV_OFF)).toBe(`${BASE}/welcome`);
  });

  it('blocks cross-origin URLs and collapses to baseUrl', () => {
    expect(resolveSignInRedirect('https://evil.example/steal', BASE, ENV_OFF)).toBe(BASE);
  });

  it('rejects custom-protocol URLs when Tauri flag is off', () => {
    expect(resolveSignInRedirect('codebase://auth/callback', BASE, ENV_OFF)).toBe(BASE);
    expect(resolveSignInRedirect('codebase://auth/callback?code=abc', BASE, ENV_OFF)).toBe(BASE);
  });

  it('accepts the exact configured custom-protocol URL when flag is on', () => {
    expect(resolveSignInRedirect('codebase://auth/callback', BASE, ENV_ON)).toBe(
      'codebase://auth/callback',
    );
  });

  it('accepts the custom-protocol URL with query params when flag is on', () => {
    const target = 'codebase://auth/callback?code=abc&state=xyz';
    expect(resolveSignInRedirect(target, BASE, ENV_ON)).toBe(target);
  });

  it('accepts the custom-protocol URL with a fragment when flag is on', () => {
    const target = 'codebase://auth/callback#access_token=abc';
    expect(resolveSignInRedirect(target, BASE, ENV_ON)).toBe(target);
  });

  it('rejects a different custom-protocol than the configured one', () => {
    expect(resolveSignInRedirect('evil://auth/callback', BASE, ENV_ON)).toBe(BASE);
  });

  it('rejects a similarly-named scheme that is not exactly the configured one', () => {
    // A scheme that PREFIX-matches must not bypass — startsWith is anchored on
    // `${allowed}?` / `${allowed}#`, not on a substring.
    expect(
      resolveSignInRedirect('codebase://auth/callback-evil', BASE, ENV_ON),
    ).toBe(BASE);
  });

  it('handles malformed absolute URLs by collapsing to baseUrl', () => {
    expect(resolveSignInRedirect('http://[::1::not-a-url', BASE, ENV_OFF)).toBe(BASE);
  });

  it('respects a custom configured callback URL', () => {
    const customEnv: RedirectEnv = {
      tauriRuntimeEnabled: true,
      tauriOAuthCallback: 'myapp://oauth',
    };
    expect(resolveSignInRedirect('myapp://oauth?code=1', BASE, customEnv)).toBe('myapp://oauth?code=1');
    expect(resolveSignInRedirect('codebase://auth/callback', BASE, customEnv)).toBe(BASE);
  });
});

describe('safeReturnPath', () => {
  const ORIGIN = 'https://codebase.design';

  it.each([
    ['/checkout?plan=builder', '/checkout?plan=builder'],
    ['/workspace/abc#chat', '/workspace/abc#chat'],
    ['https://codebase.design/login?state=x', '/login?state=x'],
    ['/%5Cevil.com', '/%5Cevil.com'],
  ])('keeps same-origin path %s', (raw, expected) => {
    expect(safeReturnPath(raw, ORIGIN)).toBe(expected);
  });

  it.each([
    '//evil.com',
    '/\\evil.com',
    '/\t/evil.com',
    decodeURIComponent('/%09/evil.com'),
    '/\n/evil.com',
    '\u0000//evil.com',
    '/.//evil.com',
    'https://evil.com',
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,hi',
    '',
    null,
    undefined,
  ])('falls back to /workspace for %j', (raw) => {
    expect(safeReturnPath(raw, ORIGIN)).toBe('/workspace');
  });

  it('never returns a protocol-relative path', () => {
    expect(safeReturnPath('/%09/evil.com', ORIGIN).startsWith('//')).toBe(false);
  });

  it('falls back when the origin is missing or malformed', () => {
    expect(safeReturnPath('/workspace/x', '')).toBe('/workspace');
    expect(safeReturnPath('/workspace/x', 'not a url')).toBe('/workspace');
  });
});

describe('resolveSameOriginPath', () => {
  it('preserves a same-origin CLI authorization request as an internal path', () => {
    expect(resolveSameOriginPath(
      'https://codebase.design/login?client_id=codebase-cli&state=abc',
      'https://codebase.design',
    )).toBe('/login?client_id=codebase-cli&state=abc');
  });

  it('rejects cross-origin, malformed, and unconfigured return URLs', () => {
    expect(resolveSameOriginPath('https://evil.example/login', 'https://codebase.design')).toBeNull();
    expect(resolveSameOriginPath('http://[bad', 'https://codebase.design')).toBeNull();
    expect(resolveSameOriginPath('/login', undefined)).toBeNull();
  });
});
