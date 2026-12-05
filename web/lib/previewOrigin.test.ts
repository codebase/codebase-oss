import { beforeEach, describe, expect, it, vi } from 'vitest';

const backendFetch = vi.hoisted(() => vi.fn());
vi.mock('./backend', () => ({
  backendFetch: (...args: unknown[]) => backendFetch(...args),
  getBackendHttpBase: () => 'https://codebase.design/api',
}));

import {
  buildPreviewUrl,
  fetchPreviewToken,
  galleryFrameSandbox,
  galleryOriginFor,
  galleryPreviewUrl,
  getPreviewDomain,
  previewOriginFor,
  withPreviewQuery,
} from './previewOrigin';

describe('preview URL selection', () => {
  it('stays on the same-origin path when no preview domain is configured', () => {
    expect(getPreviewDomain('')).toBe('');
    expect(buildPreviewUrl('a1b2c3d4', '')).toBe('/preview/a1b2c3d4/');
    expect(previewOriginFor('a1b2c3d4', '')).toBeNull();
  });

  it('gives each project its own origin when a preview domain is configured', () => {
    const domain = getPreviewDomain(' CodebasePreview.app. ');
    expect(domain).toBe('codebasepreview.app');
    expect(buildPreviewUrl('a1b2c3d4', domain)).toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/');
    expect(previewOriginFor('deadbeef', domain)).toBe('https://p-deadbeef.codebasepreview.app');
    expect(previewOriginFor('deadbeef', 'codebase.guru')).toBe('https://p-deadbeef.codebase.guru');
  });

  it('rejects domains and ids that cannot form a hostname', () => {
    expect(getPreviewDomain('localhost')).toBe('');
    expect(getPreviewDomain('bad domain.app')).toBe('');
    expect(previewOriginFor('Not_A_Label', 'codebasepreview.app')).toBeNull();
    expect(buildPreviewUrl('Not_A_Label', 'codebasepreview.app')).toBe('/preview/Not_A_Label/');
  });

  it('adds the access token once alongside the cache-buster', () => {
    expect(withPreviewQuery('/preview/a1/', { refreshKey: 2 })).toBe('/preview/a1/?t=2');
    expect(withPreviewQuery('https://a1.p.app/preview/a1/', { refreshKey: 0, token: '123.abc' }))
      .toBe('https://a1.p.app/preview/a1/?pt=123.abc&t=0');
  });
});

describe('gallery snapshot URLs', () => {
  it('uses the platform path in dev and a g- origin with a preview domain', () => {
    expect(galleryPreviewUrl('a1b2c3d4', 'https://codebase.design/api', ''))
      .toBe('https://codebase.design/api/gallery-preview/a1b2c3d4/index.html');
    expect(galleryPreviewUrl('a1b2c3d4', 'https://codebase.design/api', 'codebasepreview.app'))
      .toBe('https://g-a1b2c3d4.codebasepreview.app/index.html');
    expect(galleryOriginFor('Bad_Id', 'codebasepreview.app')).toBeNull();
    expect(previewOriginFor('g-a1b2c3d4', 'codebasepreview.app')).toBeNull();
  });

  it('only lets a snapshot keep its origin when that origin is its own', () => {
    expect(galleryFrameSandbox('https://g-a1b2c3d4.codebasepreview.app/index.html', 'codebasepreview.app'))
      .toBe('allow-scripts allow-same-origin');
    expect(galleryFrameSandbox('https://codebase.design/api/gallery-preview/a1/index.html', 'codebasepreview.app'))
      .toBe('allow-scripts');
    expect(galleryFrameSandbox('https://g-a1.evil.example/index.html', 'codebasepreview.app')).toBe('allow-scripts');
    expect(galleryFrameSandbox('https://g-a1.codebasepreview.app/index.html', '')).toBe('allow-scripts');
  });
});

describe('fetchPreviewToken', () => {
  beforeEach(() => backendFetch.mockReset());

  it('asks the owner-only backend endpoint with the session cookie', async () => {
    backendFetch.mockResolvedValue(new Response(JSON.stringify({ token: '1.x', expiresAt: 5 }), { status: 200 }));
    await expect(fetchPreviewToken('a1b2c3d4')).resolves.toEqual({ token: '1.x', expiresAt: 5 });
    expect(backendFetch).toHaveBeenCalledWith(
      'https://codebase.design/api/project/a1b2c3d4/preview-token',
      { method: 'POST' },
    );
  });

  it('returns null for non-owners and network failures', async () => {
    backendFetch.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    await expect(fetchPreviewToken('a1b2c3d4')).resolves.toBeNull();
    backendFetch.mockRejectedValueOnce(new Error('offline'));
    await expect(fetchPreviewToken('a1b2c3d4')).resolves.toBeNull();
  });
});
