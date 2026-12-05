import { describe, expect, it } from 'vitest';
import { applyRequestHost, decideCanonicalRedirect, shouldApplyStagingNoindex } from './redirect';

describe('applyRequestHost', () => {
  it('replaces localhost with the browser-facing host', () => {
    const url = applyRequestHost(new URL('http://localhost:3000/sign-in'), 'codebase.design');
    expect(url.toString()).toBe('http://codebase.design/sign-in');
  });

  it('preserves the browser-facing port when present', () => {
    const url = applyRequestHost(new URL('http://localhost:3000/sign-in'), 'codebase.design:3004');
    expect(url.toString()).toBe('http://codebase.design:3004/sign-in');
  });
});

describe('decideCanonicalRedirect', () => {
  it('returns no redirect when the flag disables it', () => {
    const r = decideCanonicalRedirect({
      url: 'https://www.codebase.design/pricing',
      host: 'www.codebase.design',
      pathname: '/pricing',
      redirectsEnabled: false,
    });
    expect(r.redirectTo).toBeUndefined();
  });

  it('redirects www to apex with 308', () => {
    const r = decideCanonicalRedirect({
      url: 'https://www.codebase.design/pricing',
      host: 'www.codebase.design',
      pathname: '/pricing',
    });
    expect(r.redirectTo).toBe('https://codebase.design/pricing');
    expect(r.status).toBe(308);
  });

  it('strips trailing slash with 308', () => {
    const r = decideCanonicalRedirect({
      url: 'https://codebase.design/pricing/',
      host: 'codebase.design',
      pathname: '/pricing/',
    });
    expect(r.redirectTo).toBe('https://codebase.design/pricing');
    expect(r.status).toBe(308);
  });

  it('uses the request host when stripping a trailing slash behind a proxy', () => {
    const r = decideCanonicalRedirect({
      url: 'http://localhost:3000/pricing/',
      host: 'codebase.design',
      pathname: '/pricing/',
    });
    expect(r.redirectTo).toBe('http://codebase.design/pricing');
    expect(r.status).toBe(308);
  });

  it('strips multiple trailing slashes in one redirect', () => {
    const r = decideCanonicalRedirect({
      url: 'https://codebase.design/pricing//',
      host: 'codebase.design',
      pathname: '/pricing//',
    });
    expect(r.redirectTo).toBe('https://codebase.design/pricing');
  });

  it('leaves the root path unchanged', () => {
    const r = decideCanonicalRedirect({
      url: 'https://codebase.design/',
      host: 'codebase.design',
      pathname: '/',
    });
    expect(r.redirectTo).toBeUndefined();
  });

  it('skips api paths', () => {
    const r = decideCanonicalRedirect({
      url: 'https://codebase.design/api/auth/',
      host: 'codebase.design',
      pathname: '/api/auth/',
    });
    expect(r.redirectTo).toBeUndefined();
  });

  it('skips _next internals', () => {
    const r = decideCanonicalRedirect({
      url: 'https://codebase.design/_next/static/x/',
      host: 'codebase.design',
      pathname: '/_next/static/x/',
    });
    expect(r.redirectTo).toBeUndefined();
  });

  it('skips .well-known', () => {
    const r = decideCanonicalRedirect({
      url: 'https://codebase.design/.well-known/security.txt',
      host: 'codebase.design',
      pathname: '/.well-known/security.txt',
    });
    expect(r.redirectTo).toBeUndefined();
  });

  it('skips monitoring tunnel', () => {
    const r = decideCanonicalRedirect({
      url: 'https://codebase.design/monitoring/',
      host: 'codebase.design',
      pathname: '/monitoring/',
    });
    expect(r.redirectTo).toBeUndefined();
  });

  it('collapses www + trailing-slash into one canonical redirect', () => {
    const r = decideCanonicalRedirect({
      url: 'https://www.codebase.design/pricing/',
      host: 'www.codebase.design',
      pathname: '/pricing/',
    });
    expect(r.redirectTo).toBe('https://codebase.design/pricing');
    expect(r.status).toBe(308);
  });

  it('preserves query params while canonicalizing host and trailing slash', () => {
    const r = decideCanonicalRedirect({
      url: 'https://www.codebase.design/pricing/?ref=kaspa&utm_source=launch',
      host: 'www.codebase.design',
      pathname: '/pricing/',
    });
    expect(r.redirectTo).toBe('https://codebase.design/pricing?ref=kaspa&utm_source=launch');
    expect(r.status).toBe(308);
  });

  it('canonicalizes protected routes before auth can redirect them', () => {
    const r = decideCanonicalRedirect({
      url: 'https://www.codebase.design/settings/profile/',
      host: 'www.codebase.design',
      pathname: '/settings/profile/',
    });
    expect(r.redirectTo).toBe('https://codebase.design/settings/profile');
    expect(r.status).toBe(308);
  });

  it('redirects the settings subdomain root to the app settings shell', () => {
    const r = decideCanonicalRedirect({
      url: 'https://settings.codebase.design/',
      host: 'settings.codebase.design',
      pathname: '/',
    });
    expect(r.redirectTo).toBe('https://app.codebase.design/settings');
    expect(r.status).toBe(308);
  });

  it('preserves settings tabs on the settings subdomain', () => {
    const r = decideCanonicalRedirect({
      url: 'https://settings.codebase.design/settings/billing?ref=launch',
      host: 'settings.codebase.design',
      pathname: '/settings/billing',
    });
    expect(r.redirectTo).toBe('https://app.codebase.design/settings/billing?ref=launch');
    expect(r.status).toBe(308);
  });

  it('maps short settings subdomain paths into the app settings shell', () => {
    const r = decideCanonicalRedirect({
      url: 'https://settings.codebase.design/credentials/',
      host: 'settings.codebase.design',
      pathname: '/credentials/',
    });
    expect(r.redirectTo).toBe('https://app.codebase.design/settings/credentials');
    expect(r.status).toBe(308);
  });
});

describe('shouldApplyStagingNoindex', () => {
  it('returns true for preview', () => {
    expect(shouldApplyStagingNoindex('preview')).toBe(true);
  });

  it('returns true for development', () => {
    expect(shouldApplyStagingNoindex('development')).toBe(true);
  });

  it('returns false for production', () => {
    expect(shouldApplyStagingNoindex('production')).toBe(false);
  });

  it('returns false when env is unset (safer default: assume prod-like)', () => {
    expect(shouldApplyStagingNoindex(undefined)).toBe(false);
  });
});
