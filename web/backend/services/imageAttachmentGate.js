/**
 * Limits on chat image attachments before any vision captioning runs.
 *
 * Each image costs a vision-sidecar call. Without limits a single WebSocket
 * message could carry any number of images of any size and type, captioned
 * all at once, before the acceptable-use, anonymous and credit gates had a
 * chance to refuse the turn. These checks run first.
 */
import { consume } from '../middleware/rateLimit.js';

export const MAX_IMAGES_PER_MESSAGE = 5;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

// Anonymous visitors have no credits to meter, so their captions are capped
// per signed anonymous cookie, and per network so clearing cookies does not
// reset the allowance.
export const ANON_CAPTION_LIMIT = { capacity: 10, refillPerSec: 10 / 3600 };
export const ANON_CAPTION_IP_LIMIT = { capacity: 30, refillPerSec: 30 / 3600 };

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function decodedLength(base64) {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function sniffMime(base64) {
  const head = Buffer.from(base64.slice(0, 24), 'base64');
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 6 && /^GIF8[79]a$/.test(head.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (head.length >= 12 && head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Check the image attachments of one message. Returns `{ images }` with each
 * image's verified MIME type, or `{ error }` with a message for the user.
 */
export function validateImageAttachments(images) {
  const list = Array.isArray(images) ? images : [];
  if (list.length > MAX_IMAGES_PER_MESSAGE) {
    return { error: `Attach at most ${MAX_IMAGES_PER_MESSAGE} images per message.` };
  }
  const out = [];
  for (const image of list) {
    const base64 = typeof image?.base64 === 'string' ? image.base64 : '';
    const name = typeof image?.name === 'string' ? image.name.slice(0, 120) : 'image';
    if (!base64 || !BASE64_RE.test(base64)) return { error: `${name} is not a valid image.` };
    if (decodedLength(base64) > MAX_IMAGE_BYTES) {
      return { error: `${name} is larger than ${MAX_IMAGE_BYTES / (1024 * 1024)} MB.` };
    }
    const mimeType = sniffMime(base64);
    if (!mimeType || !ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
      return { error: `${name} must be a PNG, JPEG, WebP or GIF image.` };
    }
    out.push({ ...image, mimeType });
  }
  return { images: out };
}

/**
 * Take one anonymous caption allowance per image from both the browser's and
 * the network's bucket; false when either is used up.
 */
export function takeAnonymousCaptionAllowance({ cookieId, clientIp }, count, now = Date.now()) {
  for (let i = 0; i < count; i += 1) {
    if (cookieId && !consume(`anon-caption:cookie:${cookieId}`, ANON_CAPTION_LIMIT, now).allowed) return false;
    if (!consume(`anon-caption:ip:${clientIp || 'unknown'}`, ANON_CAPTION_IP_LIMIT, now).allowed) return false;
  }
  return true;
}
