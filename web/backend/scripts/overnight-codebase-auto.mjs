#!/usr/bin/env node
/**
 * Overnight Codebase Auto viability test.
 *
 * Drives the full build → preview → modification check pipeline for a
 * matrix of prompts × scaffolds × repetitions, all using minimax-m2.7
 * (Codebase Auto). Captures per-run metrics and writes a markdown
 * report when done.
 *
 * What it answers:
 *   - Codebase Auto completion rate (does the model finish?)
 *   - Stall rate (idle timeout / mid-stream silence)
 *   - Governor intervention rate (was the harness needed?)
 *   - "AI-modified" rate (did the model actually customize the entry
 *     file, or just write side files like CSS?)
 *   - Median / p90 build duration per scenario
 *
 * No HTTP probes against PM2 — we check the filesystem directly to
 * see if entry files (index.html / app/page.tsx / src/App.tsx) were
 * touched. Avoids the script-vs-PM2 processManager state mismatch.
 *
 * Usage:
 *   node scripts/overnight-codebase-auto.mjs               # default matrix
 *   node scripts/overnight-codebase-auto.mjs --label run-2 # tag artifacts
 */

import path from 'path';
import { promises as fs } from 'fs';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env.local') });

// Production runs through PM2 with FEATURE_AGENT_GOVERNOR=1; the bench
// inherits whatever's in .env.local, which may not include it. Force it
// on so the governor's text-only / no-progress nudges fire and the
// bench measures what production sees, not a degraded path. Prior
// sweeps had `enabled:false` on every governor summary — exactly the
// path that lets empty builds (model emits nothing, doneReason=complete)
// slip through. Combine with completionHandlers' empty-initial guard:
// governor nudges the model first; if it still bails, the guard catches.
if (!process.env.FEATURE_AGENT_GOVERNOR) process.env.FEATURE_AGENT_GOVERNOR = '1';

const { runBuildTurn } = await import('../agent/nativeStreamProcessor.js');
const { ConversationManager } = await import('../agent/conversationManager.js');
const { resolveModel, getContextWindow } = await import('../providers/registry.js');
const { projectService } = await import('../services/projectService.js');

// Survive Cloudflare-side socket drops. Streaming connections to our
// in-house inference endpoints (codebase.design, codebase.foundation)
// pass through Cloudflare's edge, which closes long-running connections
// it considers idle. The fetch in undici raises UND_ERR_SOCKET / "other
// side closed" as an uncaught rejection that takes down the whole 5-hour
// sweep mid-matrix. Per-scenario runOne() already has its own try/catch
// — log and move on so the sweep finishes its other scenarios. If a
// scenario was actively running when the drop landed, it's already
// recorded as a runner-error in results.json.
process.on('unhandledRejection', (err) => {
  const msg = String(err?.message || err);
  if (/UND_ERR_SOCKET|other side closed|ECONNRESET|terminated/i.test(msg)) {
    console.error(`\n  [unhandledRejection swallowed — likely CF socket drop] ${msg.slice(0, 200)}`);
    return;
  }
  console.error('\n  [unhandledRejection]', err);
});
process.on('uncaughtException', (err) => {
  const msg = String(err?.message || err);
  if (/UND_ERR_SOCKET|other side closed|ECONNRESET|terminated/i.test(msg)) {
    console.error(`\n  [uncaughtException swallowed — likely CF socket drop] ${msg.slice(0, 200)}`);
    return;
  }
  console.error('\n  [uncaughtException]', err);
  // Genuine bugs should still crash so we notice; only network noise
  // gets swallowed above.
  throw err;
});

