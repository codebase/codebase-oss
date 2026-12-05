import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const generateImageTool = vi.hoisted(() => vi.fn());
vi.mock('../agent/toolHandlers.js', () => ({
  createToolHandlers: vi.fn(() => ({ generate_image: generateImageTool })),
}));

import {
  createStandInImageGenerator,
  runBuildImagesPhase,
  runDeferredImagePass,
  toolImageGenerator,
} from '../agent/nativeStream/buildImagesPhase.js';

let root: string;
const log = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };

beforeEach(async () => {
  vi.clearAllMocks();
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'build-images-phase-')));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('toolImageGenerator', () => {
  it('reports success only when the generate_image tool saved the file', async () => {
    const generate = toolImageGenerator({ session: { sessionId: 's' }, projectId: 'p', projectDir: root, log });
    generateImageTool.mockResolvedValueOnce('Generated image saved to public/images/a.webp (1216x832, 80KB)');
    await expect(generate({ prompt: 'a', path: 'public/images/a.webp', width: 1216, height: 832 })).resolves.toBe(true);
    generateImageTool.mockResolvedValueOnce('Error: AIPG_API_KEY not configured.');
    await expect(generate({ prompt: 'b', path: 'public/images/b.webp', width: 1216, height: 832 })).resolves.toBe(false);
    expect(generateImageTool).toHaveBeenCalledWith({ prompt: 'a', path: 'public/images/a.webp', width: 1216, height: 832 });
  });
});

describe('runBuildImagesPhase', () => {
  it('uses the session scaffold and emits progress for the images it generates', async () => {
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(path.join(root, 'src/App.tsx'), '<img src="/images/hero.webp" alt="Hero" />');
    generateImageTool.mockImplementation(async ({ path: rel }: { path: string }) => {
      await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
      await fs.writeFile(path.join(root, rel), 'img');
      return `Generated image saved to ${rel}`;
    });
    const sendAll = vi.fn();

    const result = await runBuildImagesPhase({
      session: { sessionId: 's', scaffoldId: 'scaffold-react', originalPrompt: 'a ceramics shop' },
      projectId: 'p',
      projectDir: root,
      sendAll,
      log,
    });

    expect(result?.generated).toEqual(['public/images/hero.webp']);
    expect(generateImageTool.mock.calls[0][0].prompt).toContain('a ceramics shop');
    expect(sendAll).toHaveBeenCalledWith('progress', expect.objectContaining({ data: 'build-images' }));
    expect(await fs.readFile(path.join(root, 'src/App.tsx'), 'utf-8')).toBe('<img src="images/hero.webp" alt="Hero" />');
  });

  it('fills placeholder slots on first builds but not on follow-ups', async () => {
    const slot = '<img src="images/placeholder.svg" alt="Sunlit pottery studio" />';
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.mkdir(path.join(root, 'public/images'), { recursive: true });
    await fs.writeFile(path.join(root, 'public/images/placeholder.svg'), '<svg/>');
    await fs.writeFile(path.join(root, 'src/App.tsx'), slot);
    const generateImage = vi.fn(async ({ path: rel }: { path: string }) => {
      await fs.writeFile(path.join(root, rel), 'img');
      return true;
    });
    const session = { sessionId: 's', scaffoldId: 'scaffold-react', originalPrompt: 'a ceramics shop' };

    await runBuildImagesPhase({ session, projectId: 'p', projectDir: root, sendAll: vi.fn(), log, generateImage, isFollowUp: true });
    expect(generateImage).not.toHaveBeenCalled();
    expect(await fs.readFile(path.join(root, 'src/App.tsx'), 'utf-8')).toBe(slot);

    await runBuildImagesPhase({ session, projectId: 'p', projectDir: root, sendAll: vi.fn(), log, generateImage });
    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(await fs.readFile(path.join(root, 'src/App.tsx'), 'utf-8'))
      .toBe('<img src="images/sunlit-pottery-studio.webp" alt="Sunlit pottery studio" />');
  });

  it('never fails the build when the pass itself throws', async () => {
    const result = await runBuildImagesPhase({
      session: { sessionId: 's', get scaffoldId(): string { throw new Error('boom'); } },
      projectId: 'p',
      projectDir: root,
      sendAll: vi.fn(),
      log,
      generateImage: vi.fn(),
    });
    expect(result).toBeNull();
    expect(log.warn).toHaveBeenCalledWith('build image pass failed', expect.objectContaining({ error: 'boom' }));
  });
});

