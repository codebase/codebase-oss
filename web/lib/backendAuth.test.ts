import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __resetBackendAuthTokenCacheForTests,
  buildBackendBearerSubprotocol,
  getBackendAuthToken,
  readAnonUserId,
  TOKEN_FAILURE_BACKOFF_MS,
  TOKEN_FETCH_TIMEOUT_MS,
} from './backendAuth';

afterEach(() => {
  vi.unstubAllGlobals();
  __resetBackendAuthTokenCacheForTests();
  globalThis.localStorage?.clear();
});

describe('backend auth helpers', () => {
  it('fetches and caches the short-lived backend JWT', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ token: 'header.payload.signature', expiresAt: Date.now() + 600_000 }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBackendAuthToken()).resolves.toBe('header.payload.signature');
    await expect(getBackendAuthToken()).resolves.toBe('header.payload.signature');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/trpc-token', {
      credentials: 'same-origin',
      signal: expect.any(AbortSignal),
    });
  });

  it('backs off briefly after a failed lookup, then retries', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'boom' }) })
      .mockResolvedValue({
        ok: true,
        json: async () => ({ token: 'header.payload.signature', expiresAt: Date.now() + 600_000 }),
      });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBackendAuthToken()).resolves.toBeNull();
    await expect(getBackendAuthToken()).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(TOKEN_FAILURE_BACKOFF_MS + 1);
    await expect(getBackendAuthToken()).resolves.toBe('header.payload.signature');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('does not cache a signed-out answer, so the first call after sign-in gets a token', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ token: null, expiresAt: 0 }) })
      .mockResolvedValue({
        ok: true,
        json: async () => ({ token: 'header.payload.signature', expiresAt: Date.now() + 600_000 }),
      });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBackendAuthToken()).resolves.toBeNull();
    await expect(getBackendAuthToken()).resolves.toBe('header.payload.signature');
  });

  it('shares one in-flight lookup between concurrent callers', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ token: 'header.payload.signature', expiresAt: Date.now() + 600_000 }),
    });
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([getBackendAuthToken(), getBackendAuthToken()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('allows a slow token route several seconds before aborting', () => {
    expect(TOKEN_FETCH_TIMEOUT_MS).toBeGreaterThanOrEqual(5_000);
  });

  it('wraps websocket bearer tokens as a valid subprotocol', () => {
    expect(buildBackendBearerSubprotocol('header.payload.signature')).toBe('bearer.header.payload.signature');
    expect(buildBackendBearerSubprotocol('bad token')).toBeUndefined();
    expect(buildBackendBearerSubprotocol(null)).toBeUndefined();
  });

  it('reads only persisted anonymous user IDs', () => {
    globalThis.localStorage.setItem('codebase_anon_id', 'anon_12345678-1234-1234-1234-123456789abc');
    expect(readAnonUserId()).toBe('anon_12345678-1234-1234-1234-123456789abc');

    globalThis.localStorage.setItem('codebase_anon_id', 'user@example.com');
    expect(readAnonUserId()).toBeNull();
  });
});
