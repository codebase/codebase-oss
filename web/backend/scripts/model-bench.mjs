#!/usr/bin/env node
/**
 * In-house model build benchmark — ground-truth metrics for comparing models
 * (dsv4 vs MiniMax 2.7 vs MiMo …) on the same prompt suite, to size a
 * deployment. Switch the served model on the box, then run one pass per model;
 * each pass writes a tagged JSON. `--compare` tabulates all passes.
 *
 *   node scripts/model-bench.mjs --model d4f --provider codebase
 *   node scripts/model-bench.mjs --model MiniMax-M2.7 --provider codebase
 *   node scripts/model-bench.mjs --compare
 *
 * Reports per build: outcome (honest doneReason), files written (disk truth),
 * wall seconds, output tokens, and output tokens/sec (the throughput number
 * that matters for GPU sizing). Aggregate: build-success rate + medians.
 */
import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';
import pLimit from 'p-limit';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND = path.resolve(__dirname, '..');
const RESULTS_DIR = path.join(BACKEND, 'benchmark', 'data');
const dotenv = await import('dotenv');
for (const p of [path.resolve(BACKEND, '../.env.local'), path.resolve(BACKEND, '.env')]) {
  try { await fs.access(p); dotenv.config({ path: p }); break; } catch { /* next */ }
}

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes(k);

// Two difficulty suites, selected with `--suite easy|hard`.
// EASY = the original single-view/light-state apps qwen already won on.
// HARD = complex multi-view / heavy-state / multi-feature apps — the range that
// tells us where a weaker model degrades and d4f's reasoning starts to pay off.
// This is the missing data before we route web builds by model.
const EASY_PROMPTS = [
  'Build a landing page for a SaaS productivity app — bold hero with headline and CTA, a 3-column features section, customer logos, and a pricing section with 3 tiers.',
  'Build a personal portfolio site with a hero intro, an about section, a projects gallery of cards, and a contact form.',
  'Build a to-do list app where I can add tasks, mark them complete, delete them, and filter by all / active / done. Persist to localStorage.',
  'Build a recipe site: a homepage grid of recipe cards (image, title, cook time, difficulty) and a recipe detail view with ingredients and steps.',
  'Build an expense tracker: add an expense with amount and category, show a running total, a list of expenses, and a simple per-category breakdown.',
];

const HARD_PROMPTS = [
  'Build a Kanban project board: multiple columns (Backlog, In Progress, Done), cards you can create, edit inline, delete, and drag-and-drop between columns, per-card labels and due dates, a filter bar (by label and text search), and full persistence to localStorage so state survives reload.',
  'Build a multi-page admin dashboard for a store: a sidebar-navigated layout with Overview, Orders, Products, and Customers pages (client-side routing, real URLs), a sortable + filterable + paginated data table on each, an "add product" modal form with validation, and summary stat cards on Overview computed from the data.',
  'Build a personal finance app: multiple accounts, add/edit/delete transactions with category and date, a monthly budget per category with over-budget warnings, a dashboard with a spending-by-category breakdown and a month-over-month trend, month switching, and localStorage persistence across all of it.',
  'Build a multi-step checkout flow for a cart: a product grid with add-to-cart, a cart drawer with quantity editing and live totals, then a 3-step checkout wizard (shipping → payment → review) with per-step validation, the ability to go back without losing data, and an order-confirmation screen. Persist the cart to localStorage.',
  'Build a habit tracker: create habits with a target frequency, a calendar/heatmap grid showing completions per day, tap a day to toggle done, per-habit current-streak and longest-streak stats, a weekly completion chart, edit/delete habits, and localStorage persistence.',
];

const SUITE = (arg('--suite', 'easy') || 'easy').toLowerCase();
const PROMPTS = SUITE === 'hard' ? HARD_PROMPTS : EASY_PROMPTS;

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const slug = (s) => String(s).replace(/[^a-z0-9._-]+/gi, '_');