// ─── Configuration ─────────────────────────────────────────────────
const args = parseArgs(process.argv.slice(2));
const LABEL = args.label || (args.quick ? 'quick' : 'overnight');
// Use the registry's canonical model id ("MiniMax-M2.7"), not the lowercase
// upstream alias. resolveModel() is exact-match — anything else returns null
// and the run crashes before the agent even starts.
const MODEL = args.model || 'MiniMax-M2.7';
const QUICK = !!args.quick;
const USER_ID = `overnight-${LABEL}`;
const NOW = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
// Artifact dir lives in-repo under docs/benchmarks/sweep-runs/ so a host
// reboot or a /tmp-clearing backup job doesn't take the live results.json
// + log + report.md down with it. Override with --artifact-dir to redirect.
const REPO_ROOT = path.resolve(__dirname, '../../..');
const ARTIFACT_DIR = args['artifact-dir']
  || path.join(REPO_ROOT, 'docs', 'benchmarks', 'sweep-runs', `${LABEL}-${NOW}`);
await fs.mkdir(ARTIFACT_DIR, { recursive: true });

/**
 * The matrix. Each entry generates `runs` builds.
 *
 * Prompts span complexity bands so we can see whether failures
 * cluster on long prompts or hit even the simplest cases.
 */
// Designed for ~4-6 hours of testing — wide coverage across complexity
// bands and scaffolds so the morning report can answer "is Codebase
// Auto viable for the platform" with statistical weight, not anecdote.
//
// Total runs: 5×8 + 4×8 + 4×6 + 3×6 + 2×4 = 40 + 32 + 24 + 18 + 8 = 122,
// roughly 5-7 hours at 2-3 min/run average (some stall, some succeed
// fast). Adjust scenario.runs to tune duration.
const MATRIX = [
  // Tier 1 — minimum-viable: should never fail.
  {
    name: 'tiny-counter',
    prompt: 'Build a centered counter with + and - buttons that updates a number. Update index.html.',
    scaffolds: ['scaffold-vanilla'],
    runs: 5,
  },
  {
    name: 'tiny-quote',
    prompt: 'Build a page that displays a single inspirational quote in big centered text on a dark background. Update index.html.',
    scaffolds: ['scaffold-vanilla'],
    runs: 5,
  },

  // Tier 2 — simple: hero + button + maybe text.
  {
    name: 'simple-landing',
    prompt: 'Build a landing page with a centered heading, a one-line subheading, and a primary CTA button. Update index.html.',
    scaffolds: ['scaffold-vanilla'],
    runs: 8,
  },
  {
    name: 'simple-coming-soon',
    prompt: 'Build a "coming soon" page with a logo placeholder, a tagline, an email signup input, and a submit button. Update index.html.',
    scaffolds: ['scaffold-vanilla'],
    runs: 5,
  },

  // Tier 3 — interactive: actual JS state.
  {
    name: 'todo-list-vanilla',
    prompt: 'Build a todo list app with add, toggle complete, delete, and a clear-completed link. Update index.html with the UI and add JS to script.js or inline.',
    scaffolds: ['scaffold-vanilla'],
    runs: 6,
  },
  {
    name: 'todo-list-react',
    prompt: 'Build a todo list with add, toggle complete, delete, and clear-completed. Modify the main App component.',
    scaffolds: ['scaffold-react'],
    runs: 4,
  },
  {
    name: 'counter-react',
    prompt: 'Build a counter with increment, decrement, reset, and a small history list of past counter values. Modify the main App component.',
    scaffolds: ['scaffold-react'],
    runs: 4,
  },

  // Tier 4 — multi-section.
  {
    name: 'portfolio',
    prompt: 'Build a personal portfolio page: hero with name and tagline, three project cards in a grid, a small about section, and contact links in the footer. Update index.html.',
    scaffolds: ['scaffold-vanilla'],
    runs: 6,
  },
  {
    name: 'next-hero',
    prompt: 'Build a dark-themed hero page with a big headline, a subtitle, and a primary CTA button styled with Tailwind. Modify app/page.tsx.',
    scaffolds: ['scaffold-next'],
    runs: 4,
  },
  {
    name: 'next-pricing',
    prompt: 'Build a pricing page with three tier cards side-by-side (Hobby, Pro, Enterprise) — name, price, three feature bullets, and a button per card. Modify app/page.tsx.',
    scaffolds: ['scaffold-next'],
    runs: 4,
  },

  // Tier 5 — actual real-world complexity. Highest stall risk.
  {
    name: 'saas-landing',
    prompt: 'Build a SaaS landing page with: sticky nav, hero with headline+subhead+CTA, three pricing cards side-by-side, a 6-item features grid, and a gradient CTA section at the bottom. Update index.html with all sections.',
    scaffolds: ['scaffold-vanilla'],
    runs: 6,
  },
  {
    name: 'dashboard',
    prompt: 'Build a small dashboard layout: sidebar nav (Home / Reports / Settings), a header bar with a search input, a 3-card stats row, and a placeholder content area. Update index.html.',
    scaffolds: ['scaffold-vanilla'],
    runs: 6,
  },
];

