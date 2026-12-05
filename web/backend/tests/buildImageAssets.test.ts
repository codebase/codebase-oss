import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import {
  ensureBuildImageAssets,
  findImageReferences,
  toolImageSize,
} from '../agent/build/buildImageAssets.js';
import { PLACEHOLDER_SVG } from '../agent/imagePlaceholder.js';

let root: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'build-images-')));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

async function write(rel: string, content: string | Buffer) {
  await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await fs.writeFile(path.join(root, rel), content);
}
const read = (rel: string) => fs.readFile(path.join(root, rel), 'utf-8');
const present = (rel: string) => fs.access(path.join(root, rel)).then(() => true, () => false);

function fakeGenerator(opts: { fail?: boolean } = {}) {
  return vi.fn(async ({ path: rel }: { path: string }) => {
    if (opts.fail) return false;
    await write(rel, Buffer.from('RIFFfakewebp'));
    return true;
  });
}

const HERO_TAG = '<img src="/images/hero.webp" alt="Ceramic vessel on natural linen surface" data-codebase-placeholder-path="public/images/hero.webp" data-codebase-placeholder-prompt="Elegant ceramic vase" data-codebase-placeholder-width="1216" data-codebase-placeholder-height="832" class="hero"/>';

describe('ensureBuildImageAssets', () => {
  it('generates a missing placeholder-path image and makes its src resolve under the Vite base', async () => {
    await write('src/App.tsx', `<main>${HERO_TAG}</main>`);
    await write('public/images/placeholder.svg', PLACEHOLDER_SVG);
    const generateImage = fakeGenerator();
    const sendAll = vi.fn();

    const result = await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage, sendAll });

    expect(generateImage).toHaveBeenCalledWith({
      prompt: 'Elegant ceramic vase',
      path: 'public/images/hero.webp',
      width: 1216,
      height: 832,
    });
    expect(await present('public/images/hero.webp')).toBe(true);
    const app = await read('src/App.tsx');
    expect(app).toContain('src="images/hero.webp"');
    // The preview's click-to-generate card still finds its slot.
    expect(app).toContain('data-codebase-placeholder-path="public/images/hero.webp"');
    expect(app).toContain('data-codebase-placeholder-prompt="Elegant ceramic vase"');
    expect(result.generated).toEqual(['public/images/hero.webp']);
    expect(sendAll).toHaveBeenCalledWith('progress', { message: 'Generating 1 image…', data: 'build-images' });
  });

  it('falls back to the placeholder when generation fails', async () => {
    await write('src/App.tsx', `<main>${HERO_TAG}</main>`);
    const result = await ensureBuildImageAssets({
      projectDir: root,
      scaffoldId: 'scaffold-react',
      generateImage: fakeGenerator({ fail: true }),
    });

    expect(await present('public/images/hero.webp')).toBe(false);
    expect(await present('public/images/placeholder.svg')).toBe(true);
    const app = await read('src/App.tsx');
    expect(app).toContain('src="images/placeholder.svg"');
    expect(app).toContain('data-codebase-placeholder-path="public/images/hero.webp"');
    expect(result.placeholders).toEqual(['public/images/hero.webp']);
  });

  it('falls back when the generator throws or is unavailable', async () => {
    await write('src/App.jsx', 'export default () => <img src="/images/a.webp" alt="A" />;');
    await ensureBuildImageAssets({
      projectDir: root,
      scaffoldId: 'scaffold-react',
      generateImage: vi.fn(async () => { throw new Error('grid down'); }),
    });
    expect(await read('src/App.jsx')).toContain('src="images/placeholder.svg"');

    await write('app/page.tsx', 'export default () => <img src="/images/b.webp" alt="B" />;');
    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-next' });
    expect(await read('app/page.tsx')).toContain('src="/images/placeholder.svg"');
  });

  it('respects the per-build cap, first references first', async () => {
    const tags = Array.from({ length: 6 }, (_, i) => `<img src="/images/p${i}.webp" alt="Product ${i}" />`).join('\n');
    await write('src/App.tsx', tags);
    const generateImage = fakeGenerator();

    const result = await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage, maxImages: 4 });

    expect(generateImage).toHaveBeenCalledTimes(4);
    expect(result.generated).toEqual(['public/images/p0.webp', 'public/images/p1.webp', 'public/images/p2.webp', 'public/images/p3.webp']);
    expect(result.placeholders).toEqual(['public/images/p4.webp', 'public/images/p5.webp']);
    const app = await read('src/App.tsx');
    expect(app).toContain('src="images/p3.webp"');
    expect(app).toContain('<img src="images/placeholder.svg" alt="Product 4" />');
  });

  it('generates the images of one build concurrently, reporting them in reference order', async () => {
    const tags = Array.from({ length: 4 }, (_, i) => `<img src="/images/p${i}.webp" alt="Product ${i}" />`).join('\n');
    await write('src/App.tsx', tags);
    let inFlight = 0;
    let peak = 0;
    // The first reference is the slowest, so completion order is reversed.
    const delays: Record<string, number> = { 'public/images/p0.webp': 160, 'public/images/p1.webp': 120, 'public/images/p2.webp': 80, 'public/images/p3.webp': 40 };
    const generateImage = vi.fn(async ({ path: rel }: { path: string }) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, delays[rel]));
      inFlight -= 1;
      await write(rel, Buffer.from('RIFFfakewebp'));
      return true;
    });

    const started = Date.now();
    const result = await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage, maxImages: 4 });

    expect(peak).toBe(4);
    expect(Date.now() - started).toBeLessThan(160 + 120 + 80 + 40);
    expect(result.generated).toEqual(['public/images/p0.webp', 'public/images/p1.webp', 'public/images/p2.webp', 'public/images/p3.webp']);
  });

  it('lets a slow image time out under the shared budget without losing the others', async () => {
    await write('src/App.tsx', '<img src="/images/fast.webp" alt="Fast" />\n<img src="/images/slow.webp" alt="Slow" />');
    const generateImage = vi.fn(async ({ path: rel }: { path: string }) => {
      if (rel.endsWith('slow.webp')) await new Promise((resolve) => setTimeout(resolve, 2_000));
      await write(rel, Buffer.from('RIFFfakewebp'));
      return true;
    });

    const result = await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage, budgetMs: 150 });

    expect(result.generated).toEqual(['public/images/fast.webp']);
    expect(result.placeholders).toEqual(['public/images/slow.webp']);
    expect(await read('src/App.tsx')).toContain('<img src="images/placeholder.svg" alt="Slow" />');
  });

  it('generates a reference shared by several tags once', async () => {
    await write('src/App.jsx', '<img src="/images/logo.webp" alt="Logo" /><img src="/images/logo.webp" alt="Logo" />');
    const generateImage = fakeGenerator();
    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage });
    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(await read('src/App.jsx')).toBe('<img src="images/logo.webp" alt="Logo" /><img src="images/logo.webp" alt="Logo" />');
  });

  it('leaves existing images alone and only fixes how they are addressed', async () => {
    await write('public/images/hero.webp', 'existing');
    await write('src/App.tsx', '<img src="/images/hero.webp" alt="Hero" />');
    await write('src/app.css', '.hero { background-image: url("/images/hero.webp"); }');
    await write('index.html', '<link rel="icon" href="/favicon.svg"><img src="/images/hero.webp" alt="">');
    const generateImage = fakeGenerator();

    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage });

    expect(generateImage).not.toHaveBeenCalled();
    expect(await read('public/images/hero.webp')).toBe('existing');
    expect(await read('src/App.tsx')).toBe('<img src="images/hero.webp" alt="Hero" />');
    // Vite rewrites public URLs in CSS and index.html against base itself.
    expect(await read('src/app.css')).toBe('.hero { background-image: url("/images/hero.webp"); }');
    expect(await read('index.html')).toContain('<img src="/images/hero.webp" alt="">');
  });

  it('keeps Next public URLs root-absolute and static-site URLs file-relative', async () => {
    await write('public/images/hero.webp', 'x');
    await write('app/page.tsx', 'export default () => <img src="/images/hero.webp" alt="" />;');
    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-next', generateImage: fakeGenerator() });
    expect(await read('app/page.tsx')).toContain('src="/images/hero.webp"');

    const vanilla = await fs.mkdtemp(path.join(root, 'vanilla-'));
    await fs.mkdir(path.join(vanilla, 'styles'), { recursive: true });
    await fs.mkdir(path.join(vanilla, 'src/pages'), { recursive: true });
    await fs.writeFile(path.join(vanilla, 'index.html'), '<img src="/assets/hero.webp" alt="Hero">');
    await fs.writeFile(path.join(vanilla, 'styles/app.css'), '.a{background:url(/assets/hero.webp)}');
    await fs.writeFile(path.join(vanilla, 'src/pages/home.js'), 'el.innerHTML = `<img src="/assets/hero.webp" alt="">`;');
    const generateImage = vi.fn(async ({ path: rel }: { path: string }) => {
      await fs.mkdir(path.dirname(path.join(vanilla, rel)), { recursive: true });
      await fs.writeFile(path.join(vanilla, rel), 'img');
      return true;
    });

    await ensureBuildImageAssets({ projectDir: vanilla, scaffoldId: 'scaffold-vanilla', generateImage });

    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(generateImage.mock.calls[0][0].path).toBe('assets/hero.webp');
    expect(await fs.readFile(path.join(vanilla, 'index.html'), 'utf-8')).toBe('<img src="assets/hero.webp" alt="Hero">');
    expect(await fs.readFile(path.join(vanilla, 'styles/app.css'), 'utf-8')).toBe('.a{background:url(../assets/hero.webp)}');
    expect(await fs.readFile(path.join(vanilla, 'src/pages/home.js'), 'utf-8')).toContain('src="assets/hero.webp"');
  });

  it('only handles new misses on a follow-up build', async () => {
    await write('src/App.tsx', `<main>${HERO_TAG}</main>`);
    const first = fakeGenerator();
    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage: first });
    expect(first).toHaveBeenCalledTimes(1);

    const app = await read('src/App.tsx');
    await write('src/App.tsx', `${app}\n<img src="/images/team.webp" alt="Our team" />`);
    const followUp = fakeGenerator();
    const result = await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage: followUp });

    expect(followUp).toHaveBeenCalledTimes(1);
    expect(followUp.mock.calls[0][0].path).toBe('public/images/team.webp');
    expect(result.generated).toEqual(['public/images/team.webp']);
    expect(await read('src/App.tsx')).toContain('src="images/hero.webp"');
  });

  it('writes the neutral SVG for a missing .svg instead of generating a raster', async () => {
    await write('src/App.jsx', '<img src="/images/badge.svg" alt="" />');
    const generateImage = fakeGenerator();
    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage });
    expect(generateImage).not.toHaveBeenCalled();
    expect(await read('public/images/badge.svg')).toBe(PLACEHOLDER_SVG);
  });

  it('skips game scaffolds, which ship no image assets', async () => {
    await write('src/main.ts', 'const s = "/assets/ship.png";');
    const generateImage = fakeGenerator();
    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-game', generateImage });
    expect(generateImage).not.toHaveBeenCalled();
    expect(await read('src/main.ts')).toBe('const s = "/assets/ship.png";');
  });
});

