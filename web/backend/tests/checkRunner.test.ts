/**
 * The shared codebase:check runner (web/scaffolding/_kit/check) keeps the
 * output contract the build engine reads: the `CODEBASE_CHECK_RESULT=` marker
 * line, `ok`/`counts.errors`, `--json`, exit 1 iff errors. Rules are modules
 * the manifest lists under check.rules with per-scaffold options.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error JS module imported into TS test
import { hasSuccessfulScaffoldCheck } from '../agent/governor.js';
// @ts-expect-error JS module imported into TS test
import { KIT_ROOT, kitFilesOf, stageScaffold } from '../agent/scaffoldManifest.js';
// @ts-expect-error JS module imported into TS test
import { allScaffolds } from '../services/scaffoldRegistry.js';

const KIT_CHECK = path.join(KIT_ROOT, 'check');

/** The stub every scaffold ships: all logic lives in the copied runner. */
const STUB = [
  '#!/usr/bin/env node',
  "import { run } from './check/runner.mjs';",
  "const { exitCode } = await run({ root: new URL('..', import.meta.url), argv: process.argv.slice(2) });",
  'if (exitCode) process.exit(exitCode);',
  '',
].join('\n');

type Rule = { id: string; options?: Record<string, unknown> };

let root: string;

async function write(rel: string, content: string) {
  const abs = path.join(root, rel);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, content);
}

async function fixture(rules: Rule[], manifestExtra: Record<string, unknown> = {}) {
  await write('.codebase/scaffold-manifest.json', JSON.stringify({
    scaffoldId: 'scaffold-fixture',
    entryFiles: ['index.html', 'src/main.js'],
    check: { rules },
    ...manifestExtra,
  }));
  await write('.codebase/codebase-check.mjs', STUB);
  await fsp.cp(KIT_CHECK, path.join(root, '.codebase', 'check'), { recursive: true });
  await write('package.json', JSON.stringify({ name: 'fixture', scripts: { 'codebase:check': 'node .codebase/codebase-check.mjs' } }));
  await write('index.html', '<!doctype html><script type="module" src="./src/main.js"></script>');
  await write('src/main.js', '// @ts-check\nexport const x = 1;\n');
}

function check(args: string[] = [], env: Record<string, string> = {}) {
  return spawnSync('node', ['.codebase/codebase-check.mjs', ...args], {
    cwd: root,
    encoding: 'utf-8',
    env: { ...process.env, CODEBASE_CHECK_STRICT: '', ...env },
    timeout: 30_000,
  });
}

/** What the governor sees: one shell call running the check and its output. */
function governorAccepts(output: string) {
  const call = { id: 'c1', function: { name: 'shell', arguments: JSON.stringify({ command: 'npm run codebase:check' }) } };
  return hasSuccessfulScaffoldCheck([call], [{ tool_call_id: 'c1', output }]);
}

beforeEach(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'check-runner-'));
});
afterEach(async () => {
  await fsp.rm(root, { recursive: true, force: true });
});

