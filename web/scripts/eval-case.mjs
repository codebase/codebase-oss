#!/usr/bin/env node
/**
 * Score one real game built in the studio.
 *
 * The gap this closes: every other check in this repo tests the SCAFFOLD. None
 * of them test what the model actually produced on top of it, which is the
 * thing that is either good or bad from a player's point of view. Argument was
 * filling that gap; this replaces it with evidence.
 *
 * Two artefacts come out of the studio, both from the browser, neither needing
 * a backend anyone can run locally:
 *
 *   <name>.case.json   what was asked, which skeleton answered, and what the
 *                      deployment observed — build outcome, validator verdict,
 *                      console errors.
 *   <name>.zip         the generated project.
 *
 * The case alone is scorable (it carries the deployment's own verdict). The
 * ZIP upgrades it: the project gets installed, guardrail-checked, built and
 * played headlessly with the same verifyGame() the health suite uses, so a
 * "worked on dev" claim is tested rather than trusted.
 *
 * Usage:
 *   node scripts/eval-case.mjs <case.json> [project.zip] [--json] [--keep]
 *
 * Writes <case>.score.json beside the input for `eval:digest` to aggregate.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { verifyGame, findChromium } from './verify-game.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);
const flags = argv.filter((a) => a.startsWith('--'));
const positional = argv.filter((a) => !a.startsWith('--'));
const [casePath, zipPath] = positional;
const JSON_OUT = flags.includes('--json');
const KEEP = flags.includes('--keep');

if (!casePath) {
  console.error('usage: eval-case.mjs <case.json> [project.zip] [--json] [--keep]');
  process.exit(2);
}

async function run(cmd, args, cwd, timeout = 300_000) {
  try {
    await execFileAsync(cmd, args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024 });
    return { ok: true, error: null };
  } catch (err) {
    const detail = `${err.stderr || ''}${err.stdout || ''}`.trim();
    return { ok: false, error: (detail || err.message).slice(0, 600) };
  }
}

/** The manifest a project created from `scaffoldId` carries (presets resolve to their base). */
async function manifestOf(scaffoldId) {
  if (!scaffoldId) return null;
  const { loadScaffoldManifest } = await import(path.join(ROOT, 'backend/agent/scaffoldManifest.js'));
  return loadScaffoldManifest(scaffoldId);
}

/** Walk a project dir into repo-relative paths, skipping the noise. */
function listFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, base, out);
    else out.push(path.relative(base, full));
  }
  return out;
}

