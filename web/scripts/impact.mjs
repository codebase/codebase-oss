#!/usr/bin/env node
/**
 * Change-impact analysis: "I touched these files — what else needs looking at?"
 *
 * Two kinds of coupling break things in this repo, and only one of them is
 * visible to a dependency graph:
 *
 *   IMPORT coupling — B imports A, so changing A's exports can break B.
 *     A normal import graph finds this. Answered here by walking ESM imports.
 *
 *   REGISTRY coupling — N files each hold a map keyed by the same string, and
 *     adding a key to one means adding it to all N. NOTHING imports anything;
 *     the files are related only by convention. `madge` and friends see no edge
 *     here at all, and this is the coupling that has actually bitten: adding a
 *     scaffold requires an entry in eight scaffoldId-keyed files, and shipping
 *     without one fails silently — the build runs, it is just wrong.
 *
 * Zero dependencies on purpose: a dependency-graph tool is a heavy install for
 * something this repo needs on every change, and it would only cover half the
 * problem anyway.
 *
 * Usage:
 *   node scripts/impact.mjs                 # files changed vs origin/dev
 *   node scripts/impact.mjs <file> [file…]  # explicit
 *   node scripts/impact.mjs --staged        # staged files only
 *   node scripts/impact.mjs --depth 3       # transitive importer depth (default 2)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(WEB, '..');

const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const argOf = (f, d) => (argv.indexOf(f) > -1 ? argv[argv.indexOf(f) + 1] : d);
const DEPTH = Number(argOf('--depth', 2));
const explicit = argv.filter((a) => !a.startsWith('--') && a !== String(DEPTH));

const SRC_EXT = ['.js', '.mjs', '.ts', '.tsx', '.jsx'];
const SKIP_DIR = new Set(['node_modules', 'dist', '.next', '.git', 'coverage', 'scaffolding']);

/** Every source file under web/, excluding build output and the scaffolds. */
function sourceFiles(dir = WEB, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') && e.name !== '.codebase') continue;
    if (SKIP_DIR.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (SRC_EXT.includes(path.extname(e.name))) out.push(p);
  }
  return out;
}

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)[\s\S]{0,200}?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Resolve a specifier to a real file, or null for a bare package. */
function resolveSpec(fromFile, spec) {
  let base;
  if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec);
  else if (spec.startsWith('@/')) base = path.join(WEB, spec.slice(2));
  else return null;
  const cands = [base, ...SRC_EXT.map((e) => base + e), ...SRC_EXT.map((e) => path.join(base, 'index' + e))];
  for (const c of cands) {
    // A .js specifier commonly points at a .ts source in this codebase.
    for (const probe of [c, c.replace(/\.js$/, '.ts'), c.replace(/\.js$/, '.tsx')]) {
      if (fs.existsSync(probe) && fs.statSync(probe).isFile()) return probe;
    }
  }
  return null;
}

/** importee -> Set(importers) */
function buildReverseGraph(files) {
  const rev = new Map();
  for (const f of files) {
    let src;
    try { src = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1] || m[2];
      if (!spec) continue;
      const target = resolveSpec(f, spec);
      if (!target) continue;
      if (!rev.has(target)) rev.set(target, new Set());
      rev.get(target).add(f);
    }
  }
  return rev;
}

/**
 * Registry groups: sets of files that must be edited together because they
 * share a convention, not an import. Editing one is a prompt to check the rest.
 */
const REGISTRY_GROUPS = [
  {
    name: 'scaffold registration (scaffoldId-keyed maps)',
    files: [
      'backend/services/scaffoldCatalog.js',
      'backend/agent/scaffoldSourcePack.js',
      'backend/agent/systemPrompt.js',
      'backend/agent/protectedPathGuard.js',
      'backend/codex/buildValidator.js',
      'backend/codex/adaptiveQuestionContext.js',
      'backend/routes/enhancePrompt.js',
      'backend/services/projectService.js',
    ],
    guard: 'backend/tests/scaffoldRegistry.test.ts',
  },
  {
    // Added after /studio shipped missing from the allowlist and threw
    // "Could not find Convex client!" on open — it compiled, typechecked and
    // built clean. Adding a route here is a convention, not an import.
    name: 'app shell route (renders AppLayout → needs a Convex client)',
    files: ['app/(app)/(shell)/*/page.tsx', 'app/(app)/(shell)/*/layout.tsx',
      'lib/routing/convexRoutes.ts', 'components/layout/Sidebar.tsx',
      'app/(app)/workspace/components/WorkspaceSidebar.tsx'],
    guard: 'lib/routing/convexRoutes.test.ts',
  },
  {
    name: 'shared 3D scaffold infrastructure (must stay byte-identical)',
    files: ['scaffolding/*/src/engine.js', 'scaffolding/*/src/input.js',
      'scaffolding/*/src/physics.js', 'scaffolding/*/src/sfx.js',
      'scaffolding/*/src/hiscore.js', 'scaffolding/*/ART.md',
      'scaffolding/*/.codebase/codebase-check.mjs'],
    guard: 'scripts/scaffold-3d.test.mjs, scripts/scaffold-vite.test.mjs',
  },
];

/**
 * Glob -> regex. Escapes every metacharacter except `*`, which becomes a
 * single path segment. Next.js route groups put literal parentheses in paths
 * (`app/(app)/(shell)/...`), so escaping only `.` silently matched nothing.
 * @param {string} glob
 */
