/**
 * Framework Detector — Unit Tests
 *
 * Pins the detection contract each one-click-deploy adapter will rely on.
 * Covers every supported framework + Next.js SSR vs static-export split,
 * plus the unknown-project fallback so callers know the null means "no
 * output dir we can trust, ask the user".
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';

import { detectFramework, providerPresets } from '../services/frameworkDetector.js';

let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'framework-detector-'));
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

async function writePkg(pkg: object) {
  await fs.writeFile(path.join(tempDir, 'package.json'), JSON.stringify(pkg));
}

async function touch(relPath: string, content = '') {
  const full = path.join(tempDir, relPath);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content);
}

describe('detectFramework — Next.js', () => {
  it('detects Next.js via next.config.ts and defaults to SSR output', async () => {
    await touch('next.config.ts', 'export default {};');
    await writePkg({ dependencies: { next: '14.0.0' }, scripts: { build: 'next build' } });
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('nextjs');
    expect(result.outputDir).toBe('.next');
    expect(result.usesSsr).toBe(true);
    expect(result.buildCommand).toBe('build');
  });

  it('switches output to out/ when next.config uses static export', async () => {
    await touch('next.config.js', "module.exports = { output: 'export' };");
    await writePkg({ dependencies: { next: '14.0.0' } });
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('nextjs');
    expect(result.outputDir).toBe('out');
    expect(result.usesSsr).toBe(false);
  });

  it('switches output to out/ when build script calls next export', async () => {
    await writePkg({
      dependencies: { next: '13.5.0' },
      scripts: { build: 'next build && next export' },
    });
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('nextjs');
    expect(result.outputDir).toBe('out');
    expect(result.usesSsr).toBe(false);
  });
});

describe('detectFramework — Vite', () => {
  it('detects Vite via vite.config.ts with dist/ output', async () => {
    await touch('vite.config.ts', 'export default {};');
    await writePkg({ devDependencies: { vite: '5.0.0' }, scripts: { build: 'vite build' } });
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('vite');
    expect(result.outputDir).toBe('dist');
    expect(result.usesSsr).toBe(false);
  });
});

describe('detectFramework — CRA', () => {
  it('detects CRA via react-scripts with build/ output', async () => {
    await writePkg({ dependencies: { 'react-scripts': '5.0.1' }, scripts: { build: 'react-scripts build' } });
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('create-react-app');
    expect(result.outputDir).toBe('build');
  });
});

describe('detectFramework — Astro', () => {
  it('detects Astro via astro.config.mjs with dist/ output', async () => {
    await touch('astro.config.mjs', 'export default {};');
    await writePkg({ dependencies: { astro: '4.0.0' } });
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('astro');
    expect(result.outputDir).toBe('dist');
  });
});

describe('detectFramework — static and unknown', () => {
  it('falls back to static when only index.html is present', async () => {
    await touch('index.html', '<!doctype html><html></html>');
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('static');
    expect(result.outputDir).toBe('.');
    expect(result.usesSsr).toBe(false);
  });

  it('returns unknown with null output when nothing matches', async () => {
    await writePkg({ dependencies: { express: '4.19.0' } });
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('unknown');
    expect(result.outputDir).toBeNull();
  });
});

describe('detectFramework — priority order', () => {
  it('prefers Next.js config over a competing vite dependency', async () => {
    // A project that migrated from Vite to Next should be detected as Next.
    await touch('next.config.js', 'module.exports = {};');
    await writePkg({ dependencies: { next: '14.0.0' }, devDependencies: { vite: '5.0.0' } });
    const result = await detectFramework(tempDir);
    expect(result.framework).toBe('nextjs');
  });
});

describe('providerPresets', () => {
  it('maps every supported framework to a provider preset', () => {
    expect(providerPresets('nextjs').vercel).toBe('nextjs');
    expect(providerPresets('vite').netlify).toBe('vite');
    expect(providerPresets('create-react-app').vercel).toBe('create-react-app');
    expect(providerPresets('astro').netlify).toBe('astro');
  });

  it('returns nulls for static and unknown so callers fall back to manual config', () => {
    expect(providerPresets('static')).toEqual({ vercel: null, netlify: null });
    expect(providerPresets('unknown')).toEqual({ vercel: null, netlify: null });
  });
});
