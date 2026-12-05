import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODEL_USAGE_PATH } from '@/lib/modelUsage';

const WEB_DIR = path.resolve(__dirname, '..', '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_DIR, relativePath), 'utf8');
}

// Everything a visitor can read: the source minus block, JSX, and line comments.
function visibleSource(source: string): string {
  return source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

// The server page fetches; the client component renders. Copy lives in both.
const page = read('app/models/page.tsx') + read('app/models/ModelsPageClient.tsx');
const visible = visibleSource(page);
const registry = read('backend/providers/registry.js');
const modelsRoute = read('backend/routes/v1/models.js');

describe('/models page', () => {
  it('reads the public usage endpoint the backend registers, uncached, at request time', () => {
    expect(MODEL_USAGE_PATH).toBe('/api/v1/models/usage');
    expect(modelsRoute).toContain("router.get('/api/v1/models/usage', async (_req, res)");
    expect(modelsRoute).toContain("res.setHeader('Cache-Control', 'public, max-age=300')");
    expect(page).toContain('await fetchModelUsage()');
    expect(read('lib/modelUsage.ts')).toContain("{ cache: 'no-store' }");
    expect(page).toContain('export default async function ModelsPage');
    expect(read('app/models/page.tsx')).toContain('<ModelsPageClient payload={payload} />');
    expect(read('app/models/ModelsPageClient.tsx').startsWith("'use client';")).toBe(true);
  });

  it('renders model names and numbers from data, never from copy', () => {
    // The only model named in the source is the default, read from the payload.
    expect(visible).not.toMatch(/\b(Claude|Anthropic|OpenAI|GPT|Gemini|Kimi|DeepSeek|MiniMax|GLM|Qwen|MiMo)\b/);
    expect(visible).toContain('{auto.name}');
    // No hand-typed credit figures: the pricing page's old "about 140 credits".
    expect(visible).not.toMatch(/\b140\b|about 7 builds|\b\d+ credits\b/);
    expect(visible).toMatch(/costCell|CostText/);
    expect(page).toContain("import { costCell, orderedRows, relativeLabel, retailLabel, x402Builds } from './_lib/modelRows'");
  });

  it('shows the columns and the basis for each number', () => {
    for (const heading of ['Model', 'Good for', 'Relative cost', 'Credits per typical build']) {
      expect(visible).toContain(`<Table.Th>${heading}</Table.Th>`);
    }
    const rows = read('app/models/_lib/modelRows.ts');
    expect(rows).toContain('measured from ${n(m.builds)}');
    expect(rows).toContain("'estimated, no builds yet'");
    expect(rows).toContain('`median ${n(m.median)}`');
    expect(rows).toContain('`${n(m.p25)}–${n(m.p75)} credits`');
  });

  it('states the retail promise and the footnote on variance', () => {
    expect(visible).toMatch(/1 credit = \$0\.001 of retail usage, and you keep the source/);
    expect(visible).toMatch(/First builds vary with the prompt/);
    expect(visible).toMatch(/Reasoning models spend credits on thinking/);
    expect(visible).toMatch(/middle half of builds \(25th to 75th percentile\)/);
  });

  it('computes the x402 sentence and the default recommendation from the payload', () => {
    expect(visible).toContain('The default is {auto.name}');
    expect(visible).toContain('x402Builds(payload)');
    expect(visible).toMatch(/roughly \{pay\.builds\.toLocaleString\('en-US'\)\} \{auto\.name\} builds/);
    // The x402 facts come from the gate's config, not the page.
    expect(modelsRoute).toContain('x402Facts(x402Config())');
    expect(read('backend/middleware/x402Gate.js')).toContain("price: String(env.X402_PRICE_USD ?? '').trim() || '$1.00'");
    expect(read('backend/middleware/x402Gate.js')).toContain('creditsPerPayment: Number.isFinite(credits) && credits > 0 ? credits : 200');
  });

  it('only ever lists curated, non-hidden registry models', () => {
    // The endpoint lists getAllModels() without includeHidden, which skips
    // hidden providers and per-model hidden flags.
    expect(modelsRoute).toContain('getAllModels({ includeUnavailable: true })');
    expect(modelsRoute).not.toContain('includeHidden');
    expect(registry).toMatch(/if \(provider\.hidden && !includeHidden\) continue;/);
    expect(registry).toMatch(/if \(model\.hidden && !includeHidden\) continue;/);
    // The providers that must stay off the page are hidden in the registry.
    for (const provider of ['anthropic', 'openai', 'google', 'fireworks', 'cerebras', 'groq', 'zhipu']) {
      expect(registry, provider).toMatch(new RegExp(`\\n  ${provider}: \\{\\n    name: '[^']+',\\n    hidden: true`));
    }
  });

  it('degrades to an honest empty state and keeps the phone layout inside the viewport', () => {
    expect(visible).toMatch(/Live build costs are not available right now/);
    expect(visible).toContain('<Box visibleFrom="sm"><ModelTable rows={rows} /></Box>');
    expect(visible).toContain('<Box hiddenFrom="sm"><ModelCards rows={rows} /></Box>');
    expect(visible).toContain('<Table.ScrollContainer minWidth={640}>');
  });
});
