/**
 * Vision sidecar — describe an image with a vision model so the (non-vision)
 * build model can act on screenshots, mockups, and design references.
 *
 * The build models (MiniMax / Qwen) are text-only, so when the agent reads an
 * image we route it to Gemini (OpenAI-compatible endpoint) and hand back a rich
 * structured description. "Build this from my screenshot" works without making
 * the build model itself multimodal.
 */
import { promises as fs } from 'fs';
import path from 'path';
import { fetch } from '../lib/fetchWithRetry.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('Vision');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

// Cap what we send: Gemini handles large images but base64 inflates payloads.
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

export function isImagePath(p) {
  return IMAGE_EXTS.has(path.extname(String(p || '')).toLowerCase());
}

export function isVisionAvailable() {
  return !!process.env.GEMINI_API_KEY;
}

const DEFAULT_PROMPT =
  'You are describing an image for an AI app-builder that cannot see images. '
  + 'Describe it precisely and usefully for someone who must REBUILD it as a web UI. Cover: '
  + 'overall layout and structure (header, nav, sections, grid/columns), every visible UI element '
  + '(buttons, inputs, cards, lists, charts, icons) with their text labels, the color palette '
  + '(approximate hex), typography feel, spacing/density, and any state or interaction the image implies. '
  + 'If it is a screenshot of an app, name the app type. If it is a logo or photo, describe it for use as an asset. '
  + 'Be concrete and complete; do not editorialize. Output plain prose with short labeled sections.';

/**
 * Core: describe base64 image bytes with Gemini. Throws on any failure with a
 * clear message. This is the single Gemini-vision call path used by both
 * read_file (project images) and the upload caption service.
 *
 * @param {string} base64 - Base64 image bytes (no data: prefix)
 * @param {string} mimeType - e.g. image/png
 * @param {object} [opts]
 * @param {string} [opts.prompt] - Full instruction (defaults to a build-rebuild brief)
 * @param {string} [opts.promptHint] - Extra context appended to the default prompt
 */
export async function describeImageBase64(base64, mimeType, opts = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('vision unavailable: GEMINI_API_KEY not set');
  if (!base64) throw new Error('no image data');

  const dataUri = `data:${mimeType || 'image/jpeg'};base64,${base64}`;
  const baseUrl = (process.env.GOOGLE_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/, '');
  const model = process.env.VISION_MODEL || 'gemini-3.1-flash-lite';

  const text = opts.prompt
    || (opts.promptHint
      ? `${DEFAULT_PROMPT}\n\nThe user's request, for context: ${String(opts.promptHint).slice(0, 500)}`
      : DEFAULT_PROMPT);

  const body = {
    model,
    max_tokens: 1200,
    temperature: 0.2,
    messages: [
      { role: 'user', content: [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: dataUri } },
      ] },
    ],
  };

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  }, { timeoutMs: 45000, attempts: 2 });

  if (!resp.ok) {
    const errText = (await resp.text().catch(() => '')).slice(0, 300);
    log.warn('vision call failed', { status: resp.status, model });
    throw new Error(`vision model error ${resp.status}: ${errText}`);
  }
  const data = await resp.json();
  const description = data.choices?.[0]?.message?.content?.trim();
  if (!description) throw new Error('vision model returned no description');
  return description;
}

/**
 * Describe an image FILE with Gemini (reads from disk → base64 → describe).
 *
 * @param {string} absPath - Absolute path to the image file
 * @param {object} [opts] - Forwarded to describeImageBase64
 */
export async function describeImage(absPath, opts = {}) {
  const ext = path.extname(absPath).toLowerCase();
  const mime = MIME[ext];
  if (!mime) throw new Error(`not an image: ${ext}`);

  const stat = await fs.stat(absPath);
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new Error(`image too large (${(stat.size / 1024 / 1024).toFixed(1)}MB) to analyze`);
  }
  const b64 = (await fs.readFile(absPath)).toString('base64');
  return describeImageBase64(b64, mime, opts);
}
