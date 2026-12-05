import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import {
  PLACEHOLDER_SVG,
  ensurePlaceholderAsset,
  placeholderAssetFor,
  rewritePlaceholderImages,
} from '../agent/imagePlaceholder.js';
import { appendProjectSource } from '../services/projectExportService.js';
import { buildPlaceholderScript } from '../routes/preview/proxyHelpers.js';

let root: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'img-placeholder-')));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('placeholderAssetFor', () => {
  it('maps web scaffolds to their served placeholder file and skips games', () => {
    expect(placeholderAssetFor('scaffold-vanilla')).toEqual({ file: 'assets/placeholder.svg', src: 'assets/placeholder.svg' });
    expect(placeholderAssetFor('scaffold-next')).toEqual({ file: 'public/images/placeholder.svg', src: '/images/placeholder.svg' });
    expect(placeholderAssetFor('scaffold-base')?.src).toBe('/images/placeholder.svg');
    expect(placeholderAssetFor('scaffold-game')).toBeNull();
    expect(placeholderAssetFor(undefined)).toBeNull();
  });
});

describe('ensurePlaceholderAsset', () => {
  it('writes the neutral SVG once and never overwrites an existing file', async () => {
    await ensurePlaceholderAsset(root, 'scaffold-react');
    const file = path.join(root, 'public/images/placeholder.svg');
    expect(await fs.readFile(file, 'utf-8')).toBe(PLACEHOLDER_SVG);
    await fs.writeFile(file, '<svg id="custom"/>');
    await ensurePlaceholderAsset(root, 'scaffold-react');
    expect(await fs.readFile(file, 'utf-8')).toBe('<svg id="custom"/>');
  });

  it('writes nothing for game scaffolds', async () => {
    expect(await ensurePlaceholderAsset(root, 'scaffold-3d-arena')).toBeNull();
    expect(await fs.readdir(root)).toEqual([]);
  });
});

describe('rewritePlaceholderImages', () => {
  const none = () => false;

  it('gives a src-less placeholder the neutral placeholder file', () => {
    const src = '<img alt="Hero" data-codebase-placeholder-path="public/images/hero.webp" data-codebase-placeholder-prompt="x" />';
    const out = rewritePlaceholderImages(src, { exists: none });
    expect(out.source).toBe('<img src="/images/placeholder.svg" alt="Hero" data-codebase-placeholder-path="public/images/hero.webp" data-codebase-placeholder-prompt="x" />');
    expect(out.usedAssets.map((a) => a.file)).toEqual(['public/images/placeholder.svg']);
  });

  it('uses the static placeholder for plain HTML slots', () => {
    const src = '<img data-codebase-placeholder-path="assets/team.webp" alt="Team">';
    const out = rewritePlaceholderImages(src, { exists: none });
    expect(out.source).toContain('src="assets/placeholder.svg"');
  });

  it('points a slot at the image the user already generated', () => {
    const src = '<img src="/images/placeholder.svg" data-codebase-placeholder-path="public/images/hero.webp" />';
    const out = rewritePlaceholderImages(src, { exists: (rel) => rel === 'public/images/hero.webp' });
    expect(out.source).toBe('<img src="/images/hero.webp" data-codebase-placeholder-path="public/images/hero.webp" />');
    expect(out.usedAssets).toEqual([]);
  });

  it('leaves real and dynamic sources alone', () => {
    const real = '<img src="/images/hero.webp" data-codebase-placeholder-path="public/images/hero.webp" />';
    const dynamic = '<img src={item.image} data-codebase-placeholder-path="public/images/card.webp" />';
    expect(rewritePlaceholderImages(real, { exists: none }).source).toBe(real);
    expect(rewritePlaceholderImages(dynamic, { exists: none }).source).toBe(dynamic);
  });

  it('ignores images that are not placeholders', () => {
    const src = '<img alt="logo"><img src="/logo.svg" alt="x">';
    expect(rewritePlaceholderImages(src, { exists: none }).source).toBe(src);
  });
});

describe('export of placeholder images', () => {
  it('ships no src-less placeholder and bundles the neutral asset it references', async () => {
    await fs.mkdir(path.join(root, 'app'), { recursive: true });
    await fs.mkdir(path.join(root, 'public'), { recursive: true });
    await fs.writeFile(path.join(root, 'public/favicon.ico'), '');
    await fs.writeFile(
      path.join(root, 'app/page.tsx'),
      'export default function Page() { return <img alt="Hero" data-codebase-placeholder-path="public/images/hero.webp" />; }\n',
    );
    const appended: any[] = [];
    const archive = {
      file: () => {},
      append: (content: string, opts: any) => appended.push({ content, ...opts }),
    };
    await appendProjectSource(archive, root);
    const page = appended.find((a) => a.name === 'app/page.tsx');
    expect(page.content).toContain('<img src="/images/placeholder.svg" alt="Hero"');
    const asset = appended.find((a) => a.name === 'public/images/placeholder.svg');
    expect(asset?.content).toBe(PLACEHOLDER_SVG);
  });
});

describe('preview placeholder script', () => {
  it('is valid JavaScript and prefers an already generated image', () => {
    const script = buildPlaceholderScript('project-1');
    const body = script.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    expect(() => new Function(body)).not.toThrow();
    expect(body).toContain('function showGenerated(img,path)');
    expect(body).toContain('/placeholder\\.svg(\\?|$)/i');
  });

  it('does not advertise click-to-regenerate that nothing in the workspace handles', () => {
    const body = buildPlaceholderScript('project-1');
    expect(body).not.toContain('codebase-generate-image-request');
    expect(body).not.toContain('Click to regenerate');
    expect(body).not.toContain("setAttribute('role','button')");
    // No parent-to-preview message channel is left listening either.
    expect(body).not.toContain("window.addEventListener('message'");
  });
});