describe('check runner contract', () => {
  it('prints the summary, one line per finding and the marker last; exit 0 when clean', async () => {
    await fixture([{ id: 'typed-js', options: { severity: 'warning' } }, { id: 'index-references', options: { entry: 'src/main.js' } }]);
    await write('src/untyped.js', 'export const y = 2;\n');
    const result = check();
    expect(result.status).toBe(0);
    const lines = result.stdout.trimEnd().split('\n');
    expect(lines[0]).toBe('[codebase:check] scaffold-fixture: 0 error(s), 1 warning(s), 0 hint(s)');
    expect(lines[1]).toBe('WARN missing-ts-check src/untyped.js: New .js modules should start with // @ts-check for JSDoc type safety.');
    expect(lines.at(-1)).toMatch(/^CODEBASE_CHECK_RESULT=\{.*\}$/);
    const receipt = JSON.parse(lines.at(-1)!.slice('CODEBASE_CHECK_RESULT='.length));
    expect(receipt).toMatchObject({ tool: 'codebase:check', scaffoldId: 'scaffold-fixture', ok: true, strict: false, counts: { errors: 0, warnings: 1, hints: 0 } });
    expect(receipt.warnings[0]).toEqual({ code: 'missing-ts-check', message: expect.any(String), file: 'src/untyped.js' });
    expect(governorAccepts(result.stdout)).toBe(true);
  });

  it('exits 1 with ok:false when a rule reports an error, and the governor rejects it', async () => {
    await fixture([{ id: 'typed-js' }]);
    await write('src/untyped.js', 'export const y = 2;\n');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('ERROR missing-ts-check src/untyped.js: Every src/*.js module must start with // @ts-check.');
    const receipt = JSON.parse(result.stdout.trimEnd().split('\n').at(-1)!.slice('CODEBASE_CHECK_RESULT='.length));
    expect(receipt.ok).toBe(false);
    expect(receipt.counts.errors).toBe(1);
    expect(governorAccepts(result.stdout)).toBe(false);
  });

  it('--json prints only the pretty result', async () => {
    await fixture([{ id: 'index-references', options: { entry: 'src/main.js' } }]);
    const result = check(['--json']);
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('CODEBASE_CHECK_RESULT');
    const parsed = JSON.parse(result.stdout);
    expect(parsed).toMatchObject({ ok: true, errors: [], warnings: [], hints: [] });
    expect(result.stdout).toBe(`${JSON.stringify(parsed, null, 2)}\n`);
  });

  it('manifest-integrity always runs: a missing entry file fails the check with no rules listed', async () => {
    await fixture([]);
    await fsp.rm(path.join(root, 'src', 'main.js'));
    const result = check(['--json']);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).errors).toEqual([
      { code: 'missing-entry-file', message: 'Required scaffold file is missing: src/main.js', file: 'src/main.js' },
    ]);
  });

  it('an unknown rule id or a crashing rule is a reported error, not a crash without a marker', async () => {
    await fixture([{ id: 'no-such-rule' }, { id: 'boom' }, { id: 'Bad Id' }]);
    await write('.codebase/check/rules/boom.mjs', 'export default function boom() { throw new Error("kaboom"); }\n');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('ERROR missing-check-rule .codebase/check/rules/no-such-rule.mjs:');
    expect(result.stdout).toContain('ERROR check-rule-crashed .codebase/check/rules/boom.mjs: Rule "boom" threw: kaboom');
    expect(result.stdout).toContain('ERROR invalid-check-rule');
    expect(result.stdout.trimEnd().split('\n').at(-1)).toMatch(/^CODEBASE_CHECK_RESULT=/);
  });

  it('strict mode promotes only warnings a rule marks strictError, and strips the flag otherwise', async () => {
    await fixture([{ id: 'soft' }]);
    await write(
      '.codebase/check/rules/soft.mjs',
      "export default function soft(ctx) { ctx.warn('soft-one', 'plain warning'); ctx.warn('soft-two', 'strict warning', 'a.js', undefined, { strictError: true }); }\n",
    );
    const lenient = check(['--json']);
    expect(lenient.status).toBe(0);
    const lenientResult = JSON.parse(lenient.stdout);
    expect(lenientResult.strict).toBe(false);
    expect(lenientResult.warnings).toEqual([
      { code: 'soft-one', message: 'plain warning' },
      { code: 'soft-two', message: 'strict warning', file: 'a.js' },
    ]);

    const strict = check(['--json'], { CODEBASE_CHECK_STRICT: '1' });
    expect(strict.status).toBe(1);
    const strictResult = JSON.parse(strict.stdout);
    expect(strictResult).toMatchObject({ ok: false, strict: true, counts: { errors: 1, warnings: 1 } });
    expect(strictResult.errors).toEqual([{ code: 'soft-two', message: 'strict warning', file: 'a.js' }]);
  });

  it('passes manifest options through to the rule', async () => {
    await fixture([{ id: 'harness-only-package', options: { codePrefix: 'fixture', label: 'The fixture', allowScripts: ['serve'] } }]);
    await write('package.json', JSON.stringify({
      scripts: { 'codebase:check': 'node .codebase/codebase-check.mjs', serve: 'x', build: 'vite build' },
      dependencies: { left: '1' },
    }));
    const result = check(['--json']);
    expect(JSON.parse(result.stdout).errors).toEqual([
      expect.objectContaining({ code: 'fixture-extra-scripts', message: expect.stringContaining('The fixture keeps only the codebase:check harness and the static dev server scripts. Remove: build.') }),
      expect.objectContaining({ code: 'fixture-npm-dependencies' }),
    ]);
  });
});

describe('kit materialisation', () => {
  it('stageScaffold copies the runner and every kit file byte-identically into each scaffold', async () => {
    const kitFiles = (await fsp.readdir(KIT_CHECK, { recursive: true, withFileTypes: true }))
      .filter((d) => d.isFile())
      .map((d) => path.relative(KIT_CHECK, path.join(d.parentPath ?? d.path, d.name)));
    expect(kitFiles).toContain('runner.mjs');
    for (const entry of allScaffolds()) {
      const staged = await stageScaffold(entry.id, await fsp.mkdtemp(path.join(os.tmpdir(), `${entry.id}-kit-`)));
      try {
        for (const rel of kitFiles) {
          const copied = await fsp.readFile(path.join(staged, '.codebase', 'check', rel));
          expect(copied.equals(await fsp.readFile(path.join(KIT_CHECK, rel))), `${entry.id}: .codebase/check/${rel}`).toBe(true);
        }
        for (const { from, to } of kitFilesOf(entry.manifest)) {
          const copied = await fsp.readFile(path.join(staged, to));
          expect(copied.equals(await fsp.readFile(path.join(KIT_ROOT, from))), `${entry.id}: ${to}`).toBe(true);
        }
      } finally {
        await fsp.rm(staged, { recursive: true, force: true });
      }
    }
  });
});

describe('kit rule modules', () => {
  it('every rule module exports a default function', async () => {
    const rulesDir = path.join(KIT_CHECK, 'rules');
    const files = (await fsp.readdir(rulesDir)).filter((f) => f.endsWith('.mjs')).sort();
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const mod = await import(path.join(rulesDir, file));
      expect(typeof mod.default, file).toBe('function');
    }
  });
});
