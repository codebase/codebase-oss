/**
 * The deploy OAuth redirect_uri must resolve from the env vars deployments
 * actually set. It used to read only NEXT_PUBLIC_BACKEND_HTTP_URL, which no
 * env file defines, so production threw on every connect attempt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/convexClient.js', () => ({ convexQuery: vi.fn(), convexMutation: vi.fn() }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  getSessionExternalId: vi.fn(),
}));

// @ts-expect-error JS module without types
import { backendUrl } from '../routes/deployOauth.js';

const KEYS = ['NEXT_PUBLIC_BACKEND_HTTP_URL', 'NEXT_PUBLIC_BACKEND_HTTP_BASE', 'PUBLIC_BACKEND_HOST', 'NODE_ENV'] as const;
const saved: Record<string, string | undefined> = {};
const req = { protocol: 'http', get: () => 'localhost:3001' };

beforeEach(() => {
  for (const key of KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});
afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('deploy OAuth backendUrl', () => {
  it('prefers the explicit NEXT_PUBLIC_BACKEND_HTTP_URL override', () => {
    process.env.NEXT_PUBLIC_BACKEND_HTTP_URL = 'https://override.example';
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'https://api.codebase.design';
    expect(backendUrl(req)).toBe('https://override.example');
  });

  it('falls back to NEXT_PUBLIC_BACKEND_HTTP_BASE, trimming a trailing slash', () => {
    process.env.NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'https://api.codebase.design/';
    expect(backendUrl(req)).toBe('https://api.codebase.design');
  });

  it('skips a still-encrypted placeholder and uses the public backend host', () => {
    process.env.NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'encrypted:BNA0avoHA2KEoyuLgfBC6dD';
    process.env.PUBLIC_BACKEND_HOST = 'api.codebase.design';
    expect(backendUrl(req)).toBe('https://api.codebase.design');
  });

  it('never trusts the request Host header in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() => backendUrl(req)).toThrow(/must be set in production/);
  });

  it('uses the request host only outside production', () => {
    process.env.NODE_ENV = 'development';
    expect(backendUrl(req)).toBe('http://localhost:3001');
  });
});
