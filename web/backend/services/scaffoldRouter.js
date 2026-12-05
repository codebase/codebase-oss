/**
 * LLM scaffold router.
 *
 * Replaces the hand-written keyword/regex classifier that used to live in
 * scaffoldResolver.js. That approach failed in the way keyword matching always
 * fails: it could only recognise phrasings someone had thought of in advance.
 * "a 3D physics puzzle game" routed correctly only because `puzzle game` was in
 * a list; "roll a ball around and knock stuff over" matched nothing and fell
 * through to a page template.
 *
 * A model reads intent instead of surface tokens, and the option list it reads
 * is generated from scaffoldCatalog.js — so adding a scaffold changes routing
 * with no prompt edits and no regex.
 *
 * Design notes:
 *  - SMART_MODEL tier, not FAST: this decision determines the entire build, and
 *    the cost of a wrong skeleton is a wasted build.
 *  - JSON response format + validation against the catalog. A hallucinated id
 *    is treated as a failed call, never passed downstream.
 *  - Cached per prompt: routing is asked up to three times per build (question
 *    generation, plan handoff, build preparation) and must not pay for three
 *    round-trips or risk three different answers.
 *  - An explicit user pin always wins and never reaches the model.
 */
import { createHash } from 'node:crypto';

import { glueChat, isGlueAvailable } from '../glue/glueClient.js';
import { createLogger } from '../lib/logger.js';
import {
  SCAFFOLD_CATALOG,
  catalogEntry,
  catalogPromptBlock,
  isRoutableScaffold,
} from './scaffoldCatalog.js';
import { defaultScaffoldId } from './scaffoldRegistry.js';

const log = createLogger('ScaffoldRouter');

/** Routing runs on the decision tier — see glueClient's tier docstring. */
const ROUTER_MODEL = process.env.GLUE_SMART_MODEL || 'gpt-oss-120b';

/**
 * Safety nets when the model is unreachable. NOT the router — see
 * routeScaffold. Each is the scaffold whose manifest declares
 * `routing.default` for that kind.
 */
export const DEFAULT_SCAFFOLD = defaultScaffoldId('app');
const DEFAULT_GAME_SCAFFOLD = defaultScaffoldId('game');
const DEFAULT_3D_GAME_SCAFFOLD = defaultScaffoldId('3d-game');

const SYSTEM_PROMPT = `You choose which starter template ("scaffold") a web build should start from.

You are given the user's request and a catalog of scaffolds. Every scaffold is a working project skeleton. Pick the ONE whose "use when" best matches what the user actually wants to end up with.

Rules:
- Judge the FINISHED ARTIFACT, not the wording. "a site about my racing game" is a website; "a racing game" is a game.
- If the user names a framework (React, Next.js, Vue, vanilla), honour it — UNLESS they are asking for a game, in which case the game scaffold wins, because the game skeletons are what make a playable result reliable.
- Respect "do NOT use when" — it exists to separate scaffolds that look similar.
- Prefer an instant-preview scaffold unless the request genuinely needs what the bundled one provides.
- When nothing clearly fits: a playable thing -> ${DEFAULT_GAME_SCAFFOLD}, anything else -> ${DEFAULT_SCAFFOLD}.

Respond with ONLY a JSON object, no prose and no markdown fence:
{"scaffoldId": "<id from the catalog>", "reason": "<max 12 words>", "confidence": <0.0-1.0>}`;

/** Cache keyed on the exact routing input. Bounded; routing text is small. */
const CACHE_LIMIT = 500;
/** @type {Map<string, {scaffoldId: string, reason: string, source: string, confidence: number}>} */
const cache = new Map();

