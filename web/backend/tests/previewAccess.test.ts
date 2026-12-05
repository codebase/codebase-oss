import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockConvexQuery = vi.hoisted(() => vi.fn());
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
}));

import {
  PREVIEW_ACCESS_COOKIE,
  __resetPreviewVisibilityCacheForTests,
  hasPreviewAccess,
  galleryOrigin,
  isInternalPreviewRequest,
  mintPreviewToken,
  previewDomain,
  previewHostLabel,
  previewOrigin,
  previewSessionCookie,
  previewUrl,
  projectIdFromGalleryHost,
  projectIdFromPreviewHost,
  readPreviewCookie,
  stripPreviewToken,
  verifyPreviewToken,
} from '../lib/previewAccess.js';

const ENV_KEYS = ['PREVIEW_DOMAIN', 'PREVIEW_TOKEN_SECRET'];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.PREVIEW_DOMAIN = 'codebasepreview.app';
  process.env.PREVIEW_TOKEN_SECRET = 'test-preview-secret';
  mockConvexQuery.mockReset();
  __resetPreviewVisibilityCacheForTests();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function req(headers: Record<string, string>, remoteAddress = '127.0.0.1') {
  return { headers, socket: { remoteAddress } } as any;
}

describe('preview host mapping', () => {
  it('normalizes the configured domain and rejects junk', () => {
    process.env.PREVIEW_DOMAIN = ' .CodebasePreview.App. ';
    expect(previewDomain()).toBe('codebasepreview.app');
    process.env.PREVIEW_DOMAIN = 'not a domain';
    expect(previewDomain()).toBe('');
    process.env.PREVIEW_DOMAIN = 'localhost';
    expect(previewDomain()).toBe('');
    delete process.env.PREVIEW_DOMAIN;
    expect(previewDomain()).toBe('');
  });

  it('only turns DNS-safe project ids into host labels', () => {
    expect(previewHostLabel('a1b2c3d4')).toBe('p-a1b2c3d4');
    expect(previewHostLabel('my-app-01')).toBe('p-my-app-01');
    expect(previewHostLabel('ABCDEF12')).toBeNull();
    expect(previewHostLabel('under_score')).toBeNull();
    expect(previewHostLabel('-leading')).toBeNull();
    expect(previewHostLabel('trailing-')).toBeNull();
    expect(previewHostLabel('x'.repeat(62))).toBeNull();
    expect(previewHostLabel('')).toBeNull();
  });

  it('maps exactly one valid label under the preview domain to a project id', () => {
    expect(projectIdFromPreviewHost('p-a1b2c3d4.codebasepreview.app')).toBe('a1b2c3d4');
    expect(projectIdFromPreviewHost('P-A1B2C3D4.CodebasePreview.app.')).toBe('a1b2c3d4');
    expect(projectIdFromPreviewHost('p-a1b2c3d4.codebasepreview.app:443')).toBe('a1b2c3d4');
    // A bare project id is a published site's host, never a live preview.
    expect(projectIdFromPreviewHost('a1b2c3d4.codebasepreview.app')).toBeNull();
    expect(projectIdFromPreviewHost('p-.codebasepreview.app')).toBeNull();
    expect(projectIdFromPreviewHost('codebasepreview.app')).toBeNull();
    expect(projectIdFromPreviewHost('x.p-a1b2c3d4.codebasepreview.app')).toBeNull();
    expect(projectIdFromPreviewHost('a1b2c3d4.codebase.design')).toBeNull();
    expect(projectIdFromPreviewHost('evilcodebasepreview.app')).toBeNull();
    expect(projectIdFromPreviewHost('p-bad_label.codebasepreview.app')).toBeNull();
  });

  it('keeps gallery snapshot hosts apart from live preview hosts', () => {
    expect(projectIdFromGalleryHost('g-a1b2c3d4.codebasepreview.app')).toBe('a1b2c3d4');
    expect(projectIdFromPreviewHost('g-a1b2c3d4.codebasepreview.app')).toBeNull();
    expect(projectIdFromGalleryHost('a1b2c3d4.codebasepreview.app')).toBeNull();
    expect(projectIdFromGalleryHost('g-.codebasepreview.app')).toBeNull();
    expect(projectIdFromGalleryHost('g-a1b2c3d4.codebase.design')).toBeNull();
    expect(previewHostLabel('g-a1b2c3d4')).toBeNull();
    expect(galleryOrigin('a1b2c3d4')).toBe('https://g-a1b2c3d4.codebasepreview.app');
    expect(galleryOrigin('Bad_Id')).toBeNull();
    delete process.env.PREVIEW_DOMAIN;
    expect(projectIdFromGalleryHost('g-a1b2c3d4.codebasepreview.app')).toBeNull();
    expect(galleryOrigin('a1b2c3d4')).toBeNull();
  });

  it('never maps hosts when the preview domain is unset', () => {
    delete process.env.PREVIEW_DOMAIN;
    expect(projectIdFromPreviewHost('p-a1b2c3d4.codebasepreview.app')).toBeNull();
  });

  it('can share the published-sites domain because live and gallery labels are prefixed', () => {
    process.env.PREVIEW_DOMAIN = 'codebase.guru';
    expect(previewOrigin('a1b2c3d4')).toBe('https://p-a1b2c3d4.codebase.guru');
    expect(galleryOrigin('a1b2c3d4')).toBe('https://g-a1b2c3d4.codebase.guru');
    // <projectId>.codebase.guru is the published site; neither router claims it.
    expect(projectIdFromPreviewHost('a1b2c3d4.codebase.guru')).toBeNull();
    expect(projectIdFromGalleryHost('a1b2c3d4.codebase.guru')).toBeNull();
    delete process.env.PREVIEW_DOMAIN;
  });

  it('builds the per-project preview URL under the preview base path', () => {
    expect(previewUrl('a1b2c3d4')).toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/');
    expect(previewUrl('a1b2c3d4', { path: '/about?x=1' }))
      .toBe('https://p-a1b2c3d4.codebasepreview.app/preview/a1b2c3d4/about?x=1');
    expect(previewUrl('Not_Dns')).toBeNull();
  });
});

