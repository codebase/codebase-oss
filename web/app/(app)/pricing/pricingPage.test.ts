import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_DIR = path.resolve(__dirname, '..', '..', '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_DIR, relativePath), 'utf8');
}

function visibleSource(source: string): string {
  return source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

const server = read('app/(app)/pricing/page.tsx');
const client = read('app/(app)/pricing/PricingPageClient.tsx');
const visible = visibleSource(client);

describe('/pricing build-cost claims', () => {
  it('fetches the measured Auto cost on the server at request time and hands it to the client', () => {
    expect(server).toContain('export default async function PricingPage');
    expect(server).toContain('autoBuildStats(await fetchModelUsage())');
    expect(server).toContain('<PricingPageClient autoBuild={autoBuild} />');
    expect(read('lib/modelUsage.ts')).toContain("{ cache: 'no-store' }");
    expect(client).toMatch(/^'use client';/);
    expect(client).toContain('export function PricingPageClient({ autoBuild }: { autoBuild: AutoBuildStats | null })');
  });

  it('never types a credits-per-build figure or a build count into the copy', () => {
    expect(visible).not.toMatch(/\b140\b/);
    expect(visible).not.toMatch(/about \d+ builds/);
    expect(visible).not.toContain('CREDITS_PER_AUTO_BUILD');
    expect(visible).toContain('${MEASURED_FALLBACK}');
    // Every build count divides by the measured median.
    for (const call of visible.matchAll(/approxBuilds\(([^)]*)\)/g)) {
      expect(call[1], call[0]).toMatch(/, autoBuild\.median$/);
    }
    expect(visible).toMatch(/t\('tooltips\.builds', \{ credits: autoBuild\.median \}\)/);
    expect(visible).toMatch(/t\('teams\.tooltips\.builds', \{ credits: autoBuild\.median \}\)/);
  });

  it('rewrites seeded legacy bullets and FAQ sentences through the measured helpers', () => {
    expect(visible).toContain('withMeasuredBuildCounts(');
    expect(visible).toContain('applyMeasuredAutoClaims(');
    expect(visible).toContain('autoBuild={autoBuild}');
  });

  it('links the models page wherever a number is unavailable', () => {
    expect(visible).toMatch(/: MEASURED_FALLBACK\}/);
    expect((visible.match(/<Anchor component=\{Link\} href=\{MODELS_LINK\.href\}/g) ?? []).length).toBe(2);
    expect(visible).toContain('<Anchor component={Link} href={item.link.href} size="sm">{item.link.label}</Anchor>');
    expect(read('app/(app)/pricing/_lib/measuredAuto.ts')).toContain("MODELS_LINK = { href: '/models'");
  });
});
