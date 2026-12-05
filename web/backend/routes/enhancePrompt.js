/**
 * POST /api/enhance-prompt — lightweight prompt rewriter
 *
 * Takes a short user prompt and returns an expanded, more descriptive
 * version that produces better build outputs. Signed-in only, uses a
 * cheap model, and is rate-limited per user on every plan.
 *
 * The system prompt is scaffold-aware: it injects authoritative version
 * facts pulled from each scaffold's package.json so the enhanced prompt
 * mentions the same stack we'll actually build with (e.g. Next.js 15
 * not Next.js 14, Tailwind 4 not 3 when scaffold-next is the target).
 *
 * Body: { prompt: string }
 * Response: { enhanced: string, original: string }
 */
import { Router } from 'express';
import { promises as fsp } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getProviderEndpoint, PROVIDERS } from '../providers/registry.js';
import { createLogger } from '../lib/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireAuthOrSession } from './oauth.js';
import { resolveScaffoldSource } from '../services/scaffoldPresets.js';
import { SCAFFOLD_CATALOG } from '../services/scaffoldCatalog.js';

const router = Router();
const log = createLogger('EnhancePrompt');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// web/backend/routes/  →  web/scaffolding/
import { SCAFFOLDS_ROOT } from '../lib/scaffoldsRoot.js';

/**
 * Read a scaffold's package.json and extract a short, human-readable
 * stack summary the enhancer LLM can quote verbatim. Strips ^/~ prefixes
 * and trims to the major version so enhanced prompts say "Next.js 15"
 * not "Next.js ^15.5.10".
 */
async function readStackFacts(scaffoldId) {
  try {
    const pkgPath = path.join(SCAFFOLDS_ROOT, resolveScaffoldSource(scaffoldId).dir, 'package.json');
    const raw = await fsp.readFile(pkgPath, 'utf-8');
    const pkg = JSON.parse(raw);
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const major = (v) => {
      if (!v) return null;
      const m = v.match(/(\d+)/);
      return m ? m[1] : null;
    };
    return {
      next: major(deps.next),
      react: major(deps.react),
      vite: major(deps.vite),
      tailwindcss: major(deps.tailwindcss),
      typescript: major(deps.typescript),
      hasRadix: Object.keys(deps).some((k) => k.startsWith('@radix-ui/')),
    };
  } catch {
    return null;
  }
}

/**
 * Build a one-line stack summary per scaffold. Emitted into the system
 * prompt so the enhancer aligns its rewrite with our actual versions
 * instead of whatever the LLM's training data assumed.
 */
function describeStack(scaffoldId, label, intent, facts) {
  if (!facts) return `- ${label}: ${intent}`;
  const parts = [];
  if (facts.next) parts.push(`Next.js ${facts.next}`);
  if (facts.react && !facts.next) parts.push(`React ${facts.react}`);
  if (facts.react && facts.next) parts.push(`React ${facts.react}`);
  if (facts.vite && !facts.next) parts.push(`Vite ${facts.vite}`);
  if (facts.tailwindcss) parts.push(`Tailwind ${facts.tailwindcss}`);
  if (facts.typescript) parts.push(`TypeScript ${facts.typescript}`);
  if (facts.hasRadix) parts.push(`Radix UI`);
  const stack = parts.length > 0 ? parts.join(' + ') : 'no JS deps';
  return `- ${label} (${scaffoldId}): ${intent}. Stack: ${stack}.`;
}

/**
 * One line per routable scaffold: its catalog label and the `use when` text
 * the router itself reads, so the enhancer biases toward the same fits.
 */
const STACK_DESCRIPTIONS = SCAFFOLD_CATALOG.map(({ id, label, use }) => ({ id, label, intent: use }));

// Cached at module load — scaffolds rarely change between deploys, and the
// enhancer hits this on every call. ~6 file reads, totals ~5ms cold.
let STACK_FACTS_PROMISE = null;
async function getStackFactsBlock() {
  if (!STACK_FACTS_PROMISE) {
    STACK_FACTS_PROMISE = (async () => {
      const lines = await Promise.all(STACK_DESCRIPTIONS.map(async ({ id, label, intent }) => {
        const facts = await readStackFacts(id);
        return describeStack(id, label, intent, facts);
      }));
      return lines.join('\n');
    })().catch((err) => {
      log.warn('Stack facts load failed; falling back to scaffold-free enhancer', { error: err.message });
      STACK_FACTS_PROMISE = null;
      return '';
    });
  }
  return STACK_FACTS_PROMISE;
}

