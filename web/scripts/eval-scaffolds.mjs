#!/usr/bin/env node
/**
 * Scaffold eval harness.
 *
 * Everything else in this repo tests code. This measures OUTCOMES, which is the
 * part the OpenGame paper actually contributes and the part we had been
 * reasoning about rather than measuring.
 *
 * Two independent suites:
 *
 *   health  — for every scaffold: does it install, typecheck, pass its own
 *             guardrail check, build, and actually RENDER AND PLAY in a real
 *             browser? A game must draw and react to input (verify-game); an
 *             app must open at 1440 and 375 with no console error, no
 *             horizontal overflow, no template copy, landmarks, ordered
 *             headings, labelled controls, visible focus and no serious axe
 *             violation (verify-app). Runs anywhere, no API key. This is the regression net:
 *             a scaffold that stops booting is a broken product, not a broken
 *             test. Every scaffold is staged exactly as a project receives it
 *             (preset overlaid, kit copied in) into a clean temp dir, so the
 *             install stage is a real `npm ci` and nothing on the developer's
 *             disk can make a stage pass.
 *
 *   routing — for every labelled prompt: does the router pick the expected
 *             scaffold? Needs a routing model (GLUE/Fireworks/etc.), so it is
 *             skipped locally and meant for CI or dev. Reports per-case results
 *             and a confusion list, because "82%" is useless without knowing
 *             WHICH pairs it confuses — that is what tells you two scaffolds
 *             are redundant.
 *
 * KNOWN ENVIRONMENT SENSITIVITY: the play stage drives a real browser on a
 * software GL stack (SwiftShader). Running ~20 scaffolds back to back
 * accumulates enough GPU-emulation pressure that a late scaffold can render a
 * black canvas while its render loop still ticks — scaffold-game reproduces
 * this after ~16 predecessors yet passes 3/3 with `--only scaffold-game`.
 * Confirm any play failure in isolation before treating it as a real defect.
 *
 * Usage:
 *   node scripts/eval-scaffolds.mjs                 # both, whatever can run
 *   node scripts/eval-scaffolds.mjs --only <id>     # isolate one scaffold
 *   node scripts/eval-scaffolds.mjs --suite health
 *   node scripts/eval-scaffolds.mjs --suite routing
 *   node scripts/eval-scaffolds.mjs --json          # machine-readable
 *   node scripts/eval-scaffolds.mjs --quick         # skip install/build
 *   node scripts/eval-scaffolds.mjs --suite health --changed origin/dev
 *       # only the scaffolds touched since <ref> (git diff --name-only <ref> --
 *       # web/scaffolding); a change under _kit/ or to the schema selects all.
 *       # This is the local gate before a push.
 *   node scripts/eval-scaffolds.mjs --suite health --record
 *       # stamp lastTestedAt/lastTestedSha/lastTestedStages into every manifest
 *       # the run proved (never with --quick: a quick pass proves too little).
 *       # Only stages that ran and passed are recorded — a skipped play stage
 *       # (no Chromium) is not claimed.
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { verifyGame, findChromium } from './verify-game.mjs';
import { verifyApp } from './verify-app.mjs';
import { ROUTING_CASES } from './eval-routing-cases.mjs';
import { recordHealth } from './stamp-manifest.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The registry knows that an instant 3D routing id is a preset of the shared
// scaffold-3d base; staging materialises it exactly as a project receives it.
const { scaffoldIdsOnDisk, loadScaffoldManifest, resolveScaffoldRoots, stageScaffold } =
  await import(path.join(ROOT, 'backend/agent/scaffoldManifest.js'));

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const argOf = (f, d) => (argv.indexOf(f) > -1 ? argv[argv.indexOf(f) + 1] : d);
const JSON_OUT = has('--json');
const QUICK = has('--quick');
const SUITE = argOf('--suite', 'all');
const RECORD = has('--record');
/** Isolate one scaffold — useful when a failure looks order-dependent. */
const ONLY = argOf('--only', null);
/** Only scaffolds touched since this git ref (see changedScaffoldIds). */
const CHANGED = argOf('--changed', null);

const log = (...a) => { if (!JSON_OUT) console.log(...a); };
const TSC = fs.existsSync(path.join(ROOT, 'node_modules', '.bin', 'tsc'))
  ? path.join(ROOT, 'node_modules', '.bin', 'tsc')
  : 'tsc';

