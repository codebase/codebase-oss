/**
 * Image Caption Service
 *
 * Routes image attachments through the configured vision sidecar regardless
 * of which chat model the user selected. Text-only build models receive the
 * resulting caption rather than raw image bytes.
 *
 * Why a sidecar instead of per-model multimodal:
 *   - Single code path. Composer doesn't care about model capabilities.
 *   - Caption is auditable and prompt-injection-resistant — the chat
 *     model sees fenced text, never raw pixels with embedded text.
 */

import { createLogger } from '../lib/logger.js';
import { describeImageBase64, isVisionAvailable } from '../agent/vision.js';

const log = createLogger('ImageCaption');

/**
 * Caption a single image. Returns the description string, or null on
 * any failure (network, auth, non-OK status, empty response). Failures
 * are logged but never thrown — the upstream caller should treat null
 * as "caption unavailable" and proceed with a placeholder.
 *
 * @param {string} base64 - Base64-encoded image bytes (no data: prefix).
 * @param {string} [mimeType] - Image mime type. Defaults to image/jpeg.
 * @param {string} [hint] - Optional user-provided hint to bias caption focus.
 * @returns {Promise<string|null>}
 */
export async function captionImage(base64, mimeType, hint) {
  if (!base64) return null;

  if (!isVisionAvailable()) {
    log.warn('Caption unavailable: vision sidecar is not configured');
    return null;
  }

  try {
    return await describeImageBase64(base64, mimeType, { promptHint: hint });
  } catch (err) {
    log.warn('Vision caption failed', { error: err.message });
    return null;
  }
}

/**
 * Caption multiple images, at most `concurrency` at once. Each result is
 * null if its caption call failed. Order matches input order.
 *
 * @param {Array<{base64: string, mimeType?: string, name?: string}>} images
 * @param {string} [hint]
 * @returns {Promise<Array<string|null>>}
 */
export const CAPTION_CONCURRENCY = 2;

export async function captionImages(images, hint, { concurrency = CAPTION_CONCURRENCY } = {}) {
  if (!Array.isArray(images) || !images.length) return [];
  // A few at a time: one message must not fan out into a burst of vision
  // calls against the shared sidecar.
  const results = new Array(images.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < images.length) {
      const index = next++;
      const img = images[index];
      results[index] = await captionImage(img.base64, img.mimeType, hint);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, images.length) }, worker));
  return results;
}
