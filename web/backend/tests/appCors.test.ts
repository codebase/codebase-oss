import { describe, expect, it } from 'vitest';

import {
  buildDefaultCorsOrigins,
  corsOptionsFor,
  hasDedicatedApiRateLimit,
  isOriginAllowed,
} from '../app.js';

describe('app CORS origins', () => {
  it('allows local preview module requests from localhost and 127.0.0.1', () => {
    expect(isOriginAllowed('http://localhost:3001')).toBe(true);
    expect(isOriginAllowed('http://127.0.0.1:3001')).toBe(true);
  });

  it('keeps localhost out of the production allowlist even when configured', () => {
    const origins = buildDefaultCorsOrigins({
      nodeEnv: 'production',
      publicHost: 'api.codebase.design',
      configuredOrigins: 'http://localhost:3000,https://docs.codebase.design,https://partner.example',
    });

    expect(origins).toContain('https://codebase.design');
    expect(origins).toContain('https://app.codebase.design');
    expect(origins).toContain('https://settings.codebase.design');
    expect(origins).toContain('https://docs.codebase.design');
    expect(origins).toContain('https://api.codebase.design');
    expect(origins).toContain('https://partner.example');
    expect(origins).not.toContain('http://localhost:3000');
    expect(origins).not.toContain('http://127.0.0.1:3000');
  });

  it('allows CLI and native requests that do not send a browser Origin header', () => {
    expect(isOriginAllowed(undefined)).toBe(true);
    expect(isOriginAllowed('')).toBe(true);
  });
});

describe('per-path CORS policy', () => {
  it('accepts the published-site pageview beacon from any origin, without credentials', () => {
    const opts: any = corsOptionsFor('/api/published-analytics/pageview');
    expect(opts.origin).toBe(true);
    expect(opts.credentials).toBeFalsy();
    expect(opts.methods).toEqual(['POST', 'OPTIONS']);
  });

  it('keeps the authenticated analytics summary on the strict allowlist', () => {
    const opts: any = corsOptionsFor('/api/published-analytics/abc123/summary');
    expect(opts.credentials).toBe(true);
    expect(typeof opts.origin).toBe('function');
  });

  it('applies the beacon policy to the edge-stripped pageview path only', () => {
    const beacon: any = corsOptionsFor('/published-analytics/pageview');
    expect(beacon.origin).toBe(true);
    expect(beacon.credentials).toBeFalsy();
    expect(beacon.methods).toEqual(['POST', 'OPTIONS']);

    const summary: any = corsOptionsFor('/published-analytics/abc123/summary');
    expect(summary.credentials).toBe(true);
    expect(typeof summary.origin).toBe('function');
  });

  it('lets browser-based MCP clients register and exchange codes without credentials', () => {
    for (const path of ['/api/oauth/register', '/oauth/register', '/api/oauth/token', '/oauth/token']) {
      const opts: any = corsOptionsFor(path);
      expect(opts.origin).toBe(true);
      expect(opts.credentials).toBeFalsy();
      expect(opts.methods).toEqual(['POST', 'OPTIONS']);
    }
    // The consent endpoints ride the owner's session cookie: allowlist only.
    expect((corsOptionsFor('/api/oauth/connect') as any).credentials).toBe(true);
    expect((corsOptionsFor('/oauth/connect') as any).credentials).toBe(true);
  });

  it('still reflects any origin for preview assets and nothing else', () => {
    expect((corsOptionsFor('/preview/abc/index.js') as any).origin).toBe(true);
    expect(typeof (corsOptionsFor('/api/v1/builds') as any).origin).toBe('function');
  });
});

describe('API rate-limit routing', () => {
  it('keeps dedicated API families out of the global catch-all', () => {
    for (const originalUrl of [
      '/api/v1/builds/session/status',
      '/api/v1/deploys',
      '/api/v1/search',
      '/api/referrals/stats',
      '/api/sessions/save?project=x',
      '/api/mcp',
    ]) {
      expect(hasDedicatedApiRateLimit({ originalUrl })).toBe(true);
    }
    expect(hasDedicatedApiRateLimit({ originalUrl: '/api/v1/projects' })).toBe(false);
  });
});
