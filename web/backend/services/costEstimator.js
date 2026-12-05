/**
 * Cost Estimator (Q-10) — pre-build token + credit estimate.
 *
 * Analyzes a user prompt + project context against the model's pricing
 * table and returns a low/high range (not a point estimate) so the UI
 * can set honest expectations. Pure module — no Convex, no network,
 * no side effects. The caller supplies pricing so the route wrapper can
 * do the Convex read once and reuse it across repeated estimates.
 *
 * Reference: .settings/features/feature-cost-estimator.md
 */

// Average characters per token for English prose — close enough for
// a pre-build estimate. tiktoken-style precision is not worth the
// dependency weight here.
const CHARS_PER_TOKEN = 4;
const USD_PER_CREDIT = 0.001; // 1 credit = $0.001 of API cost
const CREDITS_PER_USD = 1_000;
const AVG_SECONDS_PER_TURN_LOW = 8;
const AVG_SECONDS_PER_TURN_HIGH = 12;
const RANGE_LOW = 0.7;
const RANGE_HIGH = 1.3;

// Keywords that usually signal a feature area getting added / changed.
const SCOPE_KEYWORDS = [
  'page', 'form', 'auth', 'login', 'signup', 'database', 'db',
  'api', 'endpoint', 'dashboard', 'chart', 'graph', 'table',
  'nav', 'header', 'footer', 'modal', 'route', 'component',
  'schema', 'migration', 'upload', 'download', 'export',
];

// Markers that multiply the estimate — a build asking for "full-stack
// with authentication" is meaningfully larger than one asking for a
// single component, even at the same prompt length.
const COMPLEXITY_MARKERS = [
  { pattern: /full[-\s]?stack/i,         multiplier: 1.8 },
  { pattern: /multi[-\s]?page/i,         multiplier: 1.5 },
  { pattern: /with\s+authentication/i,   multiplier: 1.4 },
  { pattern: /real[-\s]?time/i,          multiplier: 1.4 },
  { pattern: /\bCRUD\b/i,                multiplier: 1.3 },
  { pattern: /dashboard/i,               multiplier: 1.3 },
  { pattern: /e-?commerce/i,             multiplier: 1.5 },
];

/**
 * @typedef {'simple' | 'medium' | 'complex' | 'large'} Complexity
 *
 * @typedef {object} ComplexityTier
 * @property {Complexity} complexity
 * @property {number} baseTurns
 * @property {number} outputTokensPerTurn
 */

const TIERS = {
  simple:  { complexity: 'simple',  baseTurns: 4,  outputTokensPerTurn: 800  },
  medium:  { complexity: 'medium',  baseTurns: 12, outputTokensPerTurn: 1200 },
  complex: { complexity: 'complex', baseTurns: 28, outputTokensPerTurn: 1500 },
  large:   { complexity: 'large',   baseTurns: 42, outputTokensPerTurn: 1800 },
};

/**
 * Classify a prompt by rough scope. Keyword count + length + complexity
 * markers decide the bucket. No ML — deterministic over the prompt text.
 */
export function analyzeComplexity(prompt) {
  if (!prompt || typeof prompt !== 'string') return 'medium';
  const text = prompt.trim();
  const words = text.split(/\s+/).filter(Boolean);
  const charLen = text.length;

  let score = 0;

  // Length signal
  if (charLen < 80) score += 0;
  else if (charLen < 240) score += 1;
  else if (charLen < 600) score += 2;
  else score += 3;

  // Keyword density — each scope word contributes, capped at 6. Matches
  // the root plus an optional plural/suffix so "charts" and "endpoints"
  // still count toward the scope signal.
  const lower = text.toLowerCase();
  let keywordHits = 0;
  for (const kw of SCOPE_KEYWORDS) {
    const re = new RegExp(`\\b${kw}[a-z]{0,4}\\b`, 'i');
    if (re.test(lower)) keywordHits += 1;
  }
  score += Math.min(keywordHits, 6);

  // Each complexity marker also pushes the scope tier up a notch so
  // "full-stack" prompts are never classified as simple.
  for (const m of COMPLEXITY_MARKERS) {
    if (m.pattern.test(text)) score += 1;
  }

  // Explicit fix/bug markers pull DOWN — "fix bug" is simple even when long.
  if (/\b(fix|change|tweak|rename|typo)\b/i.test(text) && words.length < 10) {
    score = Math.max(0, score - 2);
  }

  if (score <= 0) return 'simple';
  if (score <= 3) return 'medium';
  if (score <= 6) return 'complex';
  return 'large';
}

function complexityMultiplier(prompt) {
  let mult = 1;
  for (const m of COMPLEXITY_MARKERS) {
    if (m.pattern.test(prompt)) mult *= m.multiplier;
  }
  // Cap so pathological prompts don't blow the estimate up.
  return Math.min(mult, 3);
}