async function compare() {
  let files = [];
  try { files = (await fs.readdir(RESULTS_DIR)).filter((f) => f.startsWith('model-bench-') && f.endsWith('.json')); } catch { /* none */ }
  if (!files.length) { console.log('No model-bench-*.json results yet.'); return; }
  const rows = [];
  for (const f of files) {
    try {
      const r = JSON.parse(await fs.readFile(path.join(RESULTS_DIR, f), 'utf8'));
      rows.push(r);
    } catch { /* skip */ }
  }
  // Rank by success, then fastest end-to-end build (lower med build seconds).
  rows.sort((a, b) => (b.summary.successRate - a.summary.successRate) || (a.summary.medianSeconds - b.summary.medianSeconds));
  console.log('\n=== MODEL COMPARISON (best build-success, then fastest build) ===\n');
  console.log('model'.padEnd(22), 'success', 'render', 'buildSec', 'rawTok/s', 'effTok/s', 'files', 'builds', 'when');
  for (const r of rows) {
    const s = r.summary;
    // Back-compat: older result files used medianTokPerSec for the eff column.
    const raw = s.rawTokPerSec ?? '-';
    const eff = s.medianBuildTokPerSec ?? s.medianTokPerSec ?? '-';
    console.log(
      `${slug(r.model).slice(0, 21).padEnd(22)} ${String(Math.round(s.successRate * 100) + '%').padStart(6)}  ${String((s.renderedOk ?? '?') + '/' + s.builds).padStart(5)}  ${String(s.medianSeconds).padStart(7)}  ${String(raw).padStart(7)}  ${String(eff).padStart(7)}  ${String(s.medianFiles).padStart(5)}  ${String(s.builds).padStart(5)}  ${r.ranAt?.slice(0, 16) || ''}`,
    );
  }
  console.log('\n  rawTok/s = model decode speed (direct probe).  effTok/s = output ÷ build wall (mostly pipeline overhead, not the model).');
  console.log('');
}

