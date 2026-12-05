import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_DIR = path.resolve(__dirname);
const WEB_DIR = path.resolve(APP_DIR, '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_DIR, relativePath), 'utf8');
}

function h1Count(source: string): number {
  return [
    ...source.matchAll(/<h1\b/g),
    ...source.matchAll(/component=["']h1["']/g),
    ...source.matchAll(/<Title[^>]*order=\{1\}/g),
  ].length;
}

describe('public website semantic landmarks', () => {
  it('renders a global skip link that targets the main landmark', () => {
    expect(read('components/seo/SkipLink.tsx')).toMatch(/href="#main"/);
    expect(read('app/layout.tsx')).toMatch(/<SkipLink \/>/);
  });

  it('wraps public marketing pages with header, nav, main, and footer landmarks', () => {
    const marketingLayout = read('components/layout/MarketingLayout.tsx');

    expect(marketingLayout).toMatch(/<MarketingHeader \/>/);
    expect(marketingLayout).toMatch(/<main\s+id="main"/);
    expect(marketingLayout).toMatch(/<Footer \/>/);
    expect(read('components/layout/MarketingHeader.tsx')).toMatch(/<header/);
    expect(read('components/layout/MarketingHeader.tsx')).toMatch(/component="nav"/);
    expect(read('components/layout/Footer.tsx')).toMatch(/component="footer"/);
  });

  it('keeps rendered public marketing routes on the shared landmark shell', () => {
    [
      'app/page.tsx',
      'app/ai-website-builder/page.tsx',
      'app/ai-app-builder/page.tsx',
      'app/changelog/page.tsx',
      'app/waitlist/page.tsx',
      'app/downloads/page.tsx',
      'app/referrals/page.tsx',
      'app/security/page.tsx',
      'app/agents/page.tsx',
      'app/privacy/page.tsx',
      'app/terms/page.tsx',
      'app/dpa/page.tsx',
    ].forEach((routeFile) => {
      expect(read(routeFile), routeFile).toMatch(/<MarketingLayout/);
    });
  });

  it('does not use manufactured scarcity on the public homepage', () => {
    const hero = read('components/landing/Hero.tsx');
    expect(hero).not.toMatch(/FounderSlotCounter/);
    expect(hero).not.toMatch(/seats claimed|limited slots/i);
  });

  it('does not expose founder scarcity in the canonical pricing contract', () => {
    const messages = JSON.parse(read('i18n/messages/en.json'));
    const pricing = JSON.stringify(messages.pricing);
    expect(pricing).not.toMatch(/founder slots|slots remaining|once filled/i);
  });

  it('links homepage CLI CTA to the downloads page while footer keeps OSS source discoverable', () => {
    const hero = read('components/landing/Hero.tsx');
    const footer = read('components/layout/Footer.tsx');
    const publicUrls = read('lib/publicUrls.ts');

    expect(hero).toMatch(/href="\/downloads#cli" prefetch=\{false\}/);
    expect(hero).not.toMatch(/github\.com\/codebase\/codebase-cli/);
    expect(footer).toMatch(/PUBLIC_SOURCE_URL/);
    expect(publicUrls).toMatch(/github\.com\/codebase\/codebase-cli/);
    expect(footer).not.toMatch(/const (X|YOUTUBE)_URL = '#'/);
  });

  it('keeps the homepage free-tier claim to one story: first build free, then credits', () => {
    const messages = JSON.parse(read('i18n/messages/en.json'));
    const pricing = read('app/(app)/pricing/_lib/config.ts');

    expect(messages.marketing.hero.ctaDisclaimer).toContain('Your first build is free');
    expect(messages.marketing.cta.subtitle).toContain('1,000 credits');
    expect(messages.marketing.cta.subtitle).not.toMatch(/free build turns/);
    expect(pricing).toMatch(/id: 'free'[\s\S]*?credits: 1000,/);
  });

  it('gives homepage sections semantic second-level headings', () => {
    [
      'components/landing/CTA.tsx',
      'components/landing/Features.tsx',
      'components/landing/TechStack.tsx',
      'components/landing/Testimonials.tsx',
    ].forEach((component) => {
      expect(read(component), component).toMatch(/<Title[^>]*order=\{2\}/);
    });
  });

  it('keeps the empty gallery useful before community projects are published', () => {
    const gallery = read('app/(app)/(shell)/gallery/page.tsx');
    expect(gallery).toMatch(/href="\/templates"/);
    expect(gallery).toMatch(/IconTemplate/);
  });

  it('keeps one H1 owner for each rendered public marketing route', () => {
    const h1Owners = {
      '/': ['components/landing/Hero.tsx'],
      '/ai-website-builder': ['app/ai-website-builder/page.tsx'],
      '/ai-app-builder': ['app/ai-app-builder/page.tsx'],
      '/changelog': ['app/changelog/page.tsx'],
      '/waitlist': ['app/waitlist/page.tsx'],
      '/downloads': ['app/downloads/page.tsx'],
      '/referrals': ['app/referrals/page.tsx'],
      // security and the legal docs now render their H1 through the shared
      // StaticDocShell (title prop), so the shell is the single H1 owner.
      '/security': ['components/layout/StaticDocShell.tsx'],
      '/agents': ['components/layout/StaticDocShell.tsx', 'app/agents/page.tsx'],
      '/privacy': ['components/layout/StaticDocShell.tsx'],
      '/terms': ['components/layout/StaticDocShell.tsx'],
      '/dpa': ['components/layout/StaticDocShell.tsx'],
    };

    for (const [route, files] of Object.entries(h1Owners)) {
      const count = files.reduce((total, file) => total + h1Count(read(file)), 0);
      expect(count, route).toBe(1);
    }
  });
});