describe('preview tokens', () => {
  it('verifies only for the project and purpose it was minted for', () => {
    const now = 1_800_000_000_000;
    const { token, expiresAt } = mintPreviewToken('a1b2c3d4', { now });
    expect(expiresAt).toBe(now + 15 * 60 * 1000);
    expect(verifyPreviewToken('a1b2c3d4', token, { now })).toBe(true);
    expect(verifyPreviewToken('deadbeef', token, { now })).toBe(false);
    expect(verifyPreviewToken('a1b2c3d4', token, { now, purpose: 'session' })).toBe(false);
    expect(verifyPreviewToken('a1b2c3d4', `${token}x`, { now })).toBe(false);
    expect(verifyPreviewToken('a1b2c3d4', '', { now })).toBe(false);
  });

  it('expires', () => {
    const now = 1_800_000_000_000;
    const { token } = mintPreviewToken('a1b2c3d4', { now });
    expect(verifyPreviewToken('a1b2c3d4', token, { now: now + 15 * 60 * 1000 + 1000 })).toBe(false);
  });

  it('is keyed by the server secret', () => {
    const now = 1_800_000_000_000;
    const { token } = mintPreviewToken('a1b2c3d4', { now });
    process.env.PREVIEW_TOKEN_SECRET = 'rotated';
    expect(verifyPreviewToken('a1b2c3d4', token, { now })).toBe(false);
  });

  it('issues a host-only, HttpOnly, Secure, SameSite=None session cookie', () => {
    const now = Date.now();
    const cookie = previewSessionCookie('a1b2c3d4', { now });
    expect(cookie.startsWith(`${PREVIEW_ACCESS_COOKIE}=`)).toBe(true);
    expect(PREVIEW_ACCESS_COOKIE.startsWith('__Host-')).toBe(true);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=None');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toMatch(/Domain=/i);
    const value = readPreviewCookie(`other=1; ${cookie.split(';')[0]}`);
    expect(verifyPreviewToken('a1b2c3d4', value, { now, purpose: 'session' })).toBe(true);
  });

  it('strips only the pt parameter from a URL', () => {
    expect(stripPreviewToken('/preview/a1/?pt=abc&t=3')).toBe('/preview/a1/?t=3');
    expect(stripPreviewToken('/preview/a1/?pt=abc')).toBe('/preview/a1/');
  });

  it('never yields a protocol-relative redirect target', () => {
    for (const raw of ['/.//evil.com?pt=x', '//evil.com/?pt=x', '/%2F/evil.com?pt=x', '/\\evil.com?pt=x']) {
      const target = stripPreviewToken(raw);
      expect(target.startsWith('/')).toBe(true);
      expect(target.startsWith('//')).toBe(false);
      expect(target.startsWith('/\\')).toBe(false);
      expect(new URL(target, 'https://p-a1.preview.test').host).toBe('p-a1.preview.test');
    }
  });
});

