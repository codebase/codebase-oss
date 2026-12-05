/**
 * Glue endpoints — fast, cheap inference for ambient UX (suggestions,
 * placeholders, micro-rewrites). These are not the build agent; they
 * power small one-shot decorations and surface a different reliability
 * envelope than the build pipeline.
 *
 * Routes:
 *   GET /api/glue/starter-prompts?scaffold=<id>&count=4 — capability-aware
 *     build ideas shown on the empty workspace landing. Cached per day so
 *     the model fires once per scaffold per UTC day, not per page mount.
 *
 * Caching:
 *   Bounded in-memory LRU keyed on (date-bucket, scaffold, count). Day-bucketed
 *   so the suggestions feel fresh each day. Cleared on backend restart;
 *   that's fine for ambient UX. The scaffold must be a catalog id — anything
 *   else collapses to the generic bucket, so a caller cannot mint a fresh
 *   cache key (and a fresh paid model call) per request.
 *
 * Provider chain matches enhancePrompt — cheapest small model first,
 * fall through on failure, never block the page.
 */
import { Router } from 'express';
import { getProviderEndpoint, PROVIDERS } from '../providers/registry.js';
import { createLogger } from '../lib/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { isPinnableScaffold } from '../services/scaffoldResolver.js';
import { byFamily } from '../services/scaffoldRegistry.js';

const router = Router();
const log = createLogger('Glue');

// ─── Capability description ────────────────────────────────────────────
// One-liner per capability area. Kept terse so the glue model has room
// to actually generate ideas, not echo our copy. Order matters — the
// model tends to emphasise the first few items.
const CODEBASE_CAPABILITIES = [
  'AI-generated frontends in Next.js / React / vanilla HTML',
  'Stripe checkout + subscription billing wired in one prompt',
  'Auth flows with email, Google, GitHub, or wallet sign-in',
  'TrailBase / Convex for live data + multiplayer',
  'AI image generation baked in for hero / placeholder art',
  'Themeable design systems with prebuilt token kits',
  'Deploy to a public preview URL in one click',
];

/**
 * Starter ideas are biased toward the picked app scaffold's sweet spot, in the
 * catalog's own words. Games get no hint: their starter chips are generic.
 */
const SCAFFOLD_HINTS = Object.fromEntries(
  byFamily('app').map(({ id, manifest: { routing } }) => [id, `${routing.label} — ${routing.use}`]),
);

function buildSystemPrompt(scaffold, count) {
  const stackLine = scaffold && SCAFFOLD_HINTS[scaffold]
    ? `\nThe user has picked the ${scaffold} starter — ${SCAFFOLD_HINTS[scaffold]}. Bias ideas toward that stack's sweet spot.`
    : '';
  return `You generate short, inviting build ideas for Codebase, an AI app builder where users describe an app in plain English and we build it for them.

Codebase capabilities the user can lean on:
${CODEBASE_CAPABILITIES.map((c) => `- ${c}`).join('\n')}${stackLine}

Return EXACTLY a JSON array of ${count} strings. Each string is a build prompt the user could paste into the chat as-is. Rules:
- 4 to 10 words each
- Vary the use case (don't return five SaaS landing pages)
- Be concrete: "todo app with drag-and-drop" beats "productivity app"
- No emoji, no quotes, no trailing punctuation
- No "Build a..." prefix — the chat already implies that

Return ONLY the JSON array. No prose, no markdown fence, no explanation.`;
}

// ─── In-memory cache ───────────────────────────────────────────────────
// Map<cacheKey, { prompts: string[], cachedAt: number }> used as an LRU
// (Map preserves insertion order; a hit is re-inserted at the tail). Keyed on
// `${dayBucket}|${scaffold}|${count}`. Day bucket = UTC date; sub-day
// turnover risks the model hammering for trivial reasons.
const cache = new Map();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const STARTER_PROMPT_CACHE_MAX = 128;

function dayBucket() {
  return new Date().toISOString().slice(0, 10);
}

/** A catalog scaffold id, or '' for anything the catalog does not know. */
export function normalizeStarterScaffold(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 64) return '';
  return Object.hasOwn(SCAFFOLD_HINTS, raw) || isPinnableScaffold(raw) ? raw : '';
}

export function starterPromptCacheKey(scaffold, count) {
  return `${dayBucket()}|${scaffold || '_any'}|${count}`;
}

export function starterPromptCacheGet(key, now = Date.now()) {
  const hit = cache.get(key);
  if (!hit) return null;
  cache.delete(key);
  if (now - hit.cachedAt >= CACHE_TTL_MS) return null;
  cache.set(key, hit);
  return hit;
}

