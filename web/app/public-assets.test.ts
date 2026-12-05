import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import manifest from './manifest';
import { DESKTOP_MACOS_ARM64_DOWNLOAD_URL, LATEST_EXTENSION_DOWNLOAD_URL } from './downloads/download-links';
import { OG_IMAGE_DEFAULT } from '@/lib/seo/defaults';

const appDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(appDir, '..');
const publicRoot = path.join(webRoot, 'public');

function toDiskPath(publicPath: string): string {
  return path.join(publicRoot, publicPath.replace(/^\/+/, ''));
}

function expectPublicFile(publicPath: string): void {
  const diskPath = toDiskPath(publicPath);
  expect(fs.existsSync(diskPath), `${publicPath} should exist in web/public`).toBe(true);
  expect(fs.statSync(diskPath).size, `${publicPath} should not be empty`).toBeGreaterThan(0);
}

function readWebFile(...segments: string[]): string {
  return fs.readFileSync(path.join(webRoot, ...segments), 'utf8');
}

function parseQuotedAssetPaths(source: string): string[] {
  return Array.from(
    source.matchAll(/['"`](\/[^'"`\s]+\.(?:png|webp|svg|mp4|webm|dmg|sh|ps1))['"`]/g),
    (part) => part[1]!,
  );
}

function parseCachedPublicExtensions(): string[] {
  const nextConfigSource = readWebFile('next.config.ts');
  const match = nextConfigSource.match(/\.\.\.\[([^\]]+)\]\.map\(ext =>/);
  expect(match, 'static public asset cache extension list should be present').toBeTruthy();

  return Array.from((match![1] ?? '').matchAll(/'([^']+)'/g), (part) => part[1]!);
}

describe('public asset coverage', () => {
  it('sets cache headers for public launch asset extensions', () => {
    const nextConfigSource = readWebFile('next.config.ts');
    const cachedExtensions = parseCachedPublicExtensions();

    expect(cachedExtensions).toEqual(
      expect.arrayContaining(['png', 'webp', 'svg', 'mp4', 'webm', 'dmg', 'zip']),
    );
    expect(cachedExtensions).not.toEqual(expect.arrayContaining(['sh', 'ps1']));
    expect(nextConfigSource).toContain("Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=86400");
    expect(nextConfigSource).toContain("...['/install.sh', '/install.ps1'].map");
    expect(nextConfigSource).toContain("Cache-Control', value: 'no-store, max-age=0");
  });

  it('keeps manifest icons and OG fallback asset on disk', () => {
    const icons = manifest().icons ?? [];
    const iconPaths = icons.flatMap((icon) => {
      if (typeof icon === 'string') return [icon];
      if (!icon?.src) return [];
      return [icon.src];
    });

    expect(iconPaths).toEqual(
      expect.arrayContaining(['/favicon.svg', '/icon-192.png', '/icon-512.png']),
    );

    for (const iconPath of iconPaths) {
      expectPublicFile(iconPath);
    }

    expectPublicFile(OG_IMAGE_DEFAULT);
  });

  it('keeps hero dashboard screenshots referenced by the landing hero', () => {
    const heroSource = readWebFile('components', 'landing', 'Hero.tsx');
    const heroAssets = parseQuotedAssetPaths(heroSource).filter((asset) => asset.startsWith('/hero-dashboard'));

    expect(heroAssets).toEqual(
      expect.arrayContaining(['/hero-dashboard.webp']),
    );

    for (const asset of heroAssets) {
      expectPublicFile(asset);
    }
    expectPublicFile('/hero-dashboard-sm.png');
    expectPublicFile('/hero-dashboard.png');
  });

  it('keeps public video assets on disk', () => {
    expectPublicFile('/polyvibe-demo.mp4');
  });

  it('keeps download and install assets on disk', () => {
    expectPublicFile(DESKTOP_MACOS_ARM64_DOWNLOAD_URL);
    expectPublicFile(LATEST_EXTENSION_DOWNLOAD_URL);
    expectPublicFile('/install.sh');
    expectPublicFile('/install.ps1');

    const shellInstaller = readWebFile('public', 'install.sh');
    const installers = [shellInstaller, readWebFile('public', 'install.ps1')];

    for (const installer of installers) {
      expect(installer).toContain('codebase/codebase-cli');
      expect(installer).toContain('free Codebase credits');
      expect(installer).not.toContain('free Claude usage');
    }

    expect(shellInstaller).toContain('The piped installer will not remove an existing binary automatically.');
    expect(shellInstaller).not.toContain('accept the default to avoid hanging');
  });
});