function globToRe(glob) {
  return glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+');
}

/** Which registry groups a changed path belongs to. */
function registryHits(rel) {
  const hits = [];
  for (const g of REGISTRY_GROUPS) {
    for (const pat of g.files) {
      const re = new RegExp('^' + globToRe(pat) + '$');
      if (re.test(rel)) { hits.push(g); break; }
    }
  }
  return hits;
}

// ─────────────────────────────────────────────────────────────── inputs ──

function changedFiles() {
  if (explicit.length) return explicit.map((f) => path.resolve(process.cwd(), f));
  const args = flag('--staged')
    ? ['diff', '--name-only', '--cached']
    : ['diff', '--name-only', 'origin/dev...HEAD'];
  let out = '';
  try {
    out = execFileSync('git', args, { cwd: REPO, encoding: 'utf8' });
    // Include uncommitted work too — that is usually what you are asking about.
    out += execFileSync('git', ['diff', '--name-only'], { cwd: REPO, encoding: 'utf8' });
  } catch { /* not a git repo / no upstream */ }
  return [...new Set(out.split('\n').filter(Boolean))].map((f) => path.join(REPO, f));
}

const changed = changedFiles().filter((f) => fs.existsSync(f));
if (changed.length === 0) {
  console.log('No changed files detected. Pass paths explicitly, or use --staged.');
  process.exit(0);
}

const files = sourceFiles();
const rev = buildReverseGraph(files);
const relWeb = (f) => path.relative(WEB, f);
const relRepo = (f) => path.relative(REPO, f);

console.log(`\nCHANGED (${changed.length})`);
for (const f of changed) console.log(`  ${relRepo(f)}`);

// ── import impact ──
const impacted = new Map(); // file -> depth
for (const start of changed) {
  let frontier = [start];
  for (let d = 1; d <= DEPTH; d++) {
    const next = [];
    for (const f of frontier) {
      for (const importer of rev.get(f) || []) {
        if (impacted.has(importer) || changed.includes(importer)) continue;
        impacted.set(importer, d);
        next.push(importer);
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
}

console.log(`\nIMPORTED BY (depth ${DEPTH}) — ${impacted.size} file(s)`);
if (impacted.size === 0) {
  console.log('  nothing in web/ imports the changed files');
} else {
  const byDepth = [...impacted.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  for (const [f, d] of byDepth) {
    const isTest = /\.test\.|\/tests?\//.test(f);
    console.log(`  ${'·'.repeat(d)} ${relWeb(f)}${isTest ? '   [test]' : ''}`);
  }
  const tested = byDepth.filter(([f]) => /\.test\.|\/tests?\//.test(f)).length;
  if (tested === 0) {
    console.log('\n  ⚠ no test file imports any changed file — this change may be unguarded');
  }
}

// ── registry impact (invisible to any import graph) ──
const groups = new Map();
for (const f of changed) {
  for (const g of registryHits(relRepo(f).replace(/^web\//, ''))) {
    if (!groups.has(g.name)) groups.set(g.name, g);
  }
}

console.log(`\nREGISTRY COUPLING — ${groups.size} group(s)`);
if (groups.size === 0) {
  console.log('  none of the changed files belong to a known registry group');
} else {
  for (const g of groups.values()) {
    console.log(`\n  ${g.name}`);
    console.log('  Files that usually change together:');
    for (const f of g.files) {
      const touched = changed.some((c) => {
        const r = relRepo(c).replace(/^web\//, '');
        return new RegExp('^' + globToRe(f) + '$').test(r);
      });
      console.log(`    ${touched ? '✓' : ' '} ${f}`);
    }
    // For scaffold-shared files, naming the actual sibling copies is the
    // useful part — a glob tells you the rule, not which files to open.
    for (const f of changed) {
      const r = relRepo(f).replace(/^web\//, '');
      const m = r.match(/^scaffolding\/([^/]+)\/(.+)$/);
      if (!m) continue;
      const [, owner, sub] = m;
      // Only compare within the SAME tier. The instant and bundled engines are
      // legitimately different files (bundled adds a postprocessing chain), so
      // comparing across tiers reports drift that is not drift.
      const frameworkOf = (id) => {
        try {
          return JSON.parse(fs.readFileSync(
            path.join(WEB, 'scaffolding', id, '.codebase', 'scaffold-manifest.json'), 'utf8')).framework;
        } catch { return null; }
      };
      const tier = frameworkOf(owner);
      const siblings = fs.readdirSync(path.join(WEB, 'scaffolding'), { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== owner)
        .map((e) => e.name)
        .filter((id) => frameworkOf(id) === tier)
        .filter((id) => fs.existsSync(path.join(WEB, 'scaffolding', id, sub)));
      if (!siblings.length) continue;
      const ref = fs.readFileSync(f);
      const drifted = siblings.filter((id) =>
        !fs.readFileSync(path.join(WEB, 'scaffolding', id, sub)).equals(ref));
      console.log(`  Same-tier (${tier}) copies of ${sub} — ${siblings.length}:`);
      for (const id of siblings) {
        console.log(`    ${drifted.includes(id) ? 'DIFFERS' : 'matches'}  scaffolding/${id}/${sub}`);
      }
    }
    console.log(`  Guarded by: ${g.guard}`);
  }
}
console.log('');