export function starterPromptCacheSet(key, value) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > STARTER_PROMPT_CACHE_MAX) {
    cache.delete(cache.keys().next().value);
  }
}

export function starterPromptCacheSize() {
  return cache.size;
}

export function clearStarterPromptCache() {
  cache.clear();
}

// ─── Provider chain ────────────────────────────────────────────────────
// Same shape as enhancePrompt — cheapest first, fall through on failure.
// gpt-oss-120b on Cerebras is our preferred glue model: 100+ tok/s and
// the free tier is generous.
const GLUE_PROVIDERS = [
  { id: 'cerebras', model: 'gpt-oss-120b' },
  { id: 'groq',     model: null },
  { id: 'google',   model: 'gemini-3.1-flash-lite' },
  { id: 'zhipu',    model: 'glm-5.2' },
  { id: 'moonshot', model: 'kimi-k2.7-code' },
];

function parsePromptsFromContent(content) {
  if (!content) return null;
  // The model occasionally wraps the array in a ```json fence even when
  // we tell it not to. Strip first.
  const cleaned = content
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return null;
    const strings = parsed
      .filter((s) => typeof s === 'string')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s.length <= 120);
    return strings.length > 0 ? strings : null;
  } catch {
    return null;
  }
}

router.get(
  ['/api/glue/starter-prompts', '/glue/starter-prompts'],
  rateLimit({
    family: 'glue.starter-prompts',
    limits: {
      anon:    { capacity: 30, refillPerSec: 30 / 60 },
      free:    { capacity: 60, refillPerSec: 60 / 60 },
      starter: { capacity: 60, refillPerSec: 60 / 60 },
      builder: { capacity: 60, refillPerSec: 60 / 60 },
      pro:     { capacity: 60, refillPerSec: 60 / 60 },
    },
  }),
  async (req, res) => {
    const scaffold = normalizeStarterScaffold(req.query.scaffold);
    const requestedCount = parseInt(req.query.count, 10);
    const count = Number.isFinite(requestedCount)
      ? Math.min(Math.max(requestedCount, 1), 8)
      : 4;

    const key = starterPromptCacheKey(scaffold, count);
    const cached = starterPromptCacheGet(key);
    if (cached) {
      return res.json({ prompts: cached.prompts, source: 'cache', count: cached.prompts.length });
    }

    const candidates = GLUE_PROVIDERS.filter(({ id }) => {
      const provider = PROVIDERS[id];
      if (provider?.disabled) return false;
      const ep = getProviderEndpoint(id);
      return !!ep?.apiKey;
    });

    if (candidates.length === 0) {
      log.warn('No provider available for glue starter prompts');
      return res.status(503).json({ error: 'no glue provider configured', prompts: [] });
    }

    const systemPrompt = buildSystemPrompt(scaffold, count);

    for (const { id, model: preferredModel } of candidates) {
      const endpoint = getProviderEndpoint(id);
      const providerDef = PROVIDERS[id];
      const model = preferredModel || providerDef?.models?.[0]?.id;
      if (!model) continue;

      // gpt-oss is a reasoning model: hidden CoT tokens eat the budget
      // before visible content streams. Cap reasoning and raise headroom.
      const isReasoningModel = /gpt-oss|o1|reasoning/i.test(model);
      const body = {
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Generate ${count} build ideas now.` },
        ],
        max_tokens: isReasoningModel ? 2000 : 400,
        temperature: id === 'moonshot' ? 1 : 0.9,
      };
      if (isReasoningModel) body.reasoning_effort = 'low';

      try {
        const response = await fetch(`${endpoint.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${endpoint.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        });

        if (!response.ok) {
          log.warn('Glue provider failed, trying next', { provider: id, model, status: response.status });
          continue;
        }

        const data = await response.json();
        const content = data?.choices?.[0]?.message?.content;
        const prompts = parsePromptsFromContent(content);
        if (!prompts || prompts.length < Math.min(count, 2)) {
          log.warn('Glue returned unparseable / too-short response', { provider: id, model, sample: (content || '').slice(0, 120) });
          continue;
        }

        const trimmed = prompts.slice(0, count);
        starterPromptCacheSet(key, { prompts: trimmed, cachedAt: Date.now() });
        log.info('Glue starter prompts generated', { provider: id, model, scaffold, count: trimmed.length });
        return res.json({ prompts: trimmed, source: 'live', provider: id, count: trimmed.length });
      } catch (err) {
        log.warn('Glue provider exception, trying next', { provider: id, model, error: err.message });
      }
    }

    // All providers failed — return empty array; client falls back to its
    // static skill-driven pool.
    log.warn('All glue providers exhausted for starter prompts', { scaffold, count });
    return res.json({ prompts: [], source: 'fallback', count: 0 });
  },
);

export default router;
