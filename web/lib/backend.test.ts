/**
 * Unit tests for lib/backend.ts
 * Tier 1 — Pure function, environment-dependent
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getBackendHttpBase, getBackendWsUrl, deriveWsUrlFromHttpBase } from './backend';

describe('getBackendHttpBase', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    delete process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE;
    delete process.env.NEXT_PUBLIC_BACKEND_HOST;
    delete process.env.NEXT_PUBLIC_BACKEND_HTTP_PORT;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
  });

  // In Node (no window), getBackendHttpBase uses the server-side path:
  //   return NEXT_PUBLIC_BACKEND_HTTP_BASE || 'http://127.0.0.1:3001'

  // Regression guard: the server-side loopback default must stay IPv4.
  // The backend binds env.HOST (default 0.0.0.0 — IPv4 only) while `localhost`
  // resolves to ::1 first, so an IPv6 attempt is refused outright and the
  // server-side fetch fails at connection level. Caddy pins 127.0.0.1:3001 for
  // the same reason. Do not "simplify" this back to localhost.
  it('should default to IPv4 loopback when no env set (server-side)', () => {
    const result = getBackendHttpBase();
    expect(result).toBe('http://127.0.0.1:3001');
  });

  it('should return explicit NEXT_PUBLIC_BACKEND_HTTP_BASE when set', () => {
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'https://api.example.com';
    const result = getBackendHttpBase();
    expect(result).toBe('https://api.example.com');
  });

  it('should ignore encrypted NEXT_PUBLIC_BACKEND_HTTP_BASE placeholders server-side', () => {
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'encrypted:not-a-url';
    const result = getBackendHttpBase();
    expect(result).toBe('http://127.0.0.1:3001');
  });

  it('should ignore encrypted NEXT_PUBLIC_BACKEND_HTTP_BASE placeholders client-side', () => {
    vi.stubGlobal('window', { location: { protocol: 'https:', hostname: 'localhost', origin: 'https://localhost' } });
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'encrypted:not-a-url';
    process.env.NEXT_PUBLIC_BACKEND_HOST = 'api.example.com';
    process.env.NEXT_PUBLIC_BACKEND_HTTP_PORT = '443';

    const result = getBackendHttpBase();

    expect(result).toBe('https://api.example.com:443');
  });

  it('should prefer NEXT_PUBLIC_API_BASE_URL over HTTP_BASE and host/port', () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = 'https://api.codebase.design';
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'https://legacy.example.com';
    expect(getBackendHttpBase()).toBe('https://api.codebase.design');
  });

  it('should ignore encrypted NEXT_PUBLIC_API_BASE_URL and fall back to legacy', () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = 'encrypted:not-a-url';
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE = 'https://legacy.example.com';
    expect(getBackendHttpBase()).toBe('https://legacy.example.com');
  });

  it('should always return a string starting with http', () => {
    const result = getBackendHttpBase();
    expect(result).toMatch(/^https?:\/\//);
  });

  it('falls back to the working same-origin API in a production browser', () => {
    vi.stubGlobal('window', {
      location: {
        protocol: 'https:',
        hostname: 'codebase.design',
        host: 'codebase.design',
        origin: 'https://codebase.design',
      },
    });

    expect(getBackendHttpBase()).toBe('https://codebase.design/api');
  });
});

describe('deriveWsUrlFromHttpBase', () => {
  it('should convert https base to wss with /ws path', () => {
    expect(deriveWsUrlFromHttpBase('https://api.codebase.design')).toBe('wss://api.codebase.design/ws');
  });

  it('should convert http base to ws with /ws path', () => {
    expect(deriveWsUrlFromHttpBase('http://localhost:3001')).toBe('ws://localhost:3001/ws');
  });

  it('should not double a trailing slash', () => {
    expect(deriveWsUrlFromHttpBase('https://api.codebase.design/')).toBe('wss://api.codebase.design/ws');
  });

  it('uses the origin WebSocket route when the HTTP base includes /api', () => {
    expect(deriveWsUrlFromHttpBase('https://codebase.design/api')).toBe('wss://codebase.design/ws');
  });
});

describe('getBackendWsUrl', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    delete process.env.NEXT_PUBLIC_BACKEND_WS_URL;
    delete process.env.NEXT_PUBLIC_BACKEND_HOST;
    delete process.env.NEXT_PUBLIC_BACKEND_WS_PORT;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
  });

  it('should prefer explicit NEXT_PUBLIC_BACKEND_WS_URL', () => {
    process.env.NEXT_PUBLIC_BACKEND_WS_URL = 'wss://custom.example.com/socket';
    process.env.NEXT_PUBLIC_API_BASE_URL = 'https://api.codebase.design';
    expect(getBackendWsUrl()).toBe('wss://custom.example.com/socket');
  });

  it('should derive wss://api.codebase.design/ws from the canonical base', () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = 'https://api.codebase.design';
    expect(getBackendWsUrl()).toBe('wss://api.codebase.design/ws');
  });

  it('should fall back to local ws://localhost:3001/ws when nothing is set', () => {
    expect(getBackendWsUrl()).toBe('ws://localhost:3001/ws');
  });

  it('falls back to the same-origin WebSocket in a production browser', () => {
    vi.stubGlobal('window', {
      location: {
        protocol: 'https:',
        hostname: 'codebase.design',
        host: 'codebase.design',
      },
    });

    expect(getBackendWsUrl()).toBe('wss://codebase.design/ws');
  });
});
