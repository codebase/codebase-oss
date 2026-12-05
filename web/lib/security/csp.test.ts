import { afterEach, describe, expect, it } from 'vitest';
import nextConfig, { getCspConnectSrc } from '../../next.config';

describe('getCspConnectSrc', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('allows configured local backend and Convex origins in production preview', () => {
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'http://localhost:3001';
    process.env.NEXT_PUBLIC_CONVEX_URL = 'http://127.0.0.1:3232';

    const connectSrc = getCspConnectSrc('production');

    expect(connectSrc).toContain('http://localhost:3001');
    expect(connectSrc).toContain('ws://localhost:3001');
    expect(connectSrc).toContain('http://127.0.0.1:3232');
    expect(connectSrc).toContain('ws://127.0.0.1:3232');
    expect(connectSrc).not.toContain('http://localhost:*');
  });

  it('does not add non-local env URLs beyond the existing https and wss allowances', () => {
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'https://api.codebase.design';
    process.env.NEXT_PUBLIC_CONVEX_URL = 'https://convex.codebase.design';

    const connectSrc = getCspConnectSrc('production');

    expect(connectSrc).toEqual(["'self'", 'wss:', 'https:']);
  });

  it('emits the production security header bundle on all routes', async () => {
    const headers = await nextConfig.headers?.();
    const route = headers?.find((entry) => entry.source === '/:path*');
    const byKey = Object.fromEntries(route?.headers.map((header) => [header.key, header.value]) ?? []);

    expect(byKey['Strict-Transport-Security']).toBe('max-age=63072000; includeSubDomains; preload');
    expect(byKey['X-Content-Type-Options']).toBe('nosniff');
    expect(byKey['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(byKey['Permissions-Policy']).toBe('camera=(), microphone=(), geolocation=(), browsing-topics=()');
    expect(byKey['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(byKey['Content-Security-Policy']).toContain("default-src 'self'");
    expect(byKey['Content-Security-Policy']).toContain("frame-ancestors 'self'");
    expect(byKey['Content-Security-Policy']).toContain("object-src 'none'");
  });
});