// --quick mode: one tiny scenario per scaffold, one run each. Designed
// to validate the harness + the new qaPassed metric in ~5-10 minutes
// instead of the full 5-7 hour matrix. Not statistically meaningful;
// use it for smoke and regression checks, not for viability claims.
const QUICK_MATRIX = [
  { name: 'tiny-counter',  prompt: MATRIX[0].prompt, scaffolds: ['scaffold-vanilla'], runs: 1 },
  { name: 'counter-react', prompt: MATRIX.find((s) => s.name === 'counter-react').prompt, scaffolds: ['scaffold-react'], runs: 1 },
  { name: 'next-hero',     prompt: MATRIX.find((s) => s.name === 'next-hero').prompt,     scaffolds: ['scaffold-next'],    runs: 1 },
];
if (QUICK) MATRIX.splice(0, MATRIX.length, ...QUICK_MATRIX);

// ENTRY_FILES per scaffold — the files we expect the model to modify
// for the page to actually look like the user's request. If none of
// these change, the model "wrote files but missed the actual page."
const ENTRY_FILES = {
  // scaffold-vanilla's real customization surface is the page module +
  // styles, not the HTML shell. The shell loads `src/pages/home.js`,
  // which is where build prompts actually land. Sweeping models on this
  // scaffold previously under-counted in-house NVFP4 because that
  // variant prefers editing the page module over the shell — both are
  // valid customizations and both produce working previews. Counting
  // either as "entry-touched" matches what a user would call shipping.
  'scaffold-vanilla': [
    'index.html',
    'src/pages/home.js',
    'src/pages/counter.js',
    'src/pages/about.js',
    'styles/app.css',
  ],
  'scaffold-react': ['src/App.tsx', 'src/App.jsx', 'src/main.tsx'],
  'scaffold-next': ['app/page.tsx', 'app/page.jsx', 'pages/index.tsx'],
};

// ─── Helpers ───────────────────────────────────────────────────────
function parseArgs(arr) {
  const out = {};
  for (let i = 0; i < arr.length; i++) {
    if (!arr[i].startsWith('--')) continue;
    const k = arr[i].slice(2);
    const v = arr[i + 1];
    if (v && !v.startsWith('--')) { out[k] = v; i++; } else out[k] = true;
  }
  return out;
}

function pct(n, total) { return total ? `${Math.round((n / total) * 100)}%` : '0%'; }

async function snapshotMtimes(projectDir) {
  // Walk the project dir and capture mtimes of every regular file,
  // skipping node_modules and dotfiles. We snapshot before the build
  // and again after — anything whose mtime changed is "model touched."
  const map = new Map();
  const walk = async (dir, rel = '') => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(full, r);
      else if (e.isFile()) {
        const st = await fs.stat(full);
        map.set(r, st.mtimeMs);
      }
    }
  };
  try { await walk(projectDir); } catch { /* missing dirs ignored */ }
  return map;
}

function diffMtimes(before, after) {
  const touched = [];
  for (const [path, mtime] of after.entries()) {
    const prev = before.get(path);
    if (prev === undefined || prev !== mtime) touched.push(path);
  }
  return touched;
}

