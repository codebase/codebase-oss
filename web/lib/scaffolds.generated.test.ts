/**
 * lib/scaffolds.generated.json is written from the scaffold manifests by
 * scripts/generate-scaffold-catalog.mjs and committed, so the web app can
 * import it statically. A manifest change without a regeneration would let
 * the UI describe scaffolds that no longer match what the backend builds.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import catalog from './scaffolds.generated.json';
import { OUTPUT_PATH, buildScaffoldCatalog, renderScaffoldCatalog } from '../scripts/generate-scaffold-catalog.mjs';

describe('scaffolds.generated.json', () => {
  it('is fresh: regenerating it from the manifests changes nothing', async () => {
    const rendered = renderScaffoldCatalog(await buildScaffoldCatalog());
    expect(fs.readFileSync(OUTPUT_PATH, 'utf8')).toBe(rendered);
  });

  it('lists every family with the fields the UI reads', () => {
    expect(catalog.length).toBeGreaterThan(10);
    for (const entry of catalog) {
      expect(entry.id).toMatch(/^scaffold-[a-z0-9-]+$/);
      expect(entry.label).not.toBe('');
      expect(['app', 'game', 'base']).toContain(entry.family);
      expect(['static', 'built-frontend', 'nextjs']).toContain(entry.projectType);
    }
    expect(catalog.filter((e) => e.family === 'base').map((e) => e.pinOnly)).toEqual([true]);
    expect(catalog.filter((e) => e.family === 'app').length).toBeGreaterThanOrEqual(4);
  });
});
