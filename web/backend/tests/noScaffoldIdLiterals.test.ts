/**
 * The engine never names a scaffold.
 *
 * Every fact about a scaffold lives in its manifest and reaches the engine
 * through services/scaffoldRegistry.js. A scaffold id spelled out in engine
 * code is a table the manifest does not know about — the exact drift this
 * consolidation removed (the model router pinned a tier for one of twelve
 * game ids; sixteen guard lists mirrored entryFiles by hand).
 *
 * The scan covers every JS/TS source under web/backend except node_modules,
 * dist, tests and scripts. Comments are stripped first; a quoted literal is
 * flagged only when it names a real scaffold id (or a preset base directory),
 * so event names such as 'scaffold-check' pass. The allow-list below is the
 * complete set of exceptions, each with its reason; shrinking it is the goal.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error JS module imported into TS test
import { allScaffolds } from '../services/scaffoldRegistry.js';

const BACKEND = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'tests', 'scripts', '.git']);
const SOURCE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts']);

/**
 * Files allowed to name a scaffold id, with the one reason each. The
 * registry and the manifest loader are data-driven and need no exception.
 */
const ALLOWED: Record<string, string> = {
  'services/scaffoldRouter.js': 'keyword heuristics (explicit framework pins, no-model emergency fallback) name the ids they resolve to',
  'services/buildCanarySuite.js': 'canary build fixtures pin the scaffold each case exercises; fixtures, not engine',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, out);
    else if (SOURCE_EXT.has(path.extname(entry.name))) out.push(abs);
  }
  return out;
}

/** Good enough for this scan: drop block comments and line comments. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const knownIds = new Set<string>([
  ...allScaffolds().map((e: { id: string; dir: string }) => e.id),
  ...allScaffolds().map((e: { id: string; dir: string }) => e.dir),
]);

const LITERAL_RE = /(['"`])(scaffold-[a-z0-9-]+)\1/g;

describe('no scaffold id literals in the engine', () => {
  const offenders = new Map<string, string[]>();
  for (const abs of walk(BACKEND)) {
    const rel = path.relative(BACKEND, abs).split(path.sep).join('/');
    const source = stripComments(fs.readFileSync(abs, 'utf8'));
    const hits = [...source.matchAll(LITERAL_RE)].map((m) => m[2]).filter((id) => knownIds.has(id));
    if (hits.length > 0) offenders.set(rel, [...new Set(hits)]);
  }

  it('names a scaffold only in the registry and the allow-listed files', () => {
    const unexpected = [...offenders.entries()]
      .filter(([rel]) => !(rel in ALLOWED))
      .map(([rel, ids]) => `${rel}: ${ids.join(', ')}`);
    expect(unexpected, 'move the fact into the manifest and read it through scaffoldRegistry').toEqual([]);
  });

  it('keeps the allow-list honest: every entry still needs its exception', () => {
    for (const rel of Object.keys(ALLOWED)) {
      expect(fs.existsSync(path.join(BACKEND, rel)), `${rel} no longer exists; drop it from the allow-list`).toBe(true);
      expect(offenders.has(rel), `${rel} no longer names a scaffold id; drop it from the allow-list`).toBe(true);
    }
  });
});