async function run() {
  const MODEL = arg('--model');
  if (!MODEL) { console.error('Usage: --model <requestId> [--label dsv4] [--provider codebase] [--user <id>]   OR   --compare'); process.exit(2); }
  // --label names the RUN (what gets recorded/compared). Use it when you swap
  // the served weights on the box but keep the same endpoint model-id —
  // e.g. `--model d4f --label minimax2.7-inhouse`.
  const LABEL = arg('--label', SUITE === 'hard' ? `${MODEL}-hard` : MODEL);
  const USER = arg('--user', 'founder@example.com');

  const { projectService } = await import('../services/projectService.js');
  const { ConversationManager } = await import('../agent/conversationManager.js');
  const { resolveModel, getContextWindow, getProviderEndpoint } = await import('../providers/registry.js');
  const { runBuildTurn } = await import('../agent/nativeStreamProcessor.js');
  const { sessions } = await import('../agent/sessionManager.js');
  const { writeAgentsMd } = await import('../ws/agentsmd.js');

  const resolved = resolveModel(MODEL);
  const PROVIDER = arg('--provider', resolved?.provider || 'codebase');
  const endpoint = getProviderEndpoint(PROVIDER, MODEL);
  if (!endpoint) { console.error(`No endpoint for provider=${PROVIDER} model=${MODEL}`); process.exit(2); }
  const contextWindow = getContextWindow(MODEL) || 131072;
  const SCAFFOLD = arg('--scaffold', 'scaffold-vanilla');

  // Raw decode throughput — the honest "how fast is the model" number. The
  // per-build `outputTokens / wallSeconds` is NOT this: build wall-time is
  // dominated by QA, preview boot, glue, and tool round-trips, so it reads
  // ~5-15x slower than the model actually decodes. We measure decode speed
  // directly: fixed prompt, non-streaming, completion_tokens ÷ request time,
  // median of 3. Reported alongside build latency; never conflated with it.
  async function measureRawTokPerSec() {
    if (!endpoint.apiKey) return 0;
    const rates = [];
    for (let n = 0; n < 3; n++) {
      try {
        const t0 = Date.now();
        const res = await fetch(`${endpoint.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${endpoint.apiKey}`, 'Content-Type': 'application/json', 'User-Agent': 'model-bench' },
          body: JSON.stringify({
            model: MODEL, stream: false, max_tokens: 800, temperature: 0.3,
            messages: [{ role: 'user', content: `Write ~500 words of production JavaScript: a complete todo module with add/remove/toggle/filter and localStorage. Variation ${n}.` }],
          }),
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) continue;
        const json = await res.json();
        const ct = json?.usage?.completion_tokens || 0;
        const dt = (Date.now() - t0) / 1000;
        if (ct > 0 && dt > 0) rates.push(ct / dt);
      } catch { /* skip a failed probe */ }
    }
    return rates.length ? Math.round(median(rates)) : 0;
  }

  // emit-based sink (the BuildEventSink contract) — gets real (type, payload).
  function makeSink() {
    const s = { files: new Set(), outputTokens: 0, inputTokens: 0, sawCompletion: false, sawError: false, doneReason: null, previewHealthy: null };
    return {
      state: s,
      emit(type, p = {}) {
        if (type === 'file-created' || type === 'file-updated') s.files.add(p.fileName || p.path);
        // token-usage carries cumulative session._buildTokens — take the max seen.
        else if (type === 'token-usage') { s.outputTokens = Math.max(s.outputTokens, p.outputTokens || 0); s.inputTokens = Math.max(s.inputTokens, p.inputTokens || 0); }
        else if (type === 'completion') s.sawCompletion = true;          // success path marker
        else if (type === 'error') s.sawError = true;
        else if (type === 'preview-healthy') s.previewHealthy = true;     // real render signal
        else if (type === 'preview-smoke-failed' || type === 'preview-unhealthy') s.previewHealthy = false;
        else if (type === 'done') s.doneReason = p.reason || s.doneReason;
        return true;
      },
    };
  }

  // Concurrency: 1 (sequential) is the right default for a clean model
  // comparison — peak per-build throughput, no GPU contention. Higher values
  // (or --parallel = all-at-once) are a serving capacity stress test.
  const CONCURRENCY = Math.max(1, Number(arg('--concurrency', has('--parallel') ? PROMPTS.length : 1)) || 1);
  const PARALLEL = CONCURRENCY > 1;
  async function buildOne(prompt, i) {
    const sessionId = `bench-${MODEL.replace(/[^a-z0-9]/gi, '')}-${i}-${process.pid}`;
    let project;
    const t0 = Date.now();
    try {
      project = await projectService.createProject(prompt, sessionId, USER);
      const session = {
        conversation: new ConversationManager({ contextWindow }),
        userId: USER, sessionId, projectId: project.id, projectDir: project.path,
        scaffoldId: SCAFFOLD, projectType: 'static', provider: PROVIDER, model: MODEL,
        state: 'idle', abortController: null, lastActivity: Date.now(), wsClients: new Set(),
        originalPrompt: prompt, qaHistory: [], questionCount: 0, lastQuestion: null,
        followUpHistory: [], chatHistory: [], buildCount: 0, buildCompleted: false, appName: project.name,
      };
      sessions.set(sessionId, session);
      try { await writeAgentsMd(session); } catch { /* non-fatal */ }
      const sink = makeSink();
      await runBuildTurn(prompt, session, sink); // build queue (pLimit 5) governs real concurrency
      const seconds = Math.round((Date.now() - t0) / 1000);
      const st = sink.state;
      const outputTokens = st.outputTokens || session._buildTokens?.output || 0;
      const inputTokens = st.inputTokens || session._buildTokens?.input || 0;
      const files = st.files.size;
      // Outcome from emitted events: success fires 'completion'; failures fire
      // 'error'. Fall back to doneReason / file presence.
      let outcome;
      if (st.sawCompletion && files > 0) outcome = 'complete';
      else if (st.sawError) outcome = 'failed';
      else outcome = st.doneReason || (files > 0 ? 'incomplete' : 'no_output');
      const rendered = st.previewHealthy; // true / false / null(unknown) — real render signal
      // Effective build throughput (incl. all pipeline overhead) — kept for
      // reference but NOT model speed. Raw decode speed is measured separately.
      const buildTokPerSec = seconds > 0 ? Math.round(outputTokens / seconds) : 0;
      const rTag = rendered === true ? 'yes' : rendered === false ? 'NO' : '?';
      console.log(`[${i + 1}/${PROMPTS.length}] → ${outcome}  ${files}f  render=${rTag}  ${seconds}s wall  ${outputTokens}out  (${buildTokPerSec} eff-t/s)  →  https://codebase.design/preview/${project.id}/`);
      return { prompt: prompt.slice(0, 50), projectId: project.id, outcome, rendered, files, seconds, outputTokens, inputTokens, buildTokPerSec, preview: `https://codebase.design/preview/${project.id}/` };
    } catch (err) {
      console.log(`[${i + 1}/${PROMPTS.length}] → CRASHED: ${err?.message || err}`);
      return { prompt: prompt.slice(0, 50), projectId: project?.id || '?', outcome: 'crashed', files: 0, seconds: Math.round((Date.now() - t0) / 1000), outputTokens: 0, tokPerSec: 0, error: String(err?.message || err) };
    }
  }

  console.log(`\n=== model-bench — ${LABEL} (${PROVIDER}/${MODEL}) — suite=${SUITE} — ${PROMPTS.length} builds — concurrency=${CONCURRENCY} ===\n`);
  // Probe raw decode speed up front (idle GPU → truest number).
  const rawTokPerSec = await measureRawTokPerSec();
  console.log(`  raw decode speed: ${rawTokPerSec} tok/s (direct probe, non-streaming)\n`);
  const runStart = Date.now();
  const limit = pLimit(CONCURRENCY);
  const results = await Promise.all(PROMPTS.map((p, i) => limit(() => buildOne(p, i))));
  const runWallSeconds = Math.round((Date.now() - runStart) / 1000);

  const okRuns = results.filter((r) => r.outcome === 'complete');
  const summary = {
    builds: results.length,
    successes: okRuns.length,
    successRate: results.length ? okRuns.length / results.length : 0,
    medianSeconds: median(results.map((r) => r.seconds)),
    rawTokPerSec, // model decode speed — the honest "how fast is the model" number
    medianBuildTokPerSec: median(results.filter((r) => r.buildTokPerSec).map((r) => r.buildTokPerSec)), // effective, incl. pipeline overhead
    medianFiles: median(results.map((r) => r.files)),
    totalOutputTokens: results.reduce((a, r) => a + (r.outputTokens || 0), 0),
    renderedOk: results.filter((r) => r.rendered === true).length,
    runWallSeconds,
    concurrency: CONCURRENCY,
  };
  const record = { model: LABEL, requestModel: MODEL, provider: PROVIDER, scaffold: SCAFFOLD, suite: SUITE, ranAt: new Date(runStart).toISOString(), summary, results };
  await fs.mkdir(RESULTS_DIR, { recursive: true });
  const out = path.join(RESULTS_DIR, `model-bench-${slug(LABEL)}-${runStart}.json`);
  await fs.writeFile(out, JSON.stringify(record, null, 2));

  console.log(`\n=== SUMMARY  ${LABEL}  (${PROVIDER}/${MODEL}) (conc=${CONCURRENCY}) ===`);
  console.log(`  build success : ${okRuns.length}/${results.length} (${Math.round(summary.successRate * 100)}%)`);
  console.log(`  preview render: ${summary.renderedOk}/${results.length} healthy`);
  console.log(`  median build  : ${summary.medianSeconds}s  (end-to-end latency)  |  wall clock: ${runWallSeconds}s`);
  console.log(`  raw tok/s     : ${summary.rawTokPerSec}  (MODEL decode speed — the real one)`);
  console.log(`  eff tok/s     : ${summary.medianBuildTokPerSec}  (output ÷ build wall — dominated by QA/preview/tool overhead, NOT model speed)`);
  console.log(`  median files  : ${summary.medianFiles}`);
  console.log(`  saved → ${path.relative(BACKEND, out)}`);
  console.log(`\nRun the next model, then: node scripts/model-bench.mjs --compare`);
  process.exit(0);
}

if (has('--compare')) { await compare(); process.exit(0); }
await run();