const slotTag = (name: string, prompt: string) =>
  `<img src="images/placeholder.svg" alt="${name}" data-codebase-placeholder-path="public/images/${name}.webp" data-codebase-placeholder-prompt="${prompt}" />`;

describe('ensureBuildImageAssets on first builds (fillPlaceholders)', () => {
  beforeEach(async () => {
    await write('public/images/placeholder.svg', PLACEHOLDER_SVG);
  });

  it('fills placeholder.svg slots with generated images, hero first, up to the cap', async () => {
    await write('src/App.tsx', [slotTag('hero', 'Sunlit pottery studio'), slotTag('mug', 'Glazed mug'), slotTag('bowl', 'Stoneware bowl')].join('\n'));
    const generateImage = fakeGenerator();
    const sendAll = vi.fn();

    const result = await ensureBuildImageAssets({
      projectDir: root, scaffoldId: 'scaffold-react', generateImage, sendAll, fillPlaceholders: true, maxImages: 2,
    });

    expect(generateImage.mock.calls.map(([req]) => req.path)).toEqual(['public/images/hero.webp', 'public/images/mug.webp']);
    expect(generateImage.mock.calls[0][0].prompt).toBe('Sunlit pottery studio');
    expect(result.generated).toEqual(['public/images/hero.webp', 'public/images/mug.webp']);
    expect(result.placeholders).toEqual([]);
    const app = await read('src/App.tsx');
    expect(app).toContain('<img src="images/hero.webp" alt="hero" data-codebase-placeholder-path="public/images/hero.webp" data-codebase-placeholder-prompt="Sunlit pottery studio" />');
    expect(app).toContain('<img src="images/mug.webp" alt="mug"');
    // Over the cap: left on the placeholder, attributes intact.
    expect(app).toContain(slotTag('bowl', 'Stoneware bowl'));
    expect(sendAll).toHaveBeenCalledWith('progress', { message: 'Generating 2 images…', data: 'build-images' });
    expect(sendAll).not.toHaveBeenCalledWith('progress', expect.objectContaining({ data: 'build-images-placeholder' }));
  });

  it('leaves placeholder slots alone on follow-up builds', async () => {
    const source = [slotTag('hero', 'Sunlit pottery studio'), slotTag('mug', 'Glazed mug'), slotTag('bowl', 'Stoneware bowl')].join('\n');
    await write('src/App.tsx', source);
    const generateImage = fakeGenerator();

    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage });

    expect(generateImage).not.toHaveBeenCalled();
    expect(await read('src/App.tsx')).toBe(source);
  });

  it('keeps placeholder.svg when generation fails', async () => {
    const source = slotTag('hero', 'Sunlit pottery studio');
    await write('src/App.tsx', source);

    const result = await ensureBuildImageAssets({
      projectDir: root, scaffoldId: 'scaffold-react', generateImage: fakeGenerator({ fail: true }), fillPlaceholders: true,
    });

    expect(result.generated).toEqual([]);
    expect(await read('src/App.tsx')).toBe(source);
  });

  it('only fills slots that say what they show', async () => {
    const source = [
      '<img src="images/placeholder.svg" alt="" />',
      '<img src="images/placeholder.svg" alt="Image" />',
      '<img src="images/placeholder.svg" alt="Placeholder" />',
      '<img src="images/placeholder.svg" alt="Handmade ceramic teapot" />',
    ].join('\n');
    await write('src/App.tsx', source);
    const generateImage = fakeGenerator();

    await ensureBuildImageAssets({ projectDir: root, scaffoldId: 'scaffold-react', generateImage, fillPlaceholders: true, context: 'a ceramics shop' });

    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(generateImage.mock.calls[0][0]).toMatchObject({ path: 'public/images/handmade-ceramic-teapot.webp' });
    expect(generateImage.mock.calls[0][0].prompt).toContain('Handmade ceramic teapot');
    expect(await read('src/App.tsx')).toBe(source.replace(
      '<img src="images/placeholder.svg" alt="Handmade ceramic teapot" />',
      '<img src="images/handmade-ceramic-teapot.webp" alt="Handmade ceramic teapot" />',
    ));
  });

  it('counts missing files first against the combined cap', async () => {
    await write('src/App.tsx', [
      slotTag('hero', 'Sunlit pottery studio'),
      '<img src="/images/team.webp" alt="Our team" />',
      slotTag('mug', 'Glazed mug'),
    ].join('\n'));
    const generateImage = fakeGenerator();

    const result = await ensureBuildImageAssets({
      projectDir: root, scaffoldId: 'scaffold-react', generateImage, fillPlaceholders: true, maxImages: 2,
    });

    expect(generateImage.mock.calls.map(([req]) => req.path)).toEqual(['public/images/team.webp', 'public/images/hero.webp']);
    expect(result.generated).toEqual(['public/images/team.webp', 'public/images/hero.webp']);
    const app = await read('src/App.tsx');
    expect(app).toContain('src="images/team.webp"');
    expect(app).toContain('src="images/hero.webp"');
    expect(app).toContain(slotTag('mug', 'Glazed mug'));
  });
});

