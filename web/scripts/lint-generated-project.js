#!/usr/bin/env node
// @ts-check
/**
 * Lint a generated project against the `codebase/recommended` preset.
 *
 * Usage:
 *   node web/scripts/lint-generated-project.js <project-dir>
 *   node web/scripts/lint-generated-project.js --json <project-dir>
 *   node web/scripts/lint-generated-project.js --ci <project-dir>
 *
 * Flags:
 *   --json             Emit JSON formatter output (stdout)
 *   --ci               CI mode: warnings fail the gate, JSON output,
 *                      plugin version printed to stderr for reproducibility
 *   --max-warnings N   Fail if warning count exceeds N (default: unlimited
 *                      in interactive mode, 0 in --ci mode)
 *
 * Exit codes:
 *   0  no errors (and warnings within the allowed budget)
 *   1  errors found, or warnings exceeded --max-warnings
 *   2  bad invocation
 *
 * The script wires the local plugin's `recommended` preset onto a
 * fresh ESLint instance scoped at the target directory. It does NOT
 * inherit the host's eslint.config.mjs so the gate is deterministic
 * across local + CI runs.
 */
import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import localPlugin from '../eslint-rules/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function usage(code = 2) {
  process.stderr.write(
    'Usage: node web/scripts/lint-generated-project.js [--json] <project-dir>\n',
  );
  process.exit(code);
}

const args = process.argv.slice(2);
let asJson = false;
let ciMode = false;
let maxWarnings = Infinity;
const positional = [];
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--json') asJson = true;
  else if (arg === '--ci') ciMode = true;
  else if (arg === '--max-warnings') {
    const next = args[i + 1];
    const n = Number(next);
    if (!Number.isFinite(n) || n < 0) usage();
    maxWarnings = n;
    i += 1;
  } else if (arg === '-h' || arg === '--help') usage(0);
  else positional.push(arg);
}
if (positional.length !== 1) usage();
if (ciMode) {
  asJson = true;
  if (maxWarnings === Infinity) maxWarnings = 0;
}

const projectDir = path.resolve(positional[0]);
if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) {
  process.stderr.write(`Not a directory: ${projectDir}\n`);
  process.exit(2);
}

const baseConfig = [
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { local: localPlugin },
    rules: localPlugin.configs.recommended.rules,
  },
];

const eslint = new ESLint({
  cwd: projectDir,
  overrideConfigFile: true,
  overrideConfig: baseConfig,
  errorOnUnmatchedPattern: false,
});

const results = await eslint.lintFiles([
  '**/*.js', '**/*.jsx', '**/*.ts', '**/*.tsx',
]);

const formatter = await eslint.loadFormatter(asJson ? 'json' : 'stylish');
const out = await formatter.format(results);
process.stdout.write(out);
if (out && !out.endsWith('\n')) process.stdout.write('\n');

const errorCount = results.reduce((n, r) => n + r.errorCount, 0);
const warningCount = results.reduce((n, r) => n + r.warningCount, 0);

if (ciMode) {
  process.stderr.write(
    `[lint-generated-project] plugin=${localPlugin.meta.name}@${localPlugin.meta.version} errors=${errorCount} warnings=${warningCount} maxWarnings=${maxWarnings}\n`,
  );
}

if (errorCount > 0) process.exit(1);
if (warningCount > maxWarnings) {
  process.stderr.write(
    `[lint-generated-project] ${warningCount} warning(s) exceed budget of ${maxWarnings}\n`,
  );
  process.exit(1);
}
process.exit(0);
