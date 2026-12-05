/**
 * Regenerate design-intel.json from the vendored CSVs.
 *
 * Source data: ui-ux-pro-max-skill (MIT, © Next Level Builder) — see
 * ATTRIBUTION.md. We vendor only the three tables the director uses
 * (industry reasoning, palettes, font pairings) and normalise them to a
 * compact JSON the backend loads at runtime. No Python, no BM25 — the
 * backend already classifies build intent, so a keyword match picks the row.
 *
 * Run:  node web/skills/design-director/build-intel.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = join(here, 'data');

/** Minimal RFC-4180 CSV parser: handles quoted fields, embedded commas/newlines, "" escapes. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\r') { /* skip */ }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0].trim()));
}

function toObjects(csvText) {
  const rows = parseCsv(csvText);
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = (r[i] ?? '').trim(); });
    return o;
  });
}

const reasoning = toObjects(readFileSync(join(dataDir, 'ui-reasoning.csv'), 'utf8'));
const colors = toObjects(readFileSync(join(dataDir, 'colors.csv'), 'utf8'));
const typography = toObjects(readFileSync(join(dataDir, 'typography.csv'), 'utf8'));

const categories = reasoning
  .filter((r) => r.UI_Category)
  .map((r) => ({
    category: r.UI_Category,
    pattern: r.Recommended_Pattern,
    stylePriority: r.Style_Priority,
    colorMood: r.Color_Mood,
    typographyMood: r.Typography_Mood,
    keyEffects: r.Key_Effects,
    decisionRules: r.Decision_Rules,
    antiPatterns: r.Anti_Patterns,
    severity: r.Severity || 'MEDIUM',
  }));

const palettes = colors
  .filter((r) => r['Product Type'])
  .map((r) => ({
    productType: r['Product Type'],
    tokens: {
      primary: r.Primary,
      primaryForeground: r['On Primary'],
      secondary: r.Secondary,
      secondaryForeground: r['On Secondary'],
      accent: r.Accent,
      accentForeground: r['On Accent'],
      background: r.Background,
      foreground: r.Foreground,
      card: r.Card,
      cardForeground: r['Card Foreground'],
      muted: r.Muted,
      mutedForeground: r['Muted Foreground'],
      border: r.Border,
      destructive: r.Destructive,
      ring: r.Ring,
    },
    notes: r.Notes,
  }));

const fontPairings = typography
  .filter((r) => r['Font Pairing Name'])
  .map((r) => ({
    name: r['Font Pairing Name'],
    category: r.Category,
    heading: r['Heading Font'],
    body: r['Body Font'],
    moodKeywords: r['Mood/Style Keywords'],
    bestFor: r['Best For'],
    cssImport: r['CSS Import'],
    tailwindConfig: r['Tailwind Config'],
  }));

const out = {
  _source: 'ui-ux-pro-max-skill (MIT, © Next Level Builder) — regenerate with build-intel.mjs',
  categories,
  palettes,
  fontPairings,
};

writeFileSync(join(here, 'data', 'design-intel.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`design-intel.json: ${categories.length} categories, ${palettes.length} palettes, ${fontPairings.length} font pairings`);
