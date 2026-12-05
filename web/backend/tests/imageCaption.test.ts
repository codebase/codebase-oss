import { beforeEach, describe, expect, it, vi } from 'vitest';

const vision = vi.hoisted(() => ({
  available: vi.fn(),
  describe: vi.fn(),
}));

vi.mock('../agent/vision.js', () => ({
  isVisionAvailable: vision.available,
  describeImageBase64: vision.describe,
}));

import { captionImage, captionImages } from '../services/imageCaption.js';

describe('image caption service', () => {
  beforeEach(() => {
    vision.available.mockReset();
    vision.describe.mockReset();
  });

  it('returns immediately when no vision sidecar is configured', async () => {
    vision.available.mockReturnValue(false);

    await expect(captionImage('abc', 'image/png', 'menu layout')).resolves.toBeNull();
    expect(vision.describe).not.toHaveBeenCalled();
  });

  it('uses the single configured vision sidecar with the user hint', async () => {
    vision.available.mockReturnValue(true);
    vision.describe.mockResolvedValue('Three control lines overlap.');

    await expect(captionImage('abc', 'image/png', 'inspect mobile fit')).resolves.toBe(
      'Three control lines overlap.',
    );
    expect(vision.describe).toHaveBeenCalledWith('abc', 'image/png', {
      promptHint: 'inspect mobile fit',
    });
  });

  it('fails open when the configured sidecar rejects the image', async () => {
    vision.available.mockReturnValue(true);
    vision.describe.mockRejectedValue(new Error('vision offline'));

    await expect(captionImage('abc', 'image/png')).resolves.toBeNull();
  });

  it('preserves result order for multiple images', async () => {
    vision.available.mockReturnValue(true);
    vision.describe
      .mockResolvedValueOnce('first')
      .mockResolvedValueOnce('second');

    await expect(captionImages([
      { base64: 'one', mimeType: 'image/png' },
      { base64: 'two', mimeType: 'image/jpeg' },
    ], 'compare')).resolves.toEqual(['first', 'second']);
  });

  it('never runs more than two captions at once', async () => {
    vision.available.mockReturnValue(true);
    let running = 0;
    let peak = 0;
    vision.describe.mockImplementation(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return 'ok';
    });
    const results = await captionImages(Array.from({ length: 5 }, () => ({ base64: 'abc' })));
    expect(results).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(peak).toBe(2);
  });
});