/** @param {string} cmd @param {string[]} args @param {string} cwd */
async function run(cmd, args, cwd, timeout = 600_000) {
  try {
    await execFileAsync(cmd, args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024 });
    return { ok: true, error: null };
  } catch (err) {
    const detail = (err.stderr || err.stdout || err.message || '').toString();
    return { ok: false, error: detail.trim().split('\n').slice(-4).join(' | ').slice(0, 400) };
  }
}

/**
 * The directory to run a scaffold's health checks in: a clean staging of the
 * scaffold as a project receives it (preset overlaid, kit materialised). The
 * scaffold directory itself is never used — it lacks the kit files and may
 * carry a developer's node_modules, which would turn install into a no-op.
 * @returns {Promise<{ dir: string, cleanup: () => void }>}
 */
async function healthDirFor(id) {
  const dir = await stageScaffold(id, fs.mkdtempSync(path.join(os.tmpdir(), `${id}-eval-`)));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/**
 * The scaffolds a change since `ref` can affect: each scaffold directory with
 * a touched file (a preset base selects every preset), or every scaffold when
 * something shared changed (the kit, the schema, this directory's docs).
 * @param {string} ref
 * @returns {string[]}
 */
function changedScaffoldIds(ref) {
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const scaffolding = path.relative(top, path.join(ROOT, 'scaffolding')).split(path.sep).join('/');
  const out = execFileSync('git', ['diff', '--name-only', ref, '--', scaffolding], { cwd: top, encoding: 'utf8' });
  const dirs = new Set();
  let shared = false;
  for (const line of out.split('\n').filter(Boolean)) {
    const topLevel = line.slice(scaffolding.length + 1).split('/')[0];
    if (topLevel.startsWith('scaffold-')) dirs.add(topLevel);
    else shared = true;
  }
  const all = scaffoldIdsOnDisk();
  return shared ? all : all.filter((id) => dirs.has(resolveScaffoldRoots(id).dir));
}

// ─────────────────────────────────────────────────────────── health suite ──

/**
 * A scaffold is "healthy" only if a user could actually play what it produces.
 * Each stage is reported separately so a failure says which part broke.
 */
async function evalHealth(ids) {
  const results = [];
  for (const id of ids) {
    const { dir, cleanup } = await healthDirFor(id);
    const manifest = await loadScaffoldManifest(id);
    const isGame = manifest.routing?.family === 'game';
    /** @type {Record<string, {ok: boolean, error: string|null, skipped?: string}>} */
    const stages = {};

    // A clean `npm ci` from the lockfile, every time: the staging dir has no
    // node_modules to make this a no-op, so a recorded install stage means
    // the scaffold really installs from scratch.
    if (manifest.needsInstall && !QUICK) {
      stages.install = await run('npm', ['ci', '--no-audit', '--no-fund'], dir);
    }

    if (fs.existsSync(path.join(dir, '.codebase', 'codebase-check.mjs'))) {
      stages.check = await run('node', ['.codebase/codebase-check.mjs'], dir, 60_000);
    }

    if (fs.existsSync(path.join(dir, 'tsconfig.json')) && !QUICK) {
      // A staged preset lives in the OS temp dir, outside every node_modules
      // tree, where `npx tsc` resolves the placeholder "tsc" package instead of
      // TypeScript. Plain scaffolds only pass because they sit under the repo.
      // Use the repo's compiler for both so the stage measures the scaffold.
      const typecheck = await run(TSC, ['--noEmit'], dir, 300_000);
      // A tsconfig with nothing to check yet (the app is still inline in
      // index.html) is not a type error; it is a stage that could not run.
      stages.typecheck = /TS18003/.test(typecheck.error || '')
        ? { ok: true, error: null, skipped: 'no TypeScript inputs yet' }
        : typecheck;
    }

    if (manifest.buildCommand && !QUICK) {
      stages.build = stages.install && !stages.install.ok
        ? { ok: false, error: 'skipped: install failed' }
        : await run('npm', ['run', 'build'], dir, 600_000);
    }

    // The stage nothing else covers: does it render and respond to input?
    if (!isGame) {
      if (!findChromium()) {
        stages.play = { ok: true, error: null, skipped: 'no Chromium' };
      } else if (manifest.buildCommand && QUICK) {
        stages.play = { ok: true, error: null, skipped: 'not built (--quick)' };
      } else if (stages.build && !stages.build.ok) {
        stages.play = { ok: false, error: 'skipped: build failed' };
      } else {
        try {
          const r = await verifyApp(dir, manifest);
          stages.play = {
            ok: r.ok,
            error: r.errors[0] || null,
            ...(r.errors.length > 1 ? { errors: r.errors } : {}),
            viewports: r.viewports,
            axe: r.axe,
          };
        } catch (err) {
          stages.play = { ok: false, error: String(err.message).slice(0, 300) };
        }
      }
    } else {
      if (!findChromium()) {
        stages.play = { ok: true, error: null, skipped: 'no Chromium' };
      } else if (manifest.buildCommand && QUICK) {
        // A bundled game only plays from dist/; without the build stage the
        // source tree's bare imports cannot resolve, so there is nothing to grade.
        stages.play = { ok: true, error: null, skipped: 'not built (--quick)' };
      } else if (stages.build && !stages.build.ok) {
        stages.play = { ok: false, error: 'skipped: build failed' };
      } else {
        try {
          // Liveness, not complexity: a running game changes at some point.
          // A sparse 2D scene on black is legitimate and must not be graded as
          // blank, but a frozen or black canvas is identical throughout.
          //
          // Retried once on failure, deliberately. A real breakage reproduces
          // every time (verified: commenting out engine.start() fails both
          // attempts), whereas the headless software GL stack occasionally
          // yields a black canvas with the render loop still ticking. The
          // retry separates the two instead of hiding either — a rescued run
          // is reported as flaky rather than silently passed.
          let r = await verifyGame(dir, { seconds: 3 });
          let flaky = false;
          if (!(r.canvas && r.animated) || r.errors.length > 0) {
            const retry = await verifyGame(dir, { seconds: 3 });
            if (retry.canvas && retry.animated && retry.errors.length === 0) flaky = true;
            r = retry;
          }
          const alive = r.canvas && r.animated;
          stages.play = {
            ok: alive && r.errors.length === 0,
            error: r.errors[0] || (alive ? null : 'canvas never changed between frames'),
            variety: r.variety,
            ...(flaky ? { flaky: 'passed only on retry' } : {}),
          };
        } catch (err) {
          stages.play = { ok: false, error: String(err.message).slice(0, 200) };
        }
      }
    }

    cleanup();
    const failed = Object.entries(stages).filter(([, s]) => !s.ok).map(([k]) => k);
    results.push({ id, ok: failed.length === 0, failed, stages });
    log(`  ${failed.length === 0 ? 'PASS' : 'FAIL'}  ${id.padEnd(26)}${
      failed.length ? '  ← ' + failed.join(', ') : ''}`);
    for (const stage of failed) log(`         ${stage}: ${stages[stage].error}`);
    for (const [name, s] of Object.entries(stages)) {
      if (s.flaky) log(`         ${name}: FLAKY — ${s.flaky}`);
    }
    if (stages.play?.viewports) {
      for (const [name, v] of Object.entries(stages.play.viewports)) {
        log(`         play ${name.padEnd(8)} console=${v.consoleErrors} overflow=${v.overflow}px copy=${v.copy || '-'} landmarks=${v.landmarks.join('+') || '-'} h=${v.headings.join(',') || '-'} unlabelled=${v.unlabelled} tab=${v.tabbed}/${v.focusFailures}bad axe=${v.axe ? `${v.axe.violations}/${v.axe.serious}serious` : 'skipped'}`);
      }
      for (const err of stages.play.errors || (stages.play.error ? [stages.play.error] : [])) log(`         play: ${err}`);
    }
  }
  return results;
}

// ────────────────────────────────────────────────────────── routing suite ──

async function evalRouting() {
  const { routeScaffold, _clearScaffoldRouterCache } =
    await import(path.join(ROOT, 'backend/services/scaffoldRouter.js'));
  const { isGlueAvailable } = await import(path.join(ROOT, 'backend/glue/glueClient.js'));

  if (!isGlueAvailable()) {
    log('  SKIP  no routing model configured (set a Glue/Fireworks API key)');
    return { skipped: true, cases: [] };
  }

  _clearScaffoldRouterCache();
  const cases = [];
  for (const c of ROUTING_CASES) {
    const out = await routeScaffold(c.prompt);
    // `accept` lists scaffolds that are also defensible for this prompt — a
    // strict single answer would score judgement calls as failures.
    const acceptable = [c.expect, ...(c.accept || [])];
    const ok = acceptable.includes(out.scaffoldId);
    cases.push({
      prompt: c.prompt, expect: c.expect, got: out.scaffoldId,
      ok, exact: out.scaffoldId === c.expect, source: out.source, confidence: out.confidence,
    });
    log(`  ${ok ? (out.scaffoldId === c.expect ? 'PASS' : 'OK* ') : 'FAIL'}  ${
      out.scaffoldId.padEnd(24)} ${c.prompt.slice(0, 58)}`);
    if (!ok) log(`         expected ${c.expect}`);
  }
  return { skipped: false, cases };
}

/** Which scaffold pairs get confused — the signal that two are redundant. */
function confusionPairs(cases) {
  const pairs = new Map();
  for (const c of cases) {
    if (c.exact) continue;
    const key = `${c.expect} → ${c.got}`;
    pairs.set(key, (pairs.get(key) || 0) + 1);
  }
  return [...pairs.entries()].sort((a, b) => b[1] - a[1]);
}

// ──────────────────────────────────────────────────────────────── driver ──

const ids = (CHANGED ? changedScaffoldIds(CHANGED) : scaffoldIdsOnDisk()).filter((id) => !ONLY || id === ONLY);
const report = { generatedFor: ids.length, health: null, routing: null, ...(CHANGED ? { changedSince: CHANGED } : {}) };
if (CHANGED && ids.length === 0) {
  log(`\nHEALTH — no scaffold changed since ${CHANGED}; nothing to run`);
}

if ((SUITE === 'all' || SUITE === 'health') && ids.length > 0) {
  log(`\nHEALTH — ${ids.length} scaffolds${QUICK ? ' (quick: no install/build/typecheck)' : ''}${
    findChromium() ? '' : ' (no Chromium: play stage not run)'}`);
  report.health = await evalHealth(ids);
}

if (SUITE === 'all' || SUITE === 'routing') {
  log(`\nROUTING — ${ROUTING_CASES.length} labelled prompts`);
  report.routing = await evalRouting();
}

let exitCode = 0;

if (report.health) {
  const pass = report.health.filter((r) => r.ok).length;
  log(`\nHealth: ${pass}/${report.health.length} scaffolds fully green`);
  if (pass < report.health.length) exitCode = 1;
}

if (report.health && RECORD) {
  if (QUICK) {
    log('\n--record ignored with --quick: a run that skipped install, typecheck and build proves too little to stamp.');
  } else {
    const { stdout: sha } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT });
    const written = recordHealth(report.health, {
      root: path.join(ROOT, 'scaffolding'),
      resolve: (id) => resolveScaffoldRoots(id),
      allPresets: (dir) => {
        try {
          return Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'scaffolding', dir, '.codebase', 'scaffold-manifest.json'), 'utf8')).presets || {});
        } catch { return []; }
      },
      at: new Date().toISOString(),
      sha: sha.trim(),
    });
    log(`\nRecorded ${written.length} manifest(s) at ${sha.trim()}`);
    report.recorded = written.map((w) => path.relative(ROOT, w));
  }
}

if (report.routing && !report.routing.skipped) {
  const cs = report.routing.cases;
  const exact = cs.filter((c) => c.exact).length;
  const ok = cs.filter((c) => c.ok).length;
  log(`\nRouting: ${exact}/${cs.length} exact, ${ok}/${cs.length} acceptable`
    + ` (${Math.round((ok / cs.length) * 100)}%)`);
  const pairs = confusionPairs(cs);
  if (pairs.length) {
    log('\nConfusions (repeated pairs suggest two scaffolds a model cannot separate):');
    for (const [pair, n] of pairs) log(`  ${String(n).padStart(2)}x  ${pair}`);
  }
  // Routing is a model behaviour; treat a hard floor as the regression signal.
  if (ok / cs.length < 0.8) exitCode = 1;
}

if (JSON_OUT) console.log(JSON.stringify(report, null, 2));
process.exit(exitCode);
