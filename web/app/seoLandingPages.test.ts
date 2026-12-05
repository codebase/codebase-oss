import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { routeDescriptions } from '@/lib/seo/descriptions';

const WEB_ROOT = path.resolve(__dirname, '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_ROOT, relativePath), 'utf8');
}

// GTM launch contract for the Google/SEO landing pages
// (code-gtm-strategy-012 and code-gtm-strategy-013).
describe('AI website builder landing page', () => {
  const source = read('app/ai-website-builder/page.tsx');

  it('targets clear buyer intent for "AI website builder"', () => {
    expect(source).toContain('AI website builder');
    expect(routeDescriptions['/ai-website-builder']?.keywords).toContain('AI website builder');
  });

  it('uses an honest product CTA instead of manufactured scarcity', () => {
    expect(source).toContain('href="/workspace"');
    expect(source).not.toContain('FounderSlotCounter');
    expect(source).not.toContain('founder seat');
    // The primary CTA must not be a bare signup/login link.
    expect(source).not.toContain('href="/login"');
    expect(source).not.toContain('href="/sign-up"');
  });
});

describe('AI app builder landing page', () => {
  const source = read('app/ai-app-builder/page.tsx');

  it('explains the web, mobile, API, and deploy workflow', () => {
    for (const phrase of ["'Web'", "'Mobile'", "'API'", "'Deploy'"]) {
      expect(source).toContain(`title: ${phrase}`);
    }
  });

  it('keeps the first-build CTA without sending users through templates', () => {
    expect(source).toContain('Start your first build');
    expect(source).toContain('href="/workspace"');
    expect(source).not.toContain('TEMPLATES');
  });
});

// Launch contract for the CLI install surface (code-gtm-strategy-014): the CLI
// is public beta, so /downloads must show real install commands instead of a
// release gate.
describe('CLI install commands on /downloads', () => {
  const source = read('app/downloads/page.tsx');

  it('shows install commands for the released public beta', () => {
    expect(source).toContain('curl -fsSL https://codebase.design/install.sh | sh');
    expect(source).toContain('npm i -g codebase-cli');
    expect(source).toContain('irm https://codebase.design/install.ps1 | iex');
    expect(source).not.toContain('CLI_RELEASED');
  });
});

// Launch contract for the Tauri desktop positioning on /downloads
// (code-gtm-strategy-015): desktop/mobile copy ties to app.codebase.design
// sessions, and unshipped platforms point at a real release-watch path
// instead of dead disabled buttons.
describe('downloads page desktop positioning', () => {
  it('targets Tauri desktop-builder search intent', () => {
    const layout = read('app/downloads/layout.tsx');
    expect(layout).toContain('tauri ai desktop builder');

    const messages = JSON.parse(read('i18n/messages/en.json'));
    const desktop = messages.downloads.platforms.desktop;
    expect(desktop.description).toContain('Tauri');
    expect(desktop.description).toContain('app.codebase.design');
  });

  it('offers a release-watch path instead of dead platform buttons', () => {
    const source = read('app/downloads/page.tsx');
    expect(source).toContain("t('platforms.desktop.watchReleases')");
    expect(source).not.toContain('DESKTOP_DOWNLOAD_URLS');
  });
});

describe('SEO plumbing for both landing pages', () => {
  it.each(['/ai-website-builder', '/ai-app-builder'])('has a route description for %s', (route) => {
    const d = routeDescriptions[route];
    expect(d).toBeDefined();
    expect(d?.category).toBe('marketing');
    expect(d?.description.length).toBeGreaterThan(50);
  });

  it('lists both routes in the sitemap and robots allowlist', () => {
    const sitemapSource = read('app/sitemap.ts');
    const robotsSource = read('app/robots.ts');
    for (const route of ['/ai-website-builder', '/ai-app-builder']) {
      expect(sitemapSource).toContain(`'${route}'`);
      expect(robotsSource).toContain(`'${route}'`);
    }
  });
});
