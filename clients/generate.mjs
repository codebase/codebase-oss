#!/usr/bin/env node
/**
 * Generate API clients from the live OpenAPI spec.
 *
 *   node clients/generate.mjs            # all: spec + typescript + swift + kotlin
 *   node clients/generate.mjs typescript # one target
 *
 * Pipeline (code-api-109):
 *   1. Export openapi.json from web/backend/lib/openapi.js (the exact spec
 *      that GET /api-docs/json serves — no drift).
 *   2. TypeScript: @hey-api/openapi-ts → clients/typescript (fetch-based,
 *      tree-shakeable, no runtime deps).
 *   3. Swift:  openapi-generator swift5  → clients/swift  (URLSession).
 *   4. Kotlin: openapi-generator kotlin  → clients/kotlin (okhttp4).
 *
 * Generated output is reproducible from the spec and intentionally NOT
 * committed (see .gitignore) — regenerate after API changes and publish
 * from CI. Swift/Kotlin require a JRE (openapi-generator is a Java tool).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SPEC = path.join(__dirname, 'openapi.json');

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });

const targets = {
  spec() {
    run('node', [path.join(ROOT, 'web', 'backend', 'scripts', 'export-openapi.mjs'), SPEC]);
  },
  typescript() {
    const out = path.join(__dirname, 'typescript');
    rmSync(out, { recursive: true, force: true });
    run('npx', ['-y', '@hey-api/openapi-ts', '-i', SPEC, '-o', out]);
    console.log(`TypeScript client → ${out}`);
  },
  swift() {
    const out = path.join(__dirname, 'swift');
    rmSync(out, { recursive: true, force: true });
    run('npx', [
      '-y', '@openapitools/openapi-generator-cli', 'generate',
      '-i', SPEC, '-g', 'swift5', '-o', out,
      '--additional-properties', 'projectName=CodebaseAPI,library=urlsession',
      '--skip-validate-spec',
    ]);
    console.log(`Swift client → ${out}`);
  },
  kotlin() {
    const out = path.join(__dirname, 'kotlin');
    rmSync(out, { recursive: true, force: true });
    run('npx', [
      '-y', '@openapitools/openapi-generator-cli', 'generate',
      '-i', SPEC, '-g', 'kotlin', '-o', out,
      '--additional-properties', 'packageName=design.codebase.api,library=jvm-okhttp4',
      '--skip-validate-spec',
    ]);
    console.log(`Kotlin client → ${out}`);
  },
};

const requested = process.argv[2] ? [process.argv[2]] : ['spec', 'typescript', 'swift', 'kotlin'];
for (const name of requested) {
  const fn = targets[name];
  if (!fn) {
    console.error(`unknown target "${name}" — valid: ${Object.keys(targets).join(', ')}`);
    process.exit(1);
  }
  if (name !== 'spec' && !existsSync(SPEC)) targets.spec();
  console.log(`\n── ${name} ──`);
  fn();
}
