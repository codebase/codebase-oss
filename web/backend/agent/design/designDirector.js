/**
 * Design Director — picks a deliberate, industry-matched design direction for a
 * UI build and renders it into the system prompt, ahead of the frontend-design
 * taste-skill.
 *
 * The taste-skill (web/skills/frontend-design) says "pick a deliberate design
 * direction" but ships no data to pick from. This supplies that: given the
 * user's brief it matches an industry row and emits a concrete direction
 * (pattern + palette tokens + font pairing + anti-patterns). The taste-skill
 * then EXECUTES that direction without slop, and designPreflight enforces it.
 *
 * Data: web/skills/design-director/data/design-intel.json, harvested from
 * ui-ux-pro-max-skill (MIT, © Next Level Builder). See that skill's
 * ATTRIBUTION.md. The Python/BM25 engine is intentionally dropped — the build
 * pipeline already classifies intent, so a keyword score picks the row.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectTypeOf } from '../../services/scaffoldRegistry.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

let _intel = null;
function loadIntel() {
  if (_intel) return _intel;
  try {
    const p = resolve(__dirname, '..', '..', '..', 'skills', 'design-director', 'data', 'design-intel.json');
    _intel = JSON.parse(readFileSync(p, 'utf8'));
  } catch (err) {
    console.warn(`[design-director] intel load failed: ${err.message}`);
    _intel = { categories: [], palettes: [], fontPairings: [] };
  }
  return _intel;
}

const STOP = new Set([
  'build', 'make', 'create', 'a', 'an', 'the', 'my', 'me', 'for', 'with', 'and',
  'app', 'site', 'website', 'page', 'web', 'that', 'to', 'of', 'in', 'on', 'i',
  'want', 'need', 'please', 'using', 'use', 'it', 'is', 'like',
]);

// Non-UI scaffolds where a visual direction is meaningless.
const NON_UI_SCAFFOLD = /(api|backend|worker|cli|data|script)/i;

function tokens(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9+\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

/** Overlap score with a light prefix-match bonus, so "fintech" ~ "financial". */
function score(promptToks, hayToks, weight) {
  let s = 0;
  for (const p of promptToks) {
    for (const h of hayToks) {
      if (p === h) s += weight;
      else if (p.length >= 4 && h.length >= 4 && (p.startsWith(h.slice(0, 4)) || h.startsWith(p.slice(0, 4)))) s += weight * 0.4;
    }
  }
  return s;
}

/**
 * Pick a design direction for a UI build, or null when the brief isn't a
 * recognizable UI product (score below threshold) or targets a non-UI scaffold.
 */
export function pickDirection(prompt, { scaffoldId } = {}) {
  if (!prompt || (scaffoldId && NON_UI_SCAFFOLD.test(scaffoldId))) return null;
  const intel = loadIntel();
  if (!intel.categories.length) return null;

  const pt = tokens(prompt);
  if (!pt.length) return null;

  let best = null;
  let bestScore = 0;
  for (const c of intel.categories) {
    // Category name is the strongest signal; style/color/type moods add weight.
    const s =
      score(pt, tokens(c.category), 3) +
      score(pt, tokens(c.stylePriority), 1) +
      score(pt, tokens(c.colorMood), 0.5) +
      score(pt, tokens(c.typographyMood), 0.5);
    if (s > bestScore) { bestScore = s; best = c; }
  }
  // Confidence gate: only inject when we clearly recognize the product type,
  // otherwise leave the taste-skill to work unassisted (today's behavior).
  if (!best || bestScore < 3) return null;

  const palette = bestPalette(best, pt, intel.palettes);
  const font = bestFont(best, pt, intel.fontPairings);
  return { category: best, palette, font, confidence: bestScore, scaffoldId: scaffoldId || null };
}

function bestPalette(cat, pt, palettes) {
  const catToks = tokens(cat.category);
  let best = null;
  let bestScore = 0;
  for (const p of palettes) {
    const s = score(catToks, tokens(p.productType), 3) + score(pt, tokens(p.productType), 1);
    if (s > bestScore) { bestScore = s; best = p; }
  }
  return bestScore >= 3 ? best : null;
}

function bestFont(cat, pt, fonts) {
  const moodToks = [...tokens(cat.typographyMood), ...tokens(cat.stylePriority)];
  let best = null;
  let bestScore = 0;
  for (const f of fonts) {
    const s = score(moodToks, tokens(f.moodKeywords), 2) + score(pt, tokens(f.bestFor), 1);
    if (s > bestScore) { bestScore = s; best = f; }
  }
  return bestScore >= 2 ? best : null;
}

function tokenLine(tokensObj) {
  // Emit CSS-variable-ready pairs; the scaffolds use the shadcn token model.
  const t = tokensObj;
  return [
    `background ${t.background} / foreground ${t.foreground}`,
    `primary ${t.primary} (on ${t.primaryForeground})`,
    `accent ${t.accent} (on ${t.accentForeground})`,
    `card ${t.card} / muted ${t.muted} (fg ${t.mutedForeground})`,
    `border ${t.border} / ring ${t.ring} / destructive ${t.destructive}`,
  ].filter((s) => !/undefined|\/ $| $/.test(s)).join('; ');
}

/**
 * How to use a named font pairing in this scaffold. The preview has no
 * outbound font network, and only Next scaffolds have `next/font`.
 */
export function fontGuidance(font, scaffoldId) {
  const isNext = projectTypeOf(scaffoldId) === 'nextjs';
  const loader = isNext
    ? '`next/font/local` only if the font files already exist in the project'
    : 'a local `@font-face` only if the font files already exist in the project';
  return `- **Fonts:** ${font.heading} (headings) + ${font.body} (body) — "${font.name}". The preview has no outbound font network: load them with ${loader}; otherwise put each name first in a CSS \`font-family\` stack with a close system fallback. Never import Google Fonts or other remote font URLs.`;
}

/** Render the matched direction as a system-prompt section, or '' if none. */
export function renderDirectionSection(direction, { scaffoldId } = {}) {
  if (!direction) return '';
  const { category: c, palette, font } = direction;
  const lines = [
    `## Design direction (industry-matched)`,
    ``,
    `This brief reads as **${c.category}**. Use this as your deliberate starting direction and commit to it: one clear visual idea carried through type scale, spacing, color, and motion beats a mix of trends. Build real hierarchy (one dominant headline, clear primary action), keep interactive states visible (hover, focus, active, disabled), and avoid generic AI aesthetics such as purple-on-white gradients, emoji as icons, and centered-everything layouts.`,
    ``,
    `- **Pattern:** ${c.pattern}`,
    `- **Style:** ${c.stylePriority}`,
    `- **Color mood:** ${c.colorMood}`,
    `- **Typography mood:** ${c.typographyMood}`,
    `- **Signature effects:** ${c.keyEffects}`,
  ];
  if (palette) {
    lines.push(`- **Palette (seed the CSS token variables):** ${tokenLine(palette.tokens)}`);
    if (palette.notes) lines.push(`  - _${palette.notes}_`);
  }
  if (font) {
    lines.push(fontGuidance(font, scaffoldId ?? direction.scaffoldId));
  }
  if (c.antiPatterns) {
    lines.push(`- **Avoid for this category (anti-patterns):** ${c.antiPatterns}.`);
  }
  return lines.join('\n');
}

/** Objective anti-patterns for the matched direction, for the review subagent. */
export function directionAntiPatterns(direction) {
  return direction?.category?.antiPatterns || '';
}