function tokensFromText(text) {
  if (!text) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function estimateInputTokens({ prompt, conversationHistory = [], attachedSkills = [], systemPromptTokens = 3_000, projectFileCount = 0 }) {
  let total = systemPromptTokens + tokensFromText(prompt);

  for (const msg of conversationHistory) {
    total += tokensFromText(typeof msg === 'string' ? msg : msg?.content ?? '');
  }
  for (const skill of attachedSkills) {
    if (typeof skill === 'number') total += skill;
    else if (typeof skill?.tokenCost === 'number') total += skill.tokenCost;
  }
  // Project file baseline — each existing file adds a small context amount.
  total += Math.min(projectFileCount, 200) * 120;

  return total;
}

/**
 * Main entry.
 *
 * @param {object} args
 * @param {string} args.prompt              User's prompt text.
 * @param {string} args.model               Model id (e.g. "claude-sonnet-4-20250514").
 * @param {{ inputCostPerMtok: number, outputCostPerMtok: number }} args.pricing
 *                                          Pricing row for the selected model.
 * @param {Array<string | { content?: string }>} [args.conversationHistory]
 * @param {Array<number | { tokenCost: number }>} [args.attachedSkills]
 * @param {number} [args.projectFileCount]
 * @param {number} [args.systemPromptTokens]
 * @param {number} [args.calibrationFactor] Multiplier from historical accuracy (1.0 default).
 *
 * @returns {{
 *   estimatedTurns: { low: number, mid: number, high: number },
 *   estimatedTokens: { input: number, output: number },
 *   estimatedCost: { low: number, mid: number, high: number },
 *   estimatedCredits: { low: number, mid: number, high: number },
 *   estimatedTime: { low: number, high: number },
 *   model: string,
 *   complexity: Complexity,
 *   confidence: 'low' | 'medium' | 'high',
 * }}
 */
export function estimateBuildCost({
  prompt,
  model,
  pricing,
  conversationHistory = [],
  attachedSkills = [],
  projectFileCount = 0,
  systemPromptTokens = 3_000,
  calibrationFactor = 1,
}) {
  if (!pricing || typeof pricing.inputCostPerMtok !== 'number' || typeof pricing.outputCostPerMtok !== 'number') {
    throw new Error('estimateBuildCost: pricing.inputCostPerMtok and outputCostPerMtok are required');
  }

  const complexity = analyzeComplexity(prompt);
  const tier = TIERS[complexity];
  const mult = complexityMultiplier(prompt);

  const turnsMid = Math.max(1, Math.round(tier.baseTurns * mult * calibrationFactor));
  const inputTokens = estimateInputTokens({
    prompt, conversationHistory, attachedSkills, systemPromptTokens, projectFileCount,
  });

  // Input tokens apply EACH turn (conversation history grows), so the
  // total input billing is inputTokens × turns. Output tokens accumulate
  // once per turn at the per-turn rate.
  const totalInputTokens = inputTokens * turnsMid;
  const totalOutputTokens = tier.outputTokensPerTurn * turnsMid;

  const inputCostMid = (totalInputTokens * pricing.inputCostPerMtok) / 1_000_000;
  const outputCostMid = (totalOutputTokens * pricing.outputCostPerMtok) / 1_000_000;
  const totalCostMid = inputCostMid + outputCostMid;

  // Round to 4dp so inexpensive builds do not collapse to 0 — $0.0015
  // is a meaningful estimate even though $0.00 is not.
  const round4 = (n) => Math.round(n * 10000) / 10000;

  return {
    estimatedTurns: {
      low: Math.max(1, Math.floor(turnsMid * RANGE_LOW)),
      mid: turnsMid,
      high: Math.ceil(turnsMid * RANGE_HIGH),
    },
    estimatedTokens: { input: totalInputTokens, output: totalOutputTokens },
    estimatedCost: {
      low: round4(totalCostMid * RANGE_LOW),
      mid: round4(totalCostMid),
      high: round4(totalCostMid * RANGE_HIGH),
    },
    estimatedCredits: {
      low: Math.floor(totalCostMid * RANGE_LOW * CREDITS_PER_USD),
      mid: Math.round(totalCostMid * CREDITS_PER_USD),
      high: Math.ceil(totalCostMid * RANGE_HIGH * CREDITS_PER_USD),
    },
    estimatedTime: {
      low: Math.floor(turnsMid * AVG_SECONDS_PER_TURN_LOW * RANGE_LOW),
      high: Math.ceil(turnsMid * AVG_SECONDS_PER_TURN_HIGH * RANGE_HIGH),
    },
    model,
    complexity,
    confidence: calibrationFactor === 1 ? 'low' : 'medium',
  };
}

export const __internals = {
  TIERS, SCOPE_KEYWORDS, COMPLEXITY_MARKERS,
  CHARS_PER_TOKEN, USD_PER_CREDIT, CREDITS_PER_USD,
  tokensFromText, complexityMultiplier, estimateInputTokens,
};