// ─── Build runner ──────────────────────────────────────────────────
async function runOne(scenario, scaffold, runIndex) {
  const tag = `${scenario.name}-${scaffold.replace('scaffold-', '')}-r${runIndex + 1}`;
  console.log(`\n━━━ ${tag} ━━━`);

  const sessionId = `overnight-${Date.now()}-${runIndex}`;
  const project = await projectService.createProject(scenario.prompt, sessionId, USER_ID);
  const projectId = project.id;
  const projectDir = project.path;

  // Scaffold clone — also reconciles projectType.
  const scaffoldResult = await projectService.scaffoldProject({
    projectPath: projectDir,
    scaffoldId: scaffold,
    projectId,
  });
  const meta = JSON.parse(await fs.readFile(path.join(projectDir, '.codebase-metadata.json'), 'utf-8'));
  const projectType = meta.projectType || 'static';

  try {
    execSync('git init -q && git config user.name O && git config user.email o@o && git add -A && git commit -q -m init --allow-empty',
      { cwd: projectDir, stdio: 'ignore' });
  } catch { /* ignore */ }

  const beforeMtimes = await snapshotMtimes(projectDir);

  const resolved = resolveModel(MODEL);
  const session = {
    conversation: new ConversationManager({ contextWindow: getContextWindow(MODEL) }),
    userId: USER_ID, sessionId, projectId, projectDir,
    projectName: project.fullName, scaffoldId: scaffold, projectType,
    model: MODEL, provider: resolved.provider,
    state: 'idle', buildCount: 0, isFollowUp: false,
    originalPrompt: scenario.prompt, qaHistory: [], followUpHistory: [],
    buildLedger: [], chatHistory: [],
    abortController: null, wsClients: new Set(), wsClientsMeta: new Map(),
    tasks: [],
    // Harness flag — bench projects aren't registered with the preview
    // router on :3001, so server-side validation always 404s and tanks
    // QA for a bench-specific reason. BuildRepairLoop already short-
    // circuits to filesystem-level validation when this is set. Without
    // it the bench reports infra noise as model/scaffold failure.
    _harnessMode: true,
  };
  const events = [];
  const mockWs = {
    readyState: 1,
    send: (msg) => { try { events.push(JSON.parse(msg)); } catch { events.push({ raw: msg }); } },
  };

  const start = Date.now();
  let buildErr = null;
  try { await runBuildTurn(scenario.prompt, session, mockWs); }
  catch (err) { buildErr = err; }
  const elapsedMs = Date.now() - start;

  const afterMtimes = await snapshotMtimes(projectDir);
  const touched = diffMtimes(beforeMtimes, afterMtimes);
  const expectedEntries = ENTRY_FILES[scaffold] || [];
  const entryTouched = touched.some((t) => expectedEntries.includes(t));

  const completion = events.find((e) => e.type === 'completion');
  const done = events.find((e) => e.type === 'done');
  const summary = events.find((e) => e.type === 'build-governor-summary')?.payload
    || events.find((e) => e.type === 'build-governor-summary');
  const fileCreatedCount = events.filter((e) => e.type === 'file-created').length;
  const governorEvents = events.filter((e) => e.type === 'build-governor').map((e) => ({
    kind: e.kind, reason: e.reason, nudgeCount: e.nudgeCount,
  }));

  // QA gate — production parity. completionHandlers.js emits
  //   sendAll('done', { projectId, qaFailed: true })  ← validator-as-gate
  // when the post-build pipeline (npm run build + previewSmokeTest +
  // BuildRepairLoop) cannot produce a servable preview. The user-facing
  // workspace badge ("Build did not pass QA — preview unavailable")
  // reads exactly this signal. Without checking it here, the sweep used
  // to call "entry file's mtime changed" a pass and reported strong
  // numbers while half of real prod builds were flunking. Mirror prod.
  const qaFailedFlag = events.some((e) => e.type === 'done' && e.qaFailed === true);
  const qaFailedProgress = events.some(
    (e) => e.type === 'progress' && e.data === 'qa-failed',
  );
  // Green path: emitBuildCompletion's qaReady !== false branch fires a
  // 'completion' AND a plain 'done' (no qaFailed). Crashes/aborts emit
  // neither. So qaPassed iff we saw a completion event AND no
  // QA-failure markers AND the run didn't crash.
  const qaPassed = !!completion && !qaFailedFlag && !qaFailedProgress && !buildErr;

  const result = {
    tag,
    scenario: scenario.name,
    scaffold,
    runIndex,
    projectId,
    projectDir,
    elapsedSec: Math.round(elapsedMs / 1000),
    outcome: buildErr ? 'crashed' : (done?.reason || 'unknown'),
    error: buildErr?.message ?? null,
    fileCreatedEvents: fileCreatedCount,
    touchedFiles: touched,
    touchedCount: touched.length,
    entryTouched,
    expectedEntries,
    // Production parity signal — what the user actually sees.
    qaPassed,
    qaFailedReason: qaFailedFlag || qaFailedProgress
      ? (events.find((e) => e.type === 'progress' && e.data === 'qa-failed')?.message
          || 'qa-failed')
      : null,
    confidence: completion?.confidence ?? null,
    governorSummary: summary?.intervened !== undefined ? summary : null,
    governorEvents,
    governorEventCount: governorEvents.length,
  };

  console.log(
    `  qa=${qaPassed ? 'PASS' : 'fail'} outcome=${result.outcome} elapsed=${result.elapsedSec}s ` +
    `touched=${touched.length} entry-mod=${entryTouched} governor=${governorEvents.length}`,
  );
  return result;
}

