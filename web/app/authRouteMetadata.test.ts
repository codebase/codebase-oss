import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_DIR = path.resolve(__dirname);
const SEO_DIR = path.resolve(__dirname, '..', 'lib', 'seo');

const AUTH_LAYOUTS = [
  { file: '(app)/login/layout.tsx', pathname: '/login' },
  { file: '(app)/login/callback/layout.tsx', pathname: '/login/callback' },
  { file: '(app)/(auth)/sign-in/layout.tsx', pathname: '/sign-in' },
];

const DUPLICATE_PUBLIC_PAGES = [
  'login/page.tsx',
  'login/callback/page.tsx',
  'pricing/page.tsx',
];

describe('auth route metadata wrappers', () => {
  it('keeps auth metadata noindex and non-shareable by default', () => {
    const body = readFileSync(path.join(SEO_DIR, 'authRouteMetadata.ts'), 'utf8');

    expect(body).toMatch(/category:\s*'private'/);
    expect(body).toMatch(/robots:\s*false/);
    expect(body).toMatch(/suppressTwitter:\s*true/);
  });

  it('adds local metadata wrappers for legacy login and auth form routes', () => {
    for (const route of AUTH_LAYOUTS) {
      const body = readFileSync(path.join(APP_DIR, route.file), 'utf8');

      expect(body).toMatch(/buildAuthRouteMetadata/);
      expect(body).toContain(`pathname: '${route.pathname}'`);
    }
  });

  it('keeps duplicate root marketing pages out of the app tree', () => {
    for (const file of DUPLICATE_PUBLIC_PAGES) {
      expect(existsSync(path.join(APP_DIR, file))).toBe(false);
    }
  });
});
