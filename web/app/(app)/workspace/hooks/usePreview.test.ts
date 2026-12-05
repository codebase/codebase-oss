// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const queryState = vi.hoisted(() => ({ project: null as Record<string, unknown> | null }));

vi.mock('convex/react', () => ({
  useQuery: () => queryState.project,
}));
vi.mock('@/convex/_generated/api', () => ({
  api: { projects: { get: 'projects:get' } },
}));
vi.mock('../utils', () => ({
  getBackendHttpBase: () => 'http://127.0.0.1:3001',
}));
const backendFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/backend', () => ({
  backendFetch: (...args: unknown[]) => backendFetch(...args),
  getBackendHttpBase: () => 'http://127.0.0.1:3001',
}));

import { fallbackReadyPreviewState, sanitizePreviewErrors, usePreview } from './usePreview';

describe('fallbackReadyPreviewState', () => {
  it.each(['nextjs', 'fullstack', 'node-backend'])(
    'uses the preview root for %s projects while Convex catches up',
    (projectType) => {
      expect(fallbackReadyPreviewState(projectType)).toEqual({
        proxyMode: true,
        entry: '',
      });
    },
  );

  it.each(['static', 'built-frontend', 'vite', undefined])(
    'uses index.html for non-proxy project type %s',
    (projectType) => {
      expect(fallbackReadyPreviewState(projectType)).toEqual({
        proxyMode: false,
        entry: 'index.html',
      });
    },
  );
});

describe('usePreview WebSocket completion fast path', () => {
  beforeEach(() => {
    queryState.project = {
      projectId: 'finance-project',
      type: 'nextjs',
      status: 'completed',
      previewState: { status: 'building' },
    };
  });

  it('uses the validator-provided proxy root before Convex catches up', async () => {
    const { result } = renderHook(() => usePreview('finance-project', 'user-1'));

    act(() => result.current.setWsPreviewOverride({
      status: 'ready',
      proxyMode: true,
      entry: '',
      proxyPort: 4173,
    }));

    await waitFor(() => expect(result.current.devServerUrl).toBe('/preview/finance-project/'));
    expect(result.current.iframeSrc).toBe('/preview/finance-project/?t=0');
  });

  it('uses the project-type root for a legacy shape-only ready event', async () => {
    const { result } = renderHook(() => usePreview('finance-project', 'user-1'));

    act(() => result.current.setWsPreviewOverride({ status: 'ready' }));

    await waitFor(() => expect(result.current.devServerUrl).toBe('/preview/finance-project/'));
    expect(result.current.devServerUrl).not.toContain('index.html');
  });

  it('canonicalizes a persisted legacy static entry to the preview root', async () => {
    queryState.project = {
      projectId: 'finance-project',
      type: 'static',
      status: 'completed',
      previewState: {
        status: 'ready',
        proxyMode: false,
        entry: 'index.html',
      },
    };

    const { result } = renderHook(() => usePreview('finance-project', 'user-1'));

    await waitFor(() => expect(result.current.devServerUrl).toBe('/preview/finance-project/'));
    expect(result.current.iframeSrc).toBe('/preview/finance-project/?t=0');
  });
});

