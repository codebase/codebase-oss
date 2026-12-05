#!/usr/bin/env node
/**
 * generate-scaffold-catalog — write web/lib/scaffolds.generated.json from the
 * scaffold manifests, so the web app's scaffold lists (the frameworks page,
 * starting-point pickers) describe exactly the scaffolds that exist.
 *
 * Usage:
 *   node web/scripts/generate-scaffold-catalog.mjs          # write the file
 *   node web/scripts/generate-scaffold-catalog.mjs --check  # exit 1 when stale
 *
 * The file is committed; lib/scaffolds.generated.test.ts fails when a manifest
 * changed without regenerating it. Zero dependencies beyond the manifest
 * loader so it runs with no install.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listAllScaffolds } from '../backend/agent/scaffoldManifest.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUTPUT_PATH = path.join(WEB, 'lib', 'scaffolds.generated.json');

/**
 * One entry per buildable scaffold id, pin-only ones included, in the
 * router's catalog order with pin-only entries last.
 */
export async function buildScaffoldCatalog() {
  const entries = [];
  for (const { scaffoldId, manifest } of await listAllScaffolds()) {
    if (!manifest) throw new Error(`${scaffoldId}: manifest missing or unreadable`);
    const { routing = {} } = manifest;
    entries.push({
      id: scaffoldId,
      label: routing.label ?? scaffoldId,
      family: routing.family,
      kind: routing.kind,
      tier: routing.tier,
      pinOnly: Boolean(routing.pinOnly),
      order: routing.pinOnly ? null : routing.order,
      use: routing.use ?? '',
      avoid: routing.avoid ?? '',
      framework: manifest.framework,
      projectType: manifest.projectType,
      version: manifest.version,
    });
  }
  entries.sort((a, b) => {
    if (a.pinOnly !== b.pinOnly) return a.pinOnly ? 1 : -1;
    if (a.order !== b.order) return (a.order ?? 0) - (b.order ?? 0);
    return a.id.localeCompare(b.id);
  });
  return entries;
}

export function renderScaffoldCatalog(entries) {
  return `${JSON.stringify(entries, null, 2)}\n`;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const rendered = renderScaffoldCatalog(await buildScaffoldCatalog());
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(OUTPUT_PATH) ? fs.readFileSync(OUTPUT_PATH, 'utf8') : '';
    if (current !== rendered) {
      console.error(`${path.relative(WEB, OUTPUT_PATH)} is stale; run node scripts/generate-scaffold-catalog.mjs`);
      process.exit(1);
    }
    console.log(`${path.relative(WEB, OUTPUT_PATH)} is fresh`);
  } else {
    fs.writeFileSync(OUTPUT_PATH, rendered);
    console.log(`wrote ${path.relative(WEB, OUTPUT_PATH)}`);
  }
}