/** The extracted ZIP may or may not have a single wrapping directory. */
function projectRoot(dir) {
  if (fs.existsSync(path.join(dir, 'index.html')) || fs.existsSync(path.join(dir, 'package.json'))) {
    return dir;
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
  if (entries.length === 1) return projectRoot(path.join(dir, entries[0].name));
  return dir;
}

// ── Read the case ───────────────────────────────────────────────────────────

const studioCase = JSON.parse(fs.readFileSync(casePath, 'utf8'));
if (!String(studioCase.schema || '').startsWith('codebase.studio-case/')) {
  console.error(`not a studio case file: ${casePath} (schema=${studioCase.schema})`);
  process.exit(2);
}

const manifest = await manifestOf(studioCase.scaffoldId);
const score = {
  schema: 'codebase.case-score/1',
  scoredAt: new Date().toISOString(),
  case: path.basename(casePath),
  prompt: studioCase.prompt,
  followUps: studioCase.followUps?.length ?? 0,
  scaffoldId: studioCase.scaffoldId,
  model: studioCase.model,
  buildSha: studioCase.buildSha,
  /** What the deployment itself reported. Always available. */
  deployment: {
    build: studioCase.outcome?.build ?? null,
    preview: studioCase.outcome?.preview ?? null,
    validator: studioCase.outcome?.validator ?? null,
    consoleErrors: (studioCase.consoleErrors || []).length,
    firstError: studioCase.consoleErrors?.[0]?.message ?? null,
  },
  /** What running the artefact locally showed. Null without a ZIP. */
  local: null,
  /** Did the model keep the skeleton's shape? Null without a ZIP. */
  shape: null,
  verdict: 'unknown',
  failures: [],
};

// ── Score the ZIP, if there is one ──────────────────────────────────────────

let work = null;
if (zipPath) {
  if (!fs.existsSync(zipPath)) {
    console.error(`no such zip: ${zipPath}`);
    process.exit(2);
  }
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-case-'));
  const unzip = await run('unzip', ['-q', '-o', path.resolve(zipPath), '-d', work], ROOT, 120_000);
  if (!unzip.ok) {
    score.failures.push({ kind: 'unzip', detail: unzip.error });
  } else {
    const dir = projectRoot(work);
    const files = listFiles(dir);

    // Shape: the skeleton declares the files it needs to remain a working
    // game. A model that deleted or renamed one has stopped building on the
    // scaffold, which is a scaffold-instruction problem, not a code bug.
    if (manifest?.entryFiles) {
      const missing = manifest.entryFiles.filter((f) => !files.includes(f));
      score.shape = {
        expected: manifest.entryFiles.length,
        missing,
        fileCount: files.length,
      };
      if (missing.length) score.failures.push({ kind: 'shape', detail: `missing ${missing.join(', ')}` });
    }

    const stages = {};
    const needsInstall = Boolean(manifest?.buildCommand) || fs.existsSync(path.join(dir, 'package.json'));
    if (needsInstall && fs.existsSync(path.join(dir, 'package.json'))) {
      stages.install = await run('npm', ['install', '--no-audit', '--no-fund'], dir, 600_000);
      if (!stages.install.ok) score.failures.push({ kind: 'install', detail: stages.install.error });
    }

    const checkScript = path.join(dir, '.codebase', 'codebase-check.mjs');
    if (fs.existsSync(checkScript)) {
      stages.check = await run('node', ['.codebase/codebase-check.mjs'], dir, 120_000);
      if (!stages.check.ok) score.failures.push({ kind: 'guardrail', detail: stages.check.error });
    }

    if (manifest?.buildCommand && stages.install?.ok !== false) {
      stages.build = await run('npm', ['run', 'build'], dir, 600_000);
      if (!stages.build.ok) score.failures.push({ kind: 'build', detail: stages.build.error });
    }

    // The stage nothing else covers: does it draw, and does it move?
    if (!findChromium()) {
      stages.play = { ok: true, error: null, skipped: 'no Chromium' };
    } else if (stages.build && !stages.build.ok) {
      stages.play = { ok: false, error: 'skipped: build failed' };
    } else {
      try {
        // Retried once, matching the health suite: the software GL stack
        // occasionally yields a black canvas while the loop still ticks, and a
        // rescued run must be reported as flaky rather than silently passed.
        let r = await verifyGame(dir, { seconds: 4 });
        let flaky = false;
        if (!(r.canvas && r.animated) || r.errors.length) {
          const retry = await verifyGame(dir, { seconds: 4 });
          if (retry.canvas && retry.animated && !retry.errors.length) flaky = true;
          r = retry;
        }
        const alive = r.canvas && r.animated;
        stages.play = {
          ok: alive && r.errors.length === 0,
          flaky,
          canvas: r.canvas,
          animated: r.animated,
          errors: r.errors.slice(0, 5),
          error: r.errors[0] || (alive ? null : 'canvas never changed between frames'),
        };
        if (!r.canvas) score.failures.push({ kind: 'no-canvas', detail: 'no canvas element' });
        else if (!r.animated) score.failures.push({ kind: 'frozen', detail: 'canvas never changed' });
        if (r.errors.length) score.failures.push({ kind: 'runtime', detail: r.errors[0].slice(0, 300) });
      } catch (err) {
        stages.play = { ok: false, error: err.message };
        score.failures.push({ kind: 'play-crashed', detail: err.message });
      }
    }
    score.local = stages;
  }
  if (!KEEP && work) fs.rmSync(work, { recursive: true, force: true });
}

// Deployment-side failures count even without a ZIP — that is what makes a
// case worth exporting when the download is unavailable.
if (score.deployment.build && score.deployment.build !== 'success') {
  score.failures.push({ kind: 'deployment-build', detail: score.deployment.build });
}
if (score.deployment.validator) {
  score.failures.push({ kind: 'validator', detail: score.deployment.validator });
}
if (score.deployment.consoleErrors > 0) {
  score.failures.push({ kind: 'deployment-runtime', detail: score.deployment.firstError || 'console errors' });
}

score.verdict = score.failures.length === 0
  ? (score.local ? 'pass' : 'pass-unverified')
  : 'fail';

const outPath = casePath.replace(/\.(case\.)?json$/, '') + '.score.json';
fs.writeFileSync(outPath, `${JSON.stringify(score, null, 2)}\n`);

if (JSON_OUT) {
  console.log(JSON.stringify(score, null, 2));
} else {
  const mark = score.verdict === 'fail' ? '✗' : score.verdict === 'pass' ? '✓' : '·';
  console.log(`\n${mark} ${score.verdict.toUpperCase()}  ${score.scaffoldId || '(auto)'}  ${score.model || ''}`);
  console.log(`  prompt: ${String(score.prompt).slice(0, 96)}`);
  if (score.shape?.missing?.length) console.log(`  shape:  missing ${score.shape.missing.join(', ')}`);
  if (score.local) {
    for (const [name, stage] of Object.entries(score.local)) {
      const s = stage.skipped ? `skipped (${stage.skipped})` : stage.ok ? 'ok' : `FAILED — ${String(stage.error).slice(0, 140)}`;
      console.log(`  ${name.padEnd(9)} ${s}${stage.flaky ? '  [flaky: passed on retry]' : ''}`);
    }
  } else {
    console.log('  local:  not run (no project ZIP given)');
  }
  for (const f of score.failures) console.log(`  ✗ ${f.kind}: ${String(f.detail).slice(0, 160)}`);
  console.log(`\n  → ${outPath}`);
}

process.exit(score.verdict === 'fail' ? 1 : 0);