function cacheKey(prompt, qaText) {
  return createHash('sha256').update(`${prompt}\0${qaText}`).digest('hex');
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (hit) {
    // Refresh recency so hot prompts survive eviction.
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit || null;
}

function cacheSet(key, value) {
  cache.set(key, value);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
}

/** Exposed for tests — routing is memoised, so suites must be able to reset it. */
export function _clearScaffoldRouterCache() {
  cache.clear();
}

/** Pull the JSON object out of a model reply that may carry a fence or prose. */
function parseDecision(raw) {
  if (!raw) return null;
  const text = String(raw).trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Last-resort classification for when every routing model failed (no API
 * key, provider outage, repeated timeout, no usable answer).
 *
 * This is deliberately NOT a replacement classifier. It makes the coarse
 * calls a wrong answer is most expensive on — game vs app, then 3D vs 2D —
 * and only names a specific 3D genre when the prompt says it outright.
 * Starting a 3D brief on the 2D KAPLAY skeleton guarantees a rewrite, so a
 * prompt that says 3D never lands on a 2D scaffold. Routing quality during
 * an outage is degraded and logged as such.
 */
const THREE_D_RE = /\b(?:3d|3-d|three[\s-]?d(?:imensional)?|three\.?js|first[\s-]person|fps)\b/;
/** Checked in order; the first genre the prompt names outright wins. */
const THREE_D_GENRES = [
  ['scaffold-3d-runner', /\b(?:runner|endless\s+run|temple[\s-]run|lane[\s-]switch\w*|subway\s+surf\w*)\b/],
  ['scaffold-3d-fps', /\b(?:fps|first[\s-]person|shooting\s+gallery)\b/],
  ['scaffold-3d-voxel', /\b(?:voxel|minecraft|block[\s-]world)\b/],
  ['scaffold-3d-drive', /\b(?:driv(?:e|es|ing|er)|racing|racer|race|kart|traffic|highway)\b/],
  ['scaffold-3d-space', /\b(?:space|asteroids?|starfighter|spaceship|starship|dogfight\w*|galaxy|flight)\b/],
];

export function emergencyFallback(prompt) {
  const text = String(prompt || '').toLowerCase();
  const is3d = THREE_D_RE.test(text);
  const genre3d = is3d ? THREE_D_GENRES.find(([, pattern]) => pattern.test(text))?.[0] : null;
  const playable = (/\b(game|gameplay|player|arcade|platformer|shooter|puzzle|rpg|fps)\b/.test(text) || Boolean(genre3d))
    && !/\b(landing\s*page|portfolio|website|blog|dashboard|studio|store|saas)\b/.test(text);
  if (!playable) return DEFAULT_SCAFFOLD;
  if (!is3d) return DEFAULT_GAME_SCAFFOLD;
  return genre3d || DEFAULT_3D_GAME_SCAFFOLD;
}

/** A reply is usable only when it names a scaffold the catalog can route. */
function replyHasRoutableScaffold(content) {
  return isRoutableScaffold(parseDecision(content)?.scaffoldId);
}

function qaToText(qaHistory) {
  if (!Array.isArray(qaHistory) || qaHistory.length === 0) return '';
  return qaHistory
    .filter((qa) => qa && qa.questionText && qa.answer)
    .map((qa) => `Q: ${qa.questionText}\nA: ${qa.answer}`)
    .join('\n');
}

const APP_FRAMEWORK_TOKEN = String.raw`(?:react(?:\.js)?|next(?:\.js|js)?|vanilla(?:\s+(?:html|css|js|javascript))?)`;
const NEGATED_APP_FRAMEWORK_LIST_RE = new RegExp(
  String.raw`\b(?:do\s+not|don't|avoid|without|no)\s+(?:use|using|with)?\s*${APP_FRAMEWORK_TOKEN}(?:(?:\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+)${APP_FRAMEWORK_TOKEN})*`,
  'gi',
);

function withoutNegatedAppFrameworks(value) {
  return String(value || '').replace(NEGATED_APP_FRAMEWORK_LIST_RE, '');
}

/**
 * Resolve a framework only when the user expresses an affirmative stack
 * choice. A bare comparison such as "React vs Vue" is intentionally left
 * to the router, while instructions such as "Use React and TypeScript" are a
 * contract the starter must not contradict.
 */
function explicitlyRequestedAppScaffold(prompt, qaText = '') {
  const text = withoutNegatedAppFrameworks(`${prompt}\n${qaText}`);
  const requested = [
    ['scaffold-next', /\b(?:use|using|with|in|built\s+(?:in|with)|build(?:\s+(?:it|this|the\s+app))?\s+(?:in|with))\s+next(?:\.js|js)?\b|\bnext(?:\.js|js)?\s+(?:app|application|site|website|project)\b/i],
    ['scaffold-react', /\b(?:use|using|with|in|built\s+(?:in|with)|build(?:\s+(?:it|this|the\s+app))?\s+(?:in|with))\s+react(?:\.js)?\b|\breact(?:\.js)?\s+(?:app|application|site|website|project)\b/i],
    ['scaffold-vanilla', /\b(?:use|using|with|in|built\s+(?:in|with)|build(?:\s+(?:it|this|the\s+app))?\s+(?:in|with))\s+(?:plain\s+)?vanilla(?:\s+(?:html|css|js|javascript))?\b|\bvanilla\s+(?:app|application|site|website|project)\b/i],
  ].find(([, pattern]) => pattern.test(text));
  if (requested) return requested[0];

  // Natural briefs commonly put visual adjectives and a version between the
  // build verb and framework: "Build a polished React 19 and TypeScript ...".
  // That is still an explicit stack contract. Keep comparisons out of this
  // wider form so "build a guide comparing React vs Vue" remains an intent
  // question instead of silently pinning whichever name appears first.
  if (/\b(?:compare|comparing|comparison|versus|vs\.?)\b/i.test(text)) return null;

  const buildPhraseRequested = [
    ['scaffold-next', /\b(?:build|create|make|develop|generate)\b[^.!?\n]{0,80}\bnext(?:\.js|js)?(?:\s+\d+(?:\.\d+)*)?\b/i],
    ['scaffold-react', /\b(?:build|create|make|develop|generate)\b[^.!?\n]{0,80}\breact(?:\.js)?(?:\s+\d+(?:\.\d+)*)?\b/i],
    ['scaffold-vanilla', /\b(?:build|create|make|develop|generate)\b[^.!?\n]{0,80}\b(?:plain\s+)?vanilla(?:\s+(?:html|css|js|javascript))?\b/i],
  ].find(([, pattern]) => pattern.test(text));
  return buildPhraseRequested?.[0] || null;
}

/**
 * Choose the scaffold for a build.
 *
 * @param {string} prompt                     the user's own words
 * @param {object} [opts]
 * @param {Array<{questionText?: string, answer?: string}>} [opts.qaHistory]
 * @param {string|null} [opts.pinnedScaffoldId] explicit user choice; wins outright
 * @returns {Promise<{scaffoldId: string, reason: string, source: 'pin'|'llm'|'policy'|'fallback', confidence: number}>}
 */
export async function routeScaffold(prompt, opts = {}) {
  const { qaHistory = [], pinnedScaffoldId = null } = opts;

  if (pinnedScaffoldId && isRoutableScaffold(pinnedScaffoldId)) {
    return {
      scaffoldId: pinnedScaffoldId,
      reason: 'explicitly selected by the user',
      source: 'pin',
      confidence: 1,
    };
  }

  const text = String(prompt || '').trim();
  if (!text) {
    return { scaffoldId: DEFAULT_SCAFFOLD, reason: 'empty prompt', source: 'fallback', confidence: 0 };
  }

  const qaText = qaToText(qaHistory);
  const key = cacheKey(text, qaText);
  const cached = cacheGet(key);
  if (cached) return cached;

  const explicitAppScaffold = explicitlyRequestedAppScaffold(text, qaText);

  if (!isGlueAvailable()) {
    const fallbackScaffold = emergencyFallback(text);
    const scaffoldId = isGameScaffold(fallbackScaffold)
      ? fallbackScaffold
      : explicitAppScaffold || fallbackScaffold;
    log.warn('Scaffold routing degraded: no routing model configured', { scaffoldId });
    const result = {
      scaffoldId,
      reason: explicitAppScaffold && scaffoldId === explicitAppScaffold
        ? 'explicit framework requested by the user'
        : 'routing model unavailable',
      source: /** @type {const} */ (explicitAppScaffold && scaffoldId === explicitAppScaffold ? 'policy' : 'fallback'),
      confidence: explicitAppScaffold && scaffoldId === explicitAppScaffold ? 1 : 0,
    };
    cacheSet(key, result);
    return result;
  }

  const userPrompt = `Catalog:\n${catalogPromptBlock()}\n\nUser request:\n"""${text}"""${
    qaText ? `\n\nClarifying answers so far:\n${qaText}` : ''
  }\n\nWhich scaffold?`;

  const started = Date.now();
  try {
    const { content } = await glueChat(
      [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      {
        model: ROUTER_MODEL,
        // gpt-oss spends part of its budget on reasoning; at 200 it could
        // run out before emitting the JSON and reply with no scaffoldId.
        maxTokens: 400,
        temperature: 0,
        responseFormat: { type: 'json_object' },
        // A reply without a routable id is a failed attempt: try the next
        // glue provider before settling for the keyword fallback.
        accept: replyHasRoutableScaffold,
      },
    );

    const decision = parseDecision(content);
    const scaffoldId = decision?.scaffoldId;

    if (!isRoutableScaffold(scaffoldId)) {
      // A hallucinated or missing id is a failed call, not a routing answer.
      throw new Error(`router returned unknown scaffoldId: ${JSON.stringify(scaffoldId)}`);
    }

    // The intent model still owns app-vs-game classification. Once it says the
    // artifact is an app, an affirmative framework request is authoritative;
    // this prevents a vanilla skeleton from contradicting "Use React" while
    // preserving the game-scaffold exception.
    const explicitFrameworkApplies = Boolean(
      explicitAppScaffold && catalogEntry(scaffoldId)?.kind !== 'game',
    );
    const gatedScaffoldId = explicitFrameworkApplies ? explicitAppScaffold : scaffoldId;
    const result = {
      scaffoldId: gatedScaffoldId,
      reason: explicitFrameworkApplies
        ? 'explicit framework requested by the user'
        : String(decision.reason || 'model choice').slice(0, 120),
      source: /** @type {const} */ (explicitFrameworkApplies ? 'policy' : 'llm'),
      confidence: explicitFrameworkApplies
        ? 1
        : Number.isFinite(decision.confidence) ? Number(decision.confidence) : 0.5,
    };
    log.info('Scaffold routed', {
      scaffoldId: gatedScaffoldId,
      recommendedScaffoldId: scaffoldId,
      confidence: result.confidence,
      elapsed: Date.now() - started,
      reason: result.reason,
    });
    cacheSet(key, result);
    return result;
  } catch (err) {
    const fallbackScaffold = emergencyFallback(text);
    const scaffoldId = isGameScaffold(fallbackScaffold)
      ? fallbackScaffold
      : explicitAppScaffold || fallbackScaffold;
    log.error('Scaffold routing failed; using degraded fallback', {
      error: err.message,
      scaffoldId,
      elapsed: Date.now() - started,
    });
    // Pipeline stages ask the same routing question more than once. Repeating
    // a provider failure only delays the first preview and cannot improve the
    // decision inside this build, so memoize the safe fallback as well.
    const result = {
      scaffoldId,
      reason: explicitAppScaffold && scaffoldId === explicitAppScaffold
        ? 'explicit framework requested by the user'
        : `routing failed: ${err.message}`,
      source: /** @type {const} */ (explicitAppScaffold && scaffoldId === explicitAppScaffold ? 'policy' : 'fallback'),
      confidence: explicitAppScaffold && scaffoldId === explicitAppScaffold ? 1 : 0,
    };
    cacheSet(key, result);
    return result;
  }
}

/**
 * The scaffold a GAME prompt will use, or null if this prompt is not a game.
 *
 * The question generator needs this before the build starts: the SPEC flow asks
 * its clarifying questions before a scaffold is resolved, so without it the
 * model asks which framework to use and routing then overrides the answer.
 *
 * @param {string} prompt
 * @param {object} [opts]
 * @returns {Promise<string|null>}
 */
export async function routeGameScaffold(prompt, opts = {}) {
  const { scaffoldId, source } = await routeScaffold(prompt, opts);
  if (source === 'fallback') return null; // don't assert a stack we didn't actually pick
  return catalogEntry(scaffoldId)?.kind === 'game' ? scaffoldId : null;
}

/** True for any playable-game scaffold. */
export function isGameScaffold(id) {
  return catalogEntry(id)?.kind === 'game';
}

export { SCAFFOLD_CATALOG };
