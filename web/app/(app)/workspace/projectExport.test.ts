import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetBackendAuthTokenCacheForTests } from '@/lib/backendAuth';
import { requestProjectExport } from './projectExport';

afterEach(() => {
  vi.unstubAllGlobals();
  __resetBackendAuthTokenCacheForTests();
});

function stubFetch(exportStatus: number, token: string | null) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === '/api/trpc-token') {
      return token
        ? { ok: true, json: async () => ({ token, expiresAt: Date.now() + 600_000 }) }
        : { ok: false, json: async () => ({}) };
    }
    return new Response(exportStatus === 200 ? 'zip' : '{}', { status: exportStatus });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('requestProjectExport', () => {
  it('sends the backend token and the cookie with the export request', async () => {
    const fetchMock = stubFetch(200, 'header.payload.signature');
    const onSignIn = vi.fn();

    const response = await requestProjectExport('proj 1', onSignIn);

    expect(response?.status).toBe(200);
    expect(onSignIn).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls.find(([u]) => String(u).includes('/export'))!;
    expect(String(url)).toMatch(/\/project\/proj%201\/export$/);
    expect((init as RequestInit).credentials).toBe('include');
    expect(new Headers((init as RequestInit).headers).get('Authorization')).toBe('Bearer header.payload.signature');
  });

  it('opens sign-in on a 401 instead of reporting a failed download', async () => {
    stubFetch(401, null);
    const onSignIn = vi.fn();

    await expect(requestProjectExport('p', onSignIn)).resolves.toBeNull();
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('leaves other failures to the caller', async () => {
    stubFetch(500, 'tok');
    const onSignIn = vi.fn();

    const response = await requestProjectExport('p', onSignIn);
    expect(response?.status).toBe(500);
    expect(onSignIn).not.toHaveBeenCalled();
  });
});
