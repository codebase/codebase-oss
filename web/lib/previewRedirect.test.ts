import { afterEach, describe, expect, it } from 'vitest';
import nextConfig from '../next.config';
import { previewOriginFor } from './previewOrigin';

describe('legacy /preview/:id redirect', () => {
  const originalEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('sends shared preview links to the project preview origin (p-<id>), not the published site', async () => {
    process.env.NEXT_PUBLIC_PREVIEW_DOMAIN = 'codebase.site';
    const redirects = await nextConfig.redirects!();
    expect(redirects).toHaveLength(2);
    for (const rule of redirects) {
      expect(rule.destination.startsWith('https://p-:id.codebase.site/preview/:id/')).toBe(true);
    }
    // Same origin the workspace itself loads the preview from.
    expect(previewOriginFor('abc123', 'codebase.site')).toBe('https://p-abc123.codebase.site');
  });

  it('adds no redirect when previews are same-origin', async () => {
    delete process.env.NEXT_PUBLIC_PREVIEW_DOMAIN;
    expect(await nextConfig.redirects!()).toEqual([]);
  });
});
