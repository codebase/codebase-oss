#!/usr/bin/env node
/**
 * Export the OpenAPI 3.1 spec to a file for client generation.
 *
 *   node scripts/export-openapi.mjs [outPath]   (default: ../../clients/openapi.json)
 *
 * Imports the same getSpec() that serves GET /api-docs/json, so the exported
 * spec is exactly what the live API documents — no drift between the docs
 * page and the generated clients.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSpec } from '../lib/openapi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.resolve(
  process.argv[2] || path.join(__dirname, '..', '..', '..', 'clients', 'openapi.json'),
);

const spec = getSpec();
mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(spec, null, 2));
console.log(
  `Exported OpenAPI ${spec.openapi} — ${Object.keys(spec.paths || {}).length} paths, ` +
  `${Object.keys(spec.components?.schemas || {}).length} schemas → ${outPath}`,
);