describe('internal preview requests', () => {
  it('trusts only direct loopback requests with no proxy hop', () => {
    expect(isInternalPreviewRequest(req({ host: '127.0.0.1:3001' }))).toBe(true);
    expect(isInternalPreviewRequest(req({ host: 'localhost:3001' }))).toBe(true);
    expect(isInternalPreviewRequest(req({ host: 'codebase.design' }))).toBe(false);
    expect(isInternalPreviewRequest(req({ host: '127.0.0.1:3001', 'x-forwarded-for': '1.2.3.4' }))).toBe(false);
    expect(isInternalPreviewRequest(req({ host: '127.0.0.1:3001' }, '10.0.0.5'))).toBe(false);
  });
});

describe('hasPreviewAccess', () => {
  const owned = { id: 'a1b2c3d4', userId: 'user@example.com' };

  it('denies a private project without a cookie', async () => {
    mockConvexQuery.mockResolvedValue({ visibility: 'private' });
    expect(await hasPreviewAccess(req({}), owned, 'a1b2c3d4')).toBe(false);
  });

  it('allows a private project with a valid session cookie for that project only', async () => {
    mockConvexQuery.mockResolvedValue({ visibility: 'private' });
    const cookie = previewSessionCookie('a1b2c3d4').split(';')[0];
    expect(await hasPreviewAccess(req({ cookie }), owned, 'a1b2c3d4')).toBe(true);
    expect(await hasPreviewAccess(req({ cookie }), { ...owned, id: 'deadbeef' }, 'deadbeef')).toBe(false);
  });

  it('allows public and unlisted projects without a token', async () => {
    mockConvexQuery.mockResolvedValue({ visibility: 'public' });
    expect(await hasPreviewAccess(req({}), owned, 'a1b2c3d4')).toBe(true);
    __resetPreviewVisibilityCacheForTests();
    mockConvexQuery.mockResolvedValue({ visibility: 'unlisted' });
    expect(await hasPreviewAccess(req({}), owned, 'a1b2c3d4')).toBe(true);
  });

  it('treats anonymous projects as capability URLs, like the rest of the anon flow', async () => {
    expect(await hasPreviewAccess(req({}), { id: 'a1b2c3d4', userId: 'anon_123' }, 'a1b2c3d4')).toBe(true);
    expect(mockConvexQuery).not.toHaveBeenCalled();
  });

  it('fails closed when visibility cannot be read or the project is unowned', async () => {
    mockConvexQuery.mockRejectedValue(new Error('convex down'));
    expect(await hasPreviewAccess(req({}), owned, 'a1b2c3d4')).toBe(false);
    expect(await hasPreviewAccess(req({}), { id: 'a1b2c3d4', userId: '' }, 'a1b2c3d4')).toBe(false);
  });
});