// ─── Main loop ─────────────────────────────────────────────────────
const allResults = [];
const runStart = Date.now();
let totalRuns = 0;
for (const scenario of MATRIX) {
  for (const scaffold of scenario.scaffolds) {
    for (let r = 0; r < scenario.runs; r++) {
      totalRuns++;
    }
  }
}

console.log(`Overnight Codebase Auto test — ${totalRuns} runs planned`);
console.log(`Artifact dir: ${ARTIFACT_DIR}`);
console.log(`Model: ${MODEL}`);
console.log('');

let runIdx = 0;
for (const scenario of MATRIX) {
  for (const scaffold of scenario.scaffolds) {
    for (let r = 0; r < scenario.runs; r++) {
      runIdx++;
      console.log(`\n[${runIdx}/${totalRuns}] starting ${scenario.name} on ${scaffold} (run ${r + 1}/${scenario.runs})`);
      try {
        const result = await runOne(scenario, scaffold, r);
        allResults.push(result);
        // Snapshot every result as we go — if the script dies mid-run,
        // we still have everything completed so far.
        await fs.writeFile(
          path.join(ARTIFACT_DIR, 'results.json'),
          JSON.stringify(allResults, null, 2),
        );
      } catch (err) {
        console.error(`  RUNNER ERROR: ${err.message}`);
        allResults.push({
          tag: `${scenario.name}-${scaffold.replace('scaffold-', '')}-r${r + 1}`,
          scenario: scenario.name,
          scaffold,
          runIndex: r,
          outcome: 'runner-error',
          error: err.message,
        });
      }
    }
  }
}

const totalElapsedMin = Math.round((Date.now() - runStart) / 60_000);

// ─── Report ────────────────────────────────────────────────────────
const lines = [];
lines.push('# Overnight Codebase Auto viability report');
lines.push('');
lines.push(`- **Model:** ${MODEL} (Codebase Auto, in-house)`);
lines.push(`- **Total runs:** ${allResults.length}`);
lines.push(`- **Total elapsed:** ${totalElapsedMin} min`);
lines.push(`- **Artifacts:** \`${ARTIFACT_DIR}\``);
lines.push('');

lines.push('## What this measures');
lines.push('');
lines.push('Two pass rates are tracked side-by-side; they answer different questions.');
lines.push('');
lines.push('- **QA-passed** (production parity): the build cleared the same gate the');
lines.push('  workspace UI uses to enable the preview — validator + `npm run build` +');
lines.push('  previewSmokeTest + repair-loop all green. Match this number against shipped');
lines.push('  reality.');
lines.push('- **Entry-modified** (model signal): the scaffold\'s entry file (`index.html`,');
lines.push('  `app/page.tsx`, etc.) had its mtime change during the run. The model wrote');
lines.push('  *something* — not necessarily a build that runs.');
lines.push('');
lines.push('Past sweeps reported only entry-modified and looked artificially strong.');
lines.push('');