function buildSystemPrompt(stackFactsBlock) {
  return `You are a prompt enhancement assistant for an AI app builder. The user gives you a description of what they want to build. Your job is to return an improved version of the prompt that will produce a better build result.

Our build pipeline picks ONE of these scaffolds based on the prompt — your enhanced prompt should bias toward the best fit and use the EXACT framework versions listed below (do NOT invent older versions like Next.js 14 if the actual scaffold ships Next.js 15):

${stackFactsBlock || '(stack facts unavailable — enhance generically)'}

Adapt to what the user wrote:
- SHORT prompts (under ~200 chars): expand into 2-4 sentences with specifics — UI style, colour scheme, key features, layout. Write in first person ("I want…" / "Build me…").
- DETAILED prompts (bullet points, constraints, design notes): preserve the structure. Tighten wording, fill gaps (missing colour palette, responsive behaviour, accessibility notes), reorder for clarity. Do NOT flatten bullets into a paragraph.

Stack alignment rules:
- If the prompt clearly fits one of our scaffolds, name the framework + the major version we ship (e.g. "Built on Next.js 15 (App Router) with Tailwind 4" — copy versions from the list above).
- If the user already named a different framework or version, leave their choice alone — never override an explicit user preference.
- Don't invent dependencies that aren't listed above. If you mention a UI lib, only mention Radix when the picked scaffold actually ships it.
- Mention TypeScript only when the scaffold ships it (everything except vanilla does).

Universal rules:
- Keep the user's original intent — do not change what they want to build.
- Do NOT invent features the user didn't ask for; only fill in obvious missing specifics.
- Return ONLY the enhanced prompt text — no preamble, no "Here's your improved prompt", no markdown fences.`;
}

// A build prompt, not a document: long inputs are where the cost is.
export const ENHANCE_PROMPT_MAX_CHARS = 8000;

// Signed-in only, with a strict per-user bucket on every plan (10 at once,
// then one a minute). Unmetered, so no tier is unlimited: this bounds what
// one account can spend on the platform's enhancer models.
const ENHANCE_LIMIT = { capacity: 10, refillPerSec: 1 / 60 };
const enhanceLimiter = rateLimit({
  family: 'enhance-prompt',
  limits: {
    anon: ENHANCE_LIMIT,
    free: ENHANCE_LIMIT,
    starter: ENHANCE_LIMIT,
    builder: ENHANCE_LIMIT,
    pro: ENHANCE_LIMIT,
  },
});

router.post(['/api/enhance-prompt', '/enhance-prompt'], requireAuthOrSession, enhanceLimiter, async (req, res) => {
  const { prompt } = req.body || {};

  if (!prompt || typeof prompt !== 'string' || prompt.trim().length < 3) {
    return res.status(400).json({ error: 'prompt required (min 3 chars)' });
  }
  if (prompt.length > ENHANCE_PROMPT_MAX_CHARS) {
    return res.status(400).json({ error: `prompt must be at most ${ENHANCE_PROMPT_MAX_CHARS} characters` });
  }

  const trimmed = prompt.trim();

  // Resolve the scaffold-aware system prompt once per request. The
  // underlying facts block is cached at module level, so this is a
  // fast string concat after the first call.
  const stackFactsBlock = await getStackFactsBlock();
  const systemPrompt = buildSystemPrompt(stackFactsBlock);

  // Try providers in cost order (cheapest first). Enhancement is a simple
  // rewrite task — any small model works. If a provider fails (delinquent
  // account, rate-limited, timeout), fall through to the next one.
  const ENHANCE_PROVIDERS = [
    { id: 'groq',     model: null },             // cheapest cloud inference
    { id: 'cerebras', model: 'llama3.1-8b' },    // free tier
    { id: 'google',   model: 'gemini-3.1-flash-lite' },
    { id: 'zhipu',    model: 'glm-5.2' },
    { id: 'moonshot', model: 'kimi-k2.7-code' },
    { id: 'openai',   model: null },
  ];

  // Build the list of available providers (have key + not disabled)
  const candidates = ENHANCE_PROVIDERS.filter(({ id }) => {
    const provider = PROVIDERS[id];
    if (provider?.disabled) return false;
    const ep = getProviderEndpoint(id);
    return !!ep?.apiKey;
  });

  if (candidates.length === 0) {
    log.warn('No provider available for prompt enhancement');
    return res.status(503).json({ error: 'no enhancement provider available' });
  }

  // Scale max_tokens to the input length — short prompts need ~300, long ones need more room.
  const maxTokens = Math.min(800, Math.max(300, Math.ceil(trimmed.length * 0.6)));
  let lastError = null;

  for (const { id, model: preferredModel } of candidates) {
    const endpoint = getProviderEndpoint(id);
    const providerDef = PROVIDERS[id];
    const model = preferredModel || providerDef?.models?.[0]?.id || 'llama-3.3-70b-versatile';

    try {
      const response = await fetch(`${endpoint.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${endpoint.apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: trimmed },
          ],
          max_tokens: maxTokens,
          temperature: id === 'moonshot' ? 1 : 0.7,
        }),
        signal: AbortSignal.timeout(12_000),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        log.warn('Enhancement provider failed, trying next', { provider: id, model, status: response.status, body: errBody.slice(0, 200) });
        lastError = `${id}: ${response.status}`;
        continue;
      }

      const data = await response.json();
      const enhanced = data.choices?.[0]?.message?.content?.trim();

      if (!enhanced || enhanced.length < trimmed.length * 0.5) {
        // LLM returned empty or suspiciously short output — echo original
        // so the frontend can distinguish via the `skipped` flag.
        return res.json({ enhanced: trimmed, original: trimmed, skipped: true });
      }

      return res.json({ enhanced, original: trimmed, skipped: false });
    } catch (err) {
      log.warn('Enhancement provider threw, trying next', { provider: id, model, error: err.message });
      lastError = `${id}: ${err.message}`;
      continue;
    }
  }

  // All providers exhausted
  log.warn('All enhancement providers failed', { lastError });
  return res.status(502).json({ error: 'enhancement failed' });
});

export default router;
