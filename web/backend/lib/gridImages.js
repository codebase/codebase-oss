/**
 * AI Power Grid image generation — OpenAI-compatible /v1/images/generations.
 *
 * Single implementation shared by the agent tool (generate_image in
 * toolHandlers.js) and the user-facing placeholder route
 * (POST /project/:id/generate-image in routes/projects.js). Replaces the
 * legacy Horde-style /api/v2/generate/async submit+poll flow.
 *
 * Env:
 *   GRID_API_KEY      — service-account key (falls back to legacy AIPG_API_KEY)
 *   GRID_API_BASE     — default https://api.aipowergrid.io
 *   GRID_IMAGE_MODEL  — default "Krea 2 Turbo" (EXACT string, case-sensitive)
 *
 * Operator contract:
 *   - 10 req/min per key  → one backoff retry on 429
 *   - jobs run ~5–15s     → 90s request timeout
 *   - a model is only up while a Grid worker serves it → on 5xx/fault,
 *     retry once with the first currently-online image model
 *   - non-2xx returns JSON { detail } → surfaced in thrown error messages
 */
import { createLogger } from './logger.js';

const log = createLogger('GridImages');

// Standard size buckets the Grid recipes accept. Superset of the legacy
// AIPG set plus the Grid-recommended portrait bucket.
export const GRID_VALID_SIZES = new Set([
  '1024x1024', '832x1216', '1216x832', '1152x896', '1344x768', '1536x640',
]);

function cfg() {
  return {
    base: (process.env.GRID_API_BASE || 'https://api.aipowergrid.io').replace(/\/+$/, ''),
    key: process.env.GRID_API_KEY || process.env.AIPG_API_KEY || '',
    model: process.env.GRID_IMAGE_MODEL || 'Krea 2 Turbo',
  };
}

export function isGridImagesConfigured() {
  return Boolean(cfg().key);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postGeneration({ base, key, model, prompt, size }) {
  return fetch(`${base}/v1/images/generations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      prompt,
      n: 1,
      size,
      response_format: 'b64_json',
      output_format: 'webp',
    }),
    signal: AbortSignal.timeout(90_000),
  });
}

/** First image model currently served by an online worker (≠ exclude), or null. */
async function firstLiveImageModel(base, exclude) {
  try {
    const res = await fetch(`${base}/v1/status/models`, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const models = await res.json();
    const live = (Array.isArray(models) ? models : []).find(
      (m) => m?.type === 'image' && m?.name && m.name !== exclude && (m.count ?? 0) > 0,
    );
    return live?.name || null;
  } catch {
    return null;
  }
}

/**
 * Generate one image and return its bytes.
 *
 * @param {{ prompt: string, width?: number, height?: number }} args
 * @returns {Promise<{ buffer: Buffer, model: string, seed: number|null, genTimeS: number|null }>}
 * @throws Error with .code = 'NOT_CONFIGURED' | 'RATE_LIMITED' | undefined
 */
export async function generateGridImage({ prompt, width = 1024, height = 1024 }) {
  const { base, key, model } = cfg();
  if (!key) {
    const err = new Error('Image generation is not configured (set GRID_API_KEY).');
    err.code = 'NOT_CONFIGURED';
    throw err;
  }
  const size = `${width}x${height}`;

  let usedModel = model;
  let res = await postGeneration({ base, key, model: usedModel, prompt, size });

  // Rate limit: 10/min per key — one generous backoff retry.
  if (res.status === 429) {
    log.warn('Grid 429 — backing off 8s and retrying once');
    await sleep(8_000);
    res = await postGeneration({ base, key, model: usedModel, prompt, size });
    if (res.status === 429) {
      const err = new Error('Image generation is rate-limited right now — try again in a minute.');
      err.code = 'RATE_LIMITED';
      throw err;
    }
  }

  // Fault (commonly: no worker currently serves the model) — retry once with
  // whatever image model IS live so the user still gets a picture.
  if (!res.ok && res.status >= 500) {
    const fallback = await firstLiveImageModel(base, usedModel);
    if (fallback) {
      log.warn('Grid generation faulted — retrying with live model', { requested: usedModel, fallback });
      usedModel = fallback;
      res = await postGeneration({ base, key, model: usedModel, prompt, size });
    }
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Grid image gen failed (${res.status}): ${detail.slice(0, 200)}`);
  }

  const json = await res.json();
  const item = json?.data?.[0] || {};
  let buffer = null;
  if (item.b64_json) {
    buffer = Buffer.from(item.b64_json, 'base64');
  } else if (item.url) {
    const imgRes = await fetch(item.url, { signal: AbortSignal.timeout(60_000) });
    if (!imgRes.ok) throw new Error(`Generated image download failed: HTTP ${imgRes.status}`);
    buffer = Buffer.from(await imgRes.arrayBuffer());
  }
  if (!buffer || buffer.length === 0) throw new Error('Grid returned no image payload.');

  return {
    buffer,
    model: json?.grid?.model || usedModel,
    seed: item.seed ?? null,
    genTimeS: json?.grid?.gen_time_s ?? null,
  };
}
