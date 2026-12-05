import { describe, expect, it, vi } from 'vitest';
import {
  directPreviewProbe,
  platformPreviewProbe,
  previewOriginProjectId,
  previewResponseIsUsable,
  previewStartupProbe,
  waitForPreviewStartup,
} from './previewStartup';

vi.mock('@/lib/backend', () => ({
  backendFetch: vi.fn(),
  getBackendHttpBase: () => 'https://codebase.design/api',
}));

const PRIVATE_URL = 'https://p-433ada42.codebase.tools/preview/433ada42/';

describe('preview startup readiness', () => {
  it('rejects gateway and route fallback responses', async () => {
    expect(await previewResponseIsUsable(new Response('Bad gateway', { status: 502 }))).toBe(false);
    expect(await previewResponseIsUsable(new Response('502 Bad Gateway', { status: 200 }))).toBe(false);
    expect(await previewResponseIsUsable(new Response('Cannot GET /preview/example/', { status: 200 }))).toBe(false);
  });

  it('accepts the first usable application response', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }))
      .mockResolvedValueOnce(new Response('<main>Current app</main>', { status: 200 }));
    const sleep = vi.fn().mockResolvedValue(undefined);

    await expect(waitForPreviewStartup({
      probe: directPreviewProbe('/preview/example/', fetchImpl),
      signal: controller.signal,
      sleep,
      maxAttempts: 3,
    })).resolves.toBe(true);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenLastCalledWith('/preview/example/', expect.objectContaining({
      cache: 'no-store',
      method: 'GET',
      signal: controller.signal,
    }));
  });

  it('stops without another request when the workspace leaves the build', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn().mockResolvedValue(new Response('Bad gateway', { status: 502 }));
    const sleep = vi.fn(async (_delayMs: number, signal: AbortSignal) => {
      controller.abort();
      expect(signal.aborted).toBe(true);
    });

    await expect(waitForPreviewStartup({
      probe: directPreviewProbe('/preview/example/', fetchImpl),
      signal: controller.signal,
      sleep,
      maxAttempts: 3,
    })).resolves.toBe(false);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('gives up after the budget without aborting, so the caller can show a terminal state', async () => {
    const controller = new AbortController();
    const probe = vi.fn().mockResolvedValue(false);
    const sleep = vi.fn().mockResolvedValue(undefined);

    await expect(waitForPreviewStartup({ probe, signal: controller.signal, sleep, maxAttempts: 4 })).resolves.toBe(false);
    expect(probe).toHaveBeenCalledTimes(4);
    expect(sleep).toHaveBeenCalledTimes(3);
    expect(controller.signal.aborted).toBe(false);
  });
});

describe('private preview origin readiness', () => {
  it('recognises only the project preview origin', () => {
    expect(previewOriginProjectId(PRIVATE_URL, 'codebase.tools')).toBe('433ada42');
    expect(previewOriginProjectId('/preview/433ada42/', 'codebase.tools')).toBeNull();
    expect(previewOriginProjectId(PRIVATE_URL, '')).toBeNull();
    expect(previewOriginProjectId('https://p-deadbeef.codebase.tools/preview/433ada42/', 'codebase.tools')).toBeNull();
  });

  it('asks the platform as the owner instead of fetching the private origin', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({ ready: true }));
    const directFetchImpl = vi.fn();
    const controller = new AbortController();
    const probe = platformPreviewProbe({ projectId: '433ada42', previewUrl: PRIVATE_URL, fetchImpl, directFetchImpl });

    await expect(probe(controller.signal)).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://codebase.design/api/project/433ada42/preview-readiness',
      expect.objectContaining({ method: 'GET', cache: 'no-store', signal: controller.signal }),
    );
    expect(directFetchImpl).not.toHaveBeenCalled();
  });

  it('asks about a module inside the preview by relative path', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({ ready: false }));
    const probe = platformPreviewProbe({ projectId: '433ada42', path: 'src/App.tsx', previewUrl: PRIVATE_URL, fetchImpl });

    await expect(probe(new AbortController().signal)).resolves.toBe(false);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      'https://codebase.design/api/project/433ada42/preview-readiness?path=src%2FApp.tsx',
    );
  });

  it('falls back to the public preview for a viewer the platform refuses', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({ error: 'project not found' }, { status: 404 }));
    const directFetchImpl = vi.fn().mockResolvedValue(new Response('<main>app</main>'));
    const probe = platformPreviewProbe({ projectId: '433ada42', previewUrl: PRIVATE_URL, fetchImpl, directFetchImpl });

    await expect(probe(new AbortController().signal)).resolves.toBe(true);
    expect(directFetchImpl).toHaveBeenCalledWith(PRIVATE_URL, expect.objectContaining({ method: 'GET' }));
  });

  it('treats a platform error as not ready yet', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('down', { status: 502 }));
    const directFetchImpl = vi.fn();
    const probe = platformPreviewProbe({ projectId: '433ada42', previewUrl: PRIVATE_URL, fetchImpl, directFetchImpl });

    await expect(probe(new AbortController().signal)).resolves.toBe(false);
    expect(directFetchImpl).not.toHaveBeenCalled();
  });

  it('uses the platform check when PREVIEW_DOMAIN is set and the direct path in dev', async () => {
    const { backendFetch } = await import('@/lib/backend');
    const platformFetch = vi.mocked(backendFetch).mockResolvedValue(Response.json({ ready: true }));
    const directFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<main>app</main>'));
    const signal = new AbortController().signal;

    await expect(previewStartupProbe({ previewUrl: PRIVATE_URL, domain: 'codebase.tools' })(signal)).resolves.toBe(true);
    expect(platformFetch).toHaveBeenCalledWith(
      'https://codebase.design/api/project/433ada42/preview-readiness',
      expect.anything(),
    );
    expect(directFetch).not.toHaveBeenCalled();

    platformFetch.mockClear();
    await expect(previewStartupProbe({ previewUrl: '/preview/433ada42/', path: 'src/App.tsx', domain: '' })(signal)).resolves.toBe(true);
    expect(platformFetch).not.toHaveBeenCalled();
    expect(directFetch).toHaveBeenCalledWith('/preview/433ada42/src/App.tsx', expect.objectContaining({ method: 'GET' }));
    directFetch.mockRestore();
  });
});