const completed = allResults.filter((r) => r.outcome === 'complete' || r.outcome?.startsWith('governor_'));
const aborted = allResults.filter((r) => r.outcome === 'aborted');
const errored = allResults.filter((r) => r.outcome === 'crashed' || r.outcome === 'runner-error');
const entryTouched = allResults.filter((r) => r.entryTouched);
const qaPassed = allResults.filter((r) => r.qaPassed);
const intervened = allResults.filter((r) => r.governorEventCount > 0);

lines.push('## Headline');
lines.push('');
lines.push('| metric | value |');
lines.push('|---|---|');
lines.push(`| total runs | ${allResults.length} |`);
lines.push(`| **QA-passed (production parity)** | **${qaPassed.length} (${pct(qaPassed.length, allResults.length)})** |`);
lines.push(`| entry file modified | ${entryTouched.length} (${pct(entryTouched.length, allResults.length)}) |`);
lines.push(`| completed (any reason) | ${completed.length} (${pct(completed.length, allResults.length)}) |`);
lines.push(`| aborted (idle / signal) | ${aborted.length} (${pct(aborted.length, allResults.length)}) |`);
lines.push(`| crashed | ${errored.length} (${pct(errored.length, allResults.length)}) |`);
lines.push(`| governor intervened | ${intervened.length} (${pct(intervened.length, allResults.length)}) |`);
const durations = allResults.filter((r) => r.elapsedSec).map((r) => r.elapsedSec).sort((a, b) => a - b);
if (durations.length) {
  const median = durations[Math.floor(durations.length / 2)];
  const p90 = durations[Math.floor(durations.length * 0.9)];
  const mean = Math.round(durations.reduce((a, b) => a + b, 0) / durations.length);
  lines.push(`| median duration | ${median}s |`);
  lines.push(`| mean duration | ${mean}s |`);
  lines.push(`| p90 duration | ${p90}s |`);
}
lines.push('');

// Per-scenario breakdown
lines.push('## By scenario × scaffold');
lines.push('');
const groupKey = (r) => `${r.scenario} / ${r.scaffold}`;
const groups = new Map();
for (const r of allResults) {
  const k = groupKey(r);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}
lines.push('| scenario / scaffold | runs | QA pass | entry modified | aborted | crashed | median (s) | governor avg |');
lines.push('|---|---|---|---|---|---|---|---|');
for (const [key, rs] of groups) {
  const q = rs.filter((r) => r.qaPassed).length;
  const e = rs.filter((r) => r.entryTouched).length;
  const a = rs.filter((r) => r.outcome === 'aborted').length;
  const cr = rs.filter((r) => r.outcome === 'crashed' || r.outcome === 'runner-error').length;
  const ds = rs.filter((r) => r.elapsedSec).map((r) => r.elapsedSec).sort((a, b) => a - b);
  const med = ds.length ? ds[Math.floor(ds.length / 2)] : '—';
  const govAvg = rs.length
    ? (rs.reduce((acc, r) => acc + (r.governorEventCount || 0), 0) / rs.length).toFixed(1)
    : '—';
  lines.push(`| ${key} | ${rs.length} | ${q} (${pct(q, rs.length)}) | ${e} | ${a} | ${cr} | ${med} | ${govAvg} |`);
}
lines.push('');

// Per-run table
lines.push('## Per-run rows');
lines.push('');
lines.push('| tag | QA | outcome | elapsed (s) | files | entry mod | gov | error |');
lines.push('|---|---|---|---|---|---|---|---|');
for (const r of allResults) {
  const qaCell = r.qaPassed ? '✓' : (r.qaFailedReason ? '✗ qa' : '✗');
  lines.push(
    `| ${r.tag} | ${qaCell} | ${r.outcome ?? '?'} | ${r.elapsedSec ?? '?'} | ${r.touchedCount ?? '?'} | ${r.entryTouched ? '✓' : '✗'} | ${r.governorEventCount ?? 0} | ${(r.error || '').slice(0, 60)} |`,
  );
}
lines.push('');

