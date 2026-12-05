import { describe, expect, it } from 'vitest';

import {
  diskPathForImageUrl,
  imageServingStyleFor,
  imageSrcFor,
} from '../agent/build/imageAssetPaths.js';

describe('imageServingStyleFor', () => {
  it('classifies web scaffolds and leaves the rest alone', () => {
    expect(imageServingStyleFor('scaffold-react')).toBe('vite');
    expect(imageServingStyleFor('scaffold-next')).toBe('next');
    expect(imageServingStyleFor('scaffold-base')).toBe('next');
    expect(imageServingStyleFor('scaffold-vanilla')).toBe('static');
    expect(imageServingStyleFor('scaffold-game')).toBeNull();
    expect(imageServingStyleFor(undefined)).toBeNull();
  });
});

describe('imageSrcFor', () => {
  it('makes Vite component URLs document-relative so they resolve under /preview/<id>/', () => {
    expect(imageSrcFor('scaffold-react', 'public/images/hero.webp', 'src/App.tsx')).toBe('images/hero.webp');
    expect(imageSrcFor('scaffold-react', 'public/images/hero.webp', 'src/components/Hero.tsx')).toBe('images/hero.webp');
  });

  it('keeps root-absolute public URLs where Vite rewrites them against base', () => {
    expect(imageSrcFor('scaffold-react', 'public/images/hero.webp', 'index.html')).toBe('/images/hero.webp');
    expect(imageSrcFor('scaffold-react', 'public/images/hero.webp', 'src/index.css')).toBe('/images/hero.webp');
  });

  it('imports non-public images relative to a bundled stylesheet', () => {
    expect(imageSrcFor('scaffold-react', 'src/assets/bg.webp', 'src/styles/app.css')).toBe('../assets/bg.webp');
  });

  it('keeps Next public URLs root-absolute', () => {
    expect(imageSrcFor('scaffold-next', 'public/images/hero.webp', 'app/page.tsx')).toBe('/images/hero.webp');
    expect(imageSrcFor('scaffold-base', 'public/hero.png', 'app/page.tsx')).toBe('/hero.png');
  });

  it('makes static-site URLs relative to the file that resolves them', () => {
    expect(imageSrcFor('scaffold-vanilla', 'assets/hero.webp', 'index.html')).toBe('assets/hero.webp');
    expect(imageSrcFor('scaffold-vanilla', 'assets/hero.webp', 'styles/app.css')).toBe('../assets/hero.webp');
    expect(imageSrcFor('scaffold-vanilla', 'assets/hero.webp', 'src/pages/home.js')).toBe('assets/hero.webp');
  });

  it('has no rule for unknown scaffolds', () => {
    expect(imageSrcFor('scaffold-3d', 'assets/x.png', 'src/main.ts')).toBeNull();
  });
});

describe('diskPathForImageUrl', () => {
  it('maps root-absolute and document-relative URLs into public/ for bundled scaffolds', () => {
    expect(diskPathForImageUrl('scaffold-react', '/images/hero.webp', 'src/App.tsx')).toBe('public/images/hero.webp');
    expect(diskPathForImageUrl('scaffold-react', 'images/hero.webp?v=2', 'src/App.tsx')).toBe('public/images/hero.webp');
    expect(diskPathForImageUrl('scaffold-next', '/images/hero.webp', 'app/page.tsx')).toBe('public/images/hero.webp');
  });

  it('resolves bundled stylesheet URLs as modules relative to the stylesheet', () => {
    expect(diskPathForImageUrl('scaffold-react', '../assets/bg.webp', 'src/styles/app.css')).toBe('src/assets/bg.webp');
    expect(diskPathForImageUrl('scaffold-react', '/images/bg.webp', 'src/styles/app.css')).toBe('public/images/bg.webp');
  });

  it('resolves static-site URLs against HTML and CSS files', () => {
    expect(diskPathForImageUrl('scaffold-vanilla', '../assets/hero.webp', 'styles/app.css')).toBe('assets/hero.webp');
    expect(diskPathForImageUrl('scaffold-vanilla', '/assets/hero.webp', 'src/pages/home.js')).toBe('assets/hero.webp');
  });

  it('ignores remote, inline, dynamic and escaping URLs', () => {
    expect(diskPathForImageUrl('scaffold-react', 'https://x.test/a.png', 'src/App.tsx')).toBeNull();
    expect(diskPathForImageUrl('scaffold-react', '//cdn.test/a.png', 'src/App.tsx')).toBeNull();
    expect(diskPathForImageUrl('scaffold-react', 'data:image/png;base64,AA', 'src/App.tsx')).toBeNull();
    expect(diskPathForImageUrl('scaffold-react', '/images/${slug}.png', 'src/App.tsx')).toBeNull();
    expect(diskPathForImageUrl('scaffold-vanilla', '../../x.png', 'styles/app.css')).toBeNull();
  });
});
