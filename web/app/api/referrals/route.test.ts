import { afterEach, describe, expect, it, vi } from 'vitest';

describe('referrals API proxy', () => {
  const originalPrivateBackendBase = process.env.BACKEND_HTTP_BASE;
  const originalBackendBase = process.env.NEXT_PUBLIC_BACKEND_URL;

  afterEach(() => {
    process.env.BACKEND_HTTP_BASE = originalPrivateBackendBase;
    process.env.NEXT_PUBLIC_BACKEND_URL = originalBackendBase;
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('treats encrypted backend placeholders as unavailable for pending-ref', async () => {
    process.env.NEXT_PUBLIC_BACKEND_URL = 'encrypted:not-a-url';
    vi.resetModules();
    const { GET } = await import('./[...path]/route');

    const response = await GET(
      new Request('http://127.0.0.1:3004/api/referrals/me/pending-ref'),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ code: null });
  });

  it('does not recurse through a public same-origin backend URL', async () => {
    delete process.env.BACKEND_HTTP_BASE;
    process.env.NEXT_PUBLIC_BACKEND_URL = 'https://codebase.design/api';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ error: 'Unauthorized' }, { status: 401 }),
    );
    vi.resetModules();
    const { GET } = await import('./[...path]/route');

    const response = await GET(
      new Request('https://codebase.design/api/referrals/me'),
    );

    expect(response.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('http://127.0.0.1:3001/api/referrals/me'),
      expect.any(Object),
    );
  });
});
