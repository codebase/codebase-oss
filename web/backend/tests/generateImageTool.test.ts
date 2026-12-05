/**
 * generate_image goes through the Grid /v1 client (lib/gridImages.js). The
 * legacy /api/v2 submit+poll API was retired (410), which silently turned
 * every agent and build-time image into a placeholder.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const generateGridImage = vi.fn();
const isGridImagesConfigured = vi.fn(() => true);
vi.mock('../lib/gridImages.js', () => ({
  generateGridImage: (...a: any[]) => generateGridImage(...a),
  isGridImagesConfigured: () => isGridImagesConfigured(),
  GRID_VALID_SIZES: new Set(['1024x1024', '832x1216', '1216x832', '1152x896', '1344x768', '1536x640']),
}));

// @ts-ignore — JS module
const { createToolHandlers } = await import('../agent/toolHandlers.js');

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-image-'));
  generateGridImage.mockReset();
  isGridImagesConfigured.mockReturnValue(true);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('generate_image', () => {
  it('writes the Grid image bytes to the requested path', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    generateGridImage.mockResolvedValue({ buffer: Buffer.from('RIFFxxxxWEBP'), model: 'FLUX.2 Klein 4B FP8' });
    const handlers = createToolHandlers(root, {});
    const out = await handlers.generate_image({ prompt: 'A ceramic vase', path: 'public/images/hero.webp', width: 1344, height: 768 });

    expect(generateGridImage).toHaveBeenCalledWith({ prompt: expect.stringMatching(/^A ceramic vase\. .*no user interface/i), width: 1344, height: 768 });
    expect(fs.readFileSync(path.join(root, 'public/images/hero.webp'), 'latin1')).toBe('RIFFxxxxWEBP');
    expect(out).toMatch(/^Generated image saved to public\/images\/hero\.webp \(1344x768/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('accepts the portrait bucket the Grid supports', async () => {
    generateGridImage.mockResolvedValue({ buffer: Buffer.from('x'), model: 'm' });
    const out = await createToolHandlers(root, {}).generate_image({ prompt: 'p', path: 'a.webp', width: 832, height: 1216 });
    expect(out).toMatch(/^Generated image saved/);
  });

  it('rejects sizes outside the Grid buckets without calling it', async () => {
    const out = await createToolHandlers(root, {}).generate_image({ prompt: 'p', path: 'a.webp', width: 500, height: 500 });
    expect(out).toMatch(/^Error: Invalid dimensions 500x500/);
    expect(generateGridImage).not.toHaveBeenCalled();
  });

  it('reports a missing key as unavailable', async () => {
    isGridImagesConfigured.mockReturnValue(false);
    const out = await createToolHandlers(root, {}).generate_image({ prompt: 'p', path: 'a.webp' });
    expect(out).toMatch(/^Error: Image generation is not configured/);
    expect(generateGridImage).not.toHaveBeenCalled();
  });

  it('turns a Grid failure into an error result and writes nothing', async () => {
    generateGridImage.mockRejectedValue(new Error('Grid image gen failed (503): no worker'));
    const out = await createToolHandlers(root, {}).generate_image({ prompt: 'p', path: 'public/images/a.webp' });
    expect(out).toMatch(/^Error generating image: Grid image gen failed \(503\)/);
    expect(fs.existsSync(path.join(root, 'public/images/a.webp'))).toBe(false);
  });

  it('rewrites a prompt that asks for the website before generating', async () => {
    generateGridImage.mockResolvedValue({ buffer: Buffer.from('x'), model: 'm' });
    await createToolHandlers(root, {}).generate_image({
      prompt: 'Hero image for a bike repair website, workshop front on a laptop screen', path: 'public/images/a.webp', width: 1216, height: 832,
    });
    const { prompt } = generateGridImage.mock.calls[0][0];
    expect(prompt.split('. ')[0]).not.toMatch(/\b(hero|website|laptop|screen)\b/i);
    expect(prompt).toContain('bike repair');
    expect(prompt).toMatch(/no screens, no user interface, no website, no text/i);
  });

  it('writes atomically via a same-directory temp file, byte-exact', async () => {
    const fsp = (await import('node:fs/promises')).default;
    const writeSpy = vi.spyOn(fsp, 'writeFile');
    const renameSpy = vi.spyOn(fsp, 'rename');
    const bytes = Buffer.from([0x00, 0xff, 0x80, 0x0a, 0xc3, 0x28, 0x52, 0x49, 0x46, 0x46]);
    generateGridImage.mockResolvedValue({ buffer: bytes, model: 'm' });
    try {
      await createToolHandlers(root, {}).generate_image({ prompt: 'p', path: 'public/images/a.webp' });
      const target = path.join(root, 'public/images/a.webp');
      const imageWrites = writeSpy.mock.calls.filter(([p]) => String(p).includes('a.webp'));
      expect(imageWrites).toHaveLength(1);
      const tmp = String(imageWrites[0][0]);
      expect(tmp).not.toBe(target);
      expect(path.dirname(tmp)).toBe(path.dirname(target));
      expect(renameSpy).toHaveBeenCalledWith(tmp, target);
    } finally {
      writeSpy.mockRestore();
      renameSpy.mockRestore();
    }
    expect(fs.readFileSync(path.join(root, 'public/images/a.webp')).equals(bytes)).toBe(true);
    expect(fs.readdirSync(path.join(root, 'public/images'))).toEqual(['a.webp']);
  });

  it('refuses a path outside the project', async () => {
    const out = await createToolHandlers(root, {}).generate_image({ prompt: 'p', path: '../escape.webp' });
    expect(out).toMatch(/^Error:/);
    expect(generateGridImage).not.toHaveBeenCalled();
  });
});