describe('deferred image generation', () => {
  const reactSession = { sessionId: 's', scaffoldId: 'scaffold-react', originalPrompt: 'a ceramics shop' };

  it('stands in for every missing raster before the commit and records what to generate later', async () => {
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(root, 'src/App.tsx'),
      '<img src="/images/hero.webp" alt="Hero" /><style>.a{background:url(/images/bg.png)}</style>',
    );
    const standIn = createStandInImageGenerator({ projectDir: root, log });

    const result = await runBuildImagesPhase({
      session: reactSession, projectId: 'p', projectDir: root, sendAll: vi.fn(), log, generateImage: standIn.generate,
    });

    expect(result?.generated.sort()).toEqual(['public/images/bg.png', 'public/images/hero.webp']);
    expect(standIn.requests.map((r) => r.path).sort()).toEqual(['public/images/bg.png', 'public/images/hero.webp']);
    expect(standIn.requests[0]).toMatchObject({ prompt: expect.any(String), width: expect.any(Number), height: expect.any(Number) });
    const { default: sharp } = await import('sharp');
    const meta = await sharp(path.join(root, 'public/images/hero.webp')).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(standIn.requests.find((r) => r.path.endsWith('hero.webp'))!.width);
    // The source keeps pointing at the real path, so the swap needs no rewrite.
    expect(await fs.readFile(path.join(root, 'src/App.tsx'), 'utf-8')).toContain('src="images/hero.webp"');
  });

  it('declines svg targets so the pass writes the neutral SVG itself', async () => {
    const standIn = createStandInImageGenerator({ projectDir: root, log });
    await expect(standIn.generate({ prompt: 'x', path: 'public/images/a.svg', width: 64, height: 64 })).resolves.toBe(false);
    expect(standIn.requests).toEqual([]);
  });

  it('overwrites the stand-ins in place after done, commits once and reloads the preview', async () => {
    await fs.mkdir(path.join(root, 'public/images'), { recursive: true });
    await fs.writeFile(path.join(root, 'public/images/hero.webp'), 'stand-in');
    const generateImage = vi.fn(async ({ path: rel }: { path: string }) => {
      await fs.writeFile(path.join(root, rel), 'real image');
      return true;
    });
    const commit = vi.fn().mockResolvedValue(undefined);
    const rebuild = vi.fn();
    const sendAll = vi.fn();
    const requests = [{ prompt: 'A hero image of ceramics', path: 'public/images/hero.webp', width: 1216, height: 832 }];

    const result = await runDeferredImagePass({
      session: { ...reactSession, devServerPort: 5173 }, projectId: 'p', projectDir: root, requests, sendAll, log, generateImage, commit, rebuild,
    });

    expect(generateImage).toHaveBeenCalledWith(requests[0]);
    expect(await fs.readFile(path.join(root, 'public/images/hero.webp'), 'utf-8')).toBe('real image');
    expect(result).toEqual({ generated: ['public/images/hero.webp'], failed: [] });
    expect(commit).toHaveBeenCalledWith(root, 'build: generate images');
    expect(rebuild).not.toHaveBeenCalled();
    expect(sendAll).toHaveBeenCalledWith('quality-pass', expect.objectContaining({ step: 'images', background: true }));
    expect(sendAll).toHaveBeenCalledWith('preview-reload', { projectId: 'p', reason: 'images', files: ['public/images/hero.webp'] });
    expect(sendAll).not.toHaveBeenCalledWith('progress', expect.anything());
  });

  it('falls back to the neutral SVG for an image the provider could not make', async () => {
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.mkdir(path.join(root, 'public/images'), { recursive: true });
    await fs.writeFile(path.join(root, 'public/images/hero.webp'), 'stand-in');
    await fs.writeFile(path.join(root, 'src/App.tsx'), '<img src="images/hero.webp" alt="Hero" />');
    const sendAll = vi.fn();

    const result = await runDeferredImagePass({
      session: { ...reactSession, devServerPort: 5173 }, projectId: 'p', projectDir: root, sendAll, log,
      requests: [{ prompt: 'x', path: 'public/images/hero.webp', width: 1216, height: 832 }],
      generateImage: vi.fn(async () => false),
      commit: vi.fn(),
    });

    expect(result).toEqual({ generated: [], failed: ['public/images/hero.webp'] });
    expect(await fs.access(path.join(root, 'public/images/hero.webp')).then(() => true, () => false)).toBe(false);
    expect(await fs.readFile(path.join(root, 'src/App.tsx'), 'utf-8')).toContain('src="images/placeholder.svg"');
    expect(sendAll).toHaveBeenCalledWith('preview-reload', expect.objectContaining({ reason: 'images' }));
  });

  it('rebuilds a dist-served tree so the new files are picked up, and stops when aborted', async () => {
    await fs.mkdir(path.join(root, 'dist'), { recursive: true });
    await fs.writeFile(path.join(root, 'dist/index.html'), '<html></html>');
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
    const rebuild = vi.fn().mockResolvedValue(undefined);
    const commit = vi.fn();
    const generateImage = vi.fn(async () => true);
    const requests = [{ prompt: 'x', path: 'public/images/a.webp', width: 8, height: 8 }];

    await runDeferredImagePass({ session: reactSession, projectId: 'p', projectDir: root, requests, sendAll: vi.fn(), log, generateImage, commit, rebuild });
    expect(rebuild).toHaveBeenCalledWith(root);
    expect(commit).toHaveBeenCalledTimes(1);

    const controller = new AbortController();
    controller.abort();
    const aborted = await runDeferredImagePass({
      session: reactSession, projectId: 'p', projectDir: root, requests, sendAll: vi.fn(), log, generateImage, commit, rebuild, signal: controller.signal,
    });
    expect(aborted).toEqual({ generated: [], failed: [], aborted: true });
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
