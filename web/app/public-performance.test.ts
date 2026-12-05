import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_DIR = path.resolve(__dirname);
const WEB_ROOT = path.resolve(APP_DIR, '..');
const REPO_ROOT = path.resolve(WEB_ROOT, '..');

function readWebFile(...segments: string[]): string {
  return readFileSync(path.join(WEB_ROOT, ...segments), 'utf8');
}

describe('public performance launch gates', () => {
  it('wires the bundle analyzer and Lighthouse public route scripts', () => {
    const pkg = JSON.parse(readWebFile('package.json')) as {
      scripts: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    const nextConfig = readWebFile('next.config.ts');
    const lighthouseConfig = readWebFile('lighthouserc.cjs');

    expect(pkg.dependencies).toHaveProperty('@next/bundle-analyzer');
    expect(pkg.scripts['prepare:scalar']).toBe(
      'node scripts/prepare-scalar-bundle.mjs',
    );
    for (const script of ['prebuild', 'prebuild:production', 'prebuild:dev']) {
      expect(pkg.scripts[script]).toBe(
        'npm run build:trpc && npm run prepare:scalar',
      );
    }
    expect(pkg.scripts['build:trpc']).toBe('npm --prefix backend run build:trpc');
    expect(pkg.scripts['perf:analyze']).toBe('VERCEL_ENV=production NEXT_PUBLIC_VERCEL_ENV=production NEXT_PUBLIC_BASE_URL=http://localhost:3333 NEXT_PUBLIC_PUBLIC_PERF_MODE=1 ANALYZE=true npm run build');
    expect(pkg.scripts['perf:lighthouse']).toContain('@lhci/cli autorun --config=./lighthouserc.cjs');
    expect(pkg.scripts['perf:public']).toBe('VERCEL_ENV=production NEXT_PUBLIC_VERCEL_ENV=production NEXT_PUBLIC_BASE_URL=http://localhost:3333 NEXT_PUBLIC_PUBLIC_PERF_MODE=1 npm run build && npm run perf:lighthouse');

    expect(nextConfig).toMatch(/@next\/bundle-analyzer/);
    expect(nextConfig).toMatch(/enabled: process\.env\.ANALYZE === 'true'/);
    expect(nextConfig).toMatch(/htmlLimitedBots: .*Chrome-Lighthouse/);
    // The analyzer wraps the composed config, not the bare object — pinning the
    // exact composition order just breaks whenever a plugin is added.
    expect(nextConfig).toMatch(/withBundleAnalyzer\(/);

    for (const route of ['/', '/pricing', '/downloads']) {
      const url = route === '/' ? 'http://localhost:3333/' : `http://localhost:3333${route}`;
      expect(lighthouseConfig).toContain(url);
    }
    expect(lighthouseConfig).toContain('VERCEL_ENV=production NEXT_PUBLIC_VERCEL_ENV=production NEXT_PUBLIC_BASE_URL=http://localhost:3333 NEXT_PUBLIC_PUBLIC_PERF_MODE=1 npm run start');
    expect(lighthouseConfig).toMatch(/'categories:performance': \['error', \{ minScore: 0\.9 \}\]/);
    expect(lighthouseConfig).toMatch(/'categories:seo': \['error', \{ minScore: 0\.9 \}\]/);
    expect(lighthouseConfig).not.toMatch(/preset: 'lighthouse:recommended'/);
    expect(lighthouseConfig).toMatch(/'largest-contentful-paint': \['error', \{ maxNumericValue: 2500 \}\]/);
    expect(lighthouseConfig).toMatch(/'total-blocking-time': \['error', \{ maxNumericValue: 200 \}\]/);
  });

  it('keeps public font and hero image delivery optimized', () => {
    const layout = readWebFile('app', 'layout.tsx');
    const fonts = readWebFile('lib', 'fonts.ts');
    const hero = readWebFile('components', 'landing', 'Hero.tsx');

    expect(layout).toMatch(/from '@\/lib\/fonts'/);
    expect(layout).toMatch(/className=\{silkscreen\.variable\}/);
    expect(layout).not.toMatch(/fonts\.googleapis\.com/);
    expect(fonts).not.toMatch(/fonts\.googleapis\.com/);

    expect(hero).toMatch(/import Image from 'next\/image'/);
    expect(hero).toMatch(/src="\/hero-dashboard\.webp"/);
    expect(hero).toMatch(/width=\{1323\}/);
    expect(hero).toMatch(/height=\{744\}/);
    expect(hero).toMatch(/priority/);
    expect(hero).not.toMatch(/<picture>/);
    expect(hero).not.toMatch(/<img\s/);
  });

  it('renders the hero heading, composer and LCP image visible before JS runs', () => {
    // AnimatedContent and BlurText start at opacity 0 in the server HTML, so
    // wrapping first-screen content in them blanks the page until hydration.
    const hero = readWebFile('components', 'landing', 'Hero.tsx');
    expect(hero).not.toMatch(/<AnimatedContent|<BlurText/);
    expect(hero).toContain('<CreateComposer');
    const reveal = readWebFile('components', 'effects', 'AnimatedContent.tsx');
    expect(reveal).toContain('useReducedMotion()');
  });
});