describe('inferred prompts for the bike-shop gallery (prod 2026-09-28, project 21acf1f3)', () => {
  const BIKE_SHOP = 'A booking site for a neighborhood bike repair shop, with services and prices, photos of the workshop, and a form to book a repair';

  it('describes the workshop, never the booking site', async () => {
    await write('assets/placeholder.svg', PLACEHOLDER_SVG);
    await write('index.html', [
      '<img src="assets/placeholder.svg" alt="Workshop front" />',
      '<img src="assets/placeholder.svg" alt="Workshop stand" />',
      '<img src="assets/placeholder.svg" alt="Workshop tools" />',
    ].join('\n'));
    const generateImage = fakeGenerator();

    await ensureBuildImageAssets({
      projectDir: root, scaffoldId: 'scaffold-vanilla', generateImage, fillPlaceholders: true, context: BIKE_SHOP,
    });

    const calls = generateImage.mock.calls.map(([req]) => req);
    expect(calls.map((req) => req.path)).toEqual(['assets/workshop-front.webp', 'assets/workshop-stand.webp', 'assets/workshop-tools.webp']);
    for (const { prompt } of calls) {
      const subject = prompt.split('. ')[0];
      expect(subject).toMatch(/^Workshop (front|stand|tools)/);
      expect(subject).toContain('neighborhood bike repair shop');
      expect(subject).not.toMatch(/\b(site|website|booking|form|services|prices|page|app)\b/i);
      expect(prompt).toMatch(/photograph/i);
      expect(prompt).toMatch(/no screens, no user interface, no website, no text/i);
    }
  });

  it('drops the context when the description names no physical subject', async () => {
    await write('assets/placeholder.svg', PLACEHOLDER_SVG);
    await write('index.html', '<img src="assets/placeholder.svg" alt="Runner on a trail" />');
    const generateImage = fakeGenerator();

    await ensureBuildImageAssets({
      projectDir: root, scaffoldId: 'scaffold-vanilla', generateImage, fillPlaceholders: true, context: 'A dashboard to track my running mileage',
    });

    expect(generateImage.mock.calls[0][0].prompt).toMatch(/^Runner on a trail\. Real-world photograph/);
  });
});

describe('findImageReferences', () => {
  it('finds tags, url(), markdown and data literals but not imports', () => {
    const src = [
      "import hero from './assets/hero.webp';",
      'const items = [{ image: "/images/vase.webp" }];',
      '<div style="background-image: url(\'/images/bg.jpg\')"></div>',
      '<img src={"/images/logo.png"} alt="Logo" />',
    ].join('\n');
    expect(findImageReferences(src, 'src/App.jsx').map((r) => r.url)).toEqual([
      '/images/vase.webp',
      '/images/bg.jpg',
      '/images/logo.png',
    ]);
    expect(findImageReferences('![Chart](/images/chart.png)', 'content/post.md').map((r) => r.url)).toEqual(['/images/chart.png']);
  });
});

describe('toolImageSize', () => {
  it('keeps supported sizes and maps others to the closest aspect', () => {
    expect(toolImageSize(1216, 832)).toEqual({ width: 1216, height: 832 });
    expect(toolImageSize(1920, 800)).toEqual({ width: 1536, height: 640 });
    expect(toolImageSize(800, 800)).toEqual({ width: 1024, height: 1024 });
    expect(toolImageSize(0, 0)).toEqual({ width: 1216, height: 832 });
  });
});
