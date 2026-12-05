/**
 * generate_image: text-to-image through the AI Power Grid client, saved
 * into the project tree.
 */

import fs from 'fs/promises';
import path from 'path';
import { generateGridImage, isGridImagesConfigured, GRID_VALID_SIZES } from '../../lib/gridImages.js';
import { finalizeImagePrompt } from '../../lib/imagePrompt.js';
import { writeFileAtomic } from './shared.js';

export function createImageTools(ctx) {
  const { root, log, safePath } = ctx;

  return {
    /**
     * Generate an image from a text prompt and save it to the project.
     * Uses the AI Power Grid /v1 client shared with the placeholder route.
     */
    async generate_image({ prompt, path: imgPath, width = 1024, height = 1024 }) {
      if (!prompt) return 'Error: "prompt" parameter is required.';
      if (!imgPath) return 'Error: "path" parameter is required.';
      if (!isGridImagesConfigured()) {
        return 'Error: Image generation is not configured. Use a CSS gradient or SVG placeholder instead.';
      }

      const sizeKey = `${width}x${height}`;
      if (!GRID_VALID_SIZES.has(sizeKey)) {
        return `Error: Invalid dimensions ${sizeKey}. Valid pairs: ${[...GRID_VALID_SIZES].join(', ')}.`;
      }

      let outputPath;
      try {
        outputPath = await safePath(root, imgPath, { write: true });
      } catch (err) {
        return `Error: ${err.message}`;
      }

      const startTime = Date.now();
      try {
        // Every image lands on a website; a prompt that mentions the site
        // gets a picture of one. Describe the physical subject only.
        const { buffer, model } = await generateGridImage({ prompt: finalizeImagePrompt(prompt), width, height });
        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await writeFileAtomic(outputPath, buffer);

        log.info('Image generated and saved', {
          path: imgPath,
          size: buffer.length,
          width,
          height,
          model,
          elapsed: `${((Date.now() - startTime) / 1000).toFixed(1)}s`,
        });

        return `Generated image saved to ${imgPath} (${width}x${height}, ${(buffer.length / 1024).toFixed(0)}KB)`;
      } catch (err) {
        log.error('Image generation failed', { error: err.message, prompt: prompt.slice(0, 80) });
        return `Error generating image: ${err.message}. Use a CSS gradient or SVG placeholder instead.`;
      }
    },
  };
}