// Drift — entry-touched but QA-failed runs are exactly the gap that used
// to make the old metric look optimistic. Listing them makes the
// discrepancy easy to skim and points at the prompts/scaffolds where the
// model writes something but production rejects the result.
const drift = allResults.filter((r) => r.entryTouched && !r.qaPassed);
lines.push('## Drift (entry-modified but QA-failed)');
lines.push('');
if (drift.length === 0) {
  lines.push('_Entry-modified and QA-passed agree on every run — no drift._');
} else {
  lines.push(`${drift.length} runs (${pct(drift.length, allResults.length)}) wrote files but were rejected by the production QA gate. These are the cases the old sweep reported as wins.`);
  lines.push('');
  lines.push('| tag | outcome | files | qa reason | error |');
  lines.push('|---|---|---|---|---|');
  for (const r of drift) {
    lines.push(`| ${r.tag} | ${r.outcome ?? '?'} | ${r.touchedCount ?? '?'} | ${r.qaFailedReason ?? '—'} | ${(r.error || '').slice(0, 60)} |`);
  }
}
lines.push('');

// Outcome distribution
lines.push('## Outcomes seen');
lines.push('');
const outcomes = {};
for (const r of allResults) outcomes[r.outcome] = (outcomes[r.outcome] || 0) + 1;
for (const [k, v] of Object.entries(outcomes).sort(([, a], [, b]) => b - a)) {
  lines.push(`- \`${k}\` × ${v}`);
}
lines.push('');

// Governor reason distribution
lines.push('## Governor reasons (across all runs)');
lines.push('');
const reasonCounts = {};
for (const r of allResults) {
  for (const e of r.governorEvents || []) {
    const k = `${e.kind}:${e.reason}`;
    reasonCounts[k] = (reasonCounts[k] || 0) + 1;
  }
}
if (Object.keys(reasonCounts).length === 0) {
  lines.push('_No governor events fired in this run._');
} else {
  for (const [k, v] of Object.entries(reasonCounts).sort(([, a], [, b]) => b - a)) {
    lines.push(`- ${k} × ${v}`);
  }
}
lines.push('');

// Verdict — tied to QA-passed (production parity). Entry-modified stays
// in the body as a soft signal but the headline grade reflects what a
// user would actually see in the workspace, not what the model wrote.
lines.push('## Verdict');
lines.push('');
const qaRate = qaPassed.length / Math.max(allResults.length, 1);
const entryRate = entryTouched.length / Math.max(allResults.length, 1);
let viability = '—';
if (qaRate >= 0.9) viability = 'STRONG';
else if (qaRate >= 0.75) viability = 'GOOD';
else if (qaRate >= 0.6) viability = 'WORKABLE WITH HARNESS';
else if (qaRate >= 0.4) viability = 'WEAK';
else viability = 'NOT VIABLE';
lines.push(`**Codebase Auto viability:** ${viability} — ${pct(qaPassed.length, allResults.length)} of runs cleared the production QA gate.`);
lines.push('');
lines.push(`Entry file modified on ${pct(entryTouched.length, allResults.length)} of runs — the gap between this and the QA rate is the model writing code that the production pipeline rejects.`);
lines.push('');
lines.push(`**Harness coverage:** governor fired on ${pct(intervened.length, allResults.length)} of runs. ${
  intervened.length > 0
    ? `Most-cited reasons: ${Object.entries(reasonCounts).sort(([, a], [, b]) => b - a).slice(0, 3).map(([k, v]) => `${k}(${v})`).join(', ')}.`
    : ''
}`);
lines.push('');
lines.push(`Idle-timeout-style failures (\`aborted\`): ${aborted.length} of ${allResults.length} (${pct(aborted.length, allResults.length)}).`);
lines.push('');

const reportPath = path.join(ARTIFACT_DIR, 'report.md');
await fs.writeFile(reportPath, lines.join('\n'));
console.log(`\n✓ Report written: ${reportPath}`);
console.log(`✓ Raw results:    ${path.join(ARTIFACT_DIR, 'results.json')}`);
console.log('\n' + lines.slice(0, 30).join('\n'));