describe('usePreview on per-project preview origins', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_PREVIEW_DOMAIN = 'codebasepreview.app';
    backendFetch.mockReset();
    queryState.project = {
      projectId: 'a1b2c3d4',
      type: 'static',
      status: 'completed',
      previewState: { status: 'ready', proxyMode: false, entry: 'index.html' },
    };
  });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_PREVIEW_DOMAIN;
  });

  it('loads the private preview from its own origin with an owner-minted token', async () => {
    backendFetch.mockResolvedValue(new Response(
      JSON.stringify({ token: '1900000000.sig', expiresAt: Date.now() + 15 * 60_000 }),
      { status: 200 },
    ));
    const { result } = renderHook(() => usePreview('a1b2c3d4', 'user-1'));

    await waitFor(() => expect(result.current.iframeSrc)
      .toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/?pt=1900000000.sig&t=0'));
    expect(result.current.devServerUrl).toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/');
    expect(backendFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3001/project/a1b2c3d4/preview-token',
      { method: 'POST' },
    );
  });

  it('loads without a token when the viewer cannot mint one', async () => {
    backendFetch.mockResolvedValue(new Response('{}', { status: 404 }));
    const { result } = renderHook(() => usePreview('a1b2c3d4', 'viewer'));

    await waitFor(() => expect(result.current.iframeSrc)
      .toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/?t=0'));
  });

  it('re-mints a failed token when the preview is reloaded', async () => {
    backendFetch.mockResolvedValueOnce(new Response('{}', { status: 503 }));
    const { result } = renderHook(() => usePreview('a1b2c3d4', 'user-1'));
    await waitFor(() => expect(result.current.iframeSrc)
      .toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/?t=0'));

    backendFetch.mockResolvedValueOnce(new Response(
      JSON.stringify({ token: '1900000000.sig', expiresAt: Date.now() + 15 * 60_000 }),
      { status: 200 },
    ));
    act(() => result.current.reloadPreview());
    await waitFor(() => expect(result.current.iframeSrc)
      .toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/?pt=1900000000.sig&t=1'));
    expect(backendFetch).toHaveBeenCalledTimes(2);
  });

  function mountPreviewFrame() {
    const frame = document.createElement('iframe');
    frame.className = 'easy-preview-iframe';
    document.body.appendChild(frame);
    return frame;
  }

  it('only accepts preview messages from that project origin', async () => {
    backendFetch.mockResolvedValue(new Response('{}', { status: 404 }));
    const { result } = renderHook(() => usePreview('a1b2c3d4', 'user-1'));
    await waitFor(() => expect(result.current.iframeSrc).not.toBeNull());
    const frame = mountPreviewFrame();
    const errors = [{ type: 'runtime', message: 'boom', source: '', line: 0, col: 0 }];

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://p-deadbeef.codebasepreview.app',
        source: frame.contentWindow,
        data: { type: 'codebase-preview-error', errors },
      }));
    });
    expect(result.current.previewErrors).toEqual([]);

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://p-a1b2c3d4.codebasepreview.app',
        source: frame.contentWindow,
        data: { type: 'codebase-preview-error', errors },
      }));
    });
    expect(result.current.previewErrors).toEqual(errors);
    frame.remove();
  });

  it('ignores a right-origin message that did not come from the preview iframe', async () => {
    backendFetch.mockResolvedValue(new Response('{}', { status: 404 }));
    const { result } = renderHook(() => usePreview('a1b2c3d4', 'user-1'));
    await waitFor(() => expect(result.current.iframeSrc).not.toBeNull());
    const frame = mountPreviewFrame();
    const other = document.createElement('iframe');
    document.body.appendChild(other);

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://p-a1b2c3d4.codebasepreview.app',
        source: other.contentWindow,
        data: { type: 'codebase-preview-error', errors: [{ type: 'runtime', message: 'spoof', source: '', line: 0, col: 0 }] },
      }));
    });
    expect(result.current.previewErrors).toEqual([]);
    frame.remove();
    other.remove();
  });
});

describe('sanitizePreviewErrors', () => {
  it('keeps only bounded, well-typed fields', () => {
    const errors = sanitizePreviewErrors([
      { type: 'runtime', message: 'x'.repeat(5_000), source: 'app.js', line: 3.7, col: 'NaN', stack: 'dropped', extra: { a: 1 } },
      'not an object',
      { type: 42, message: { toString: 'evil' } },
    ]);
    expect(errors).toEqual([{ type: 'runtime', message: 'x'.repeat(1_000), source: 'app.js', line: 3, col: 0 }]);
  });

  it('caps the number of errors and rejects non-arrays', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ type: 'runtime', message: `e${i}` }));
    expect(sanitizePreviewErrors(many)).toHaveLength(20);
    expect(sanitizePreviewErrors({ length: 1 })).toBeNull();
  });
});
