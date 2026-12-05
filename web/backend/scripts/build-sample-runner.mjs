#!/usr/bin/env node
/**
 * Batch build-sample orchestrator for the launch gate:
 *   "Build success rate >= 95% across all supported models on a
 *    100-build sample" (.settings/features/feature-workspace-build.md).
 *
 * Spawns scripts/test-build-preview-e2e.mjs once per planned build
 * (model × canary case × iteration), enforces the case timeout
 * (+25% slack) as a hard kill, and appends one JSON line per build to
 * a .jsonl results file.
 *
 * Usage:
 *   node scripts/build-sample-runner.mjs --dry-run --sample 12
 *   node scripts/build-sample-runner.mjs --models deepseek-v4-flash,zai-glm-4.7 --sample 100
 *   node scripts/build-sample-runner.mjs --resume output/build-sample-<ts>.jsonl
 *   node scripts/build-sample-runner.mjs --aggregate output/build-sample-<ts>.jsonl
 *
 * Exit codes: 0 gate pass, 1 gate fail, 2 fatal setup, 130 interrupted.
 */

import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { selectBuildCanaryCases, createBuildCanaryCommand } from '../services/buildCanarySuite.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '..');
const E2E_SCRIPT = path.join(__dirname, 'test-build-preview-e2e.mjs');
const TIMEOUT_SLACK = 1.25;
const FAILURE_TAIL_LINES = 40;

export const SUCCESS_RATE_GATE_PCT = 95;

// ─── Pure helpers (unit-tested in tests/buildSampleRunner.test.ts) ───

export function hashPrompt(prompt) {
  return crypto.createHash('sha256').update(String(prompt)).digest('hex').slice(0, 12);
}

export function classifyOutcome(exitCode, timedOut) {
  if (timedOut) return 'timeout';
  if (exitCode === 0) return 'success';
  if (exitCode === 1) return 'failed';
  return 'fatal';
}

/**
 * Plan the build matrix. With `repeat`, total = models × cases × repeat;
 * otherwise `sample` builds are distributed round-robin across the
 * model×case combos so counts per combo differ by at most one.
 *
 * Models cycle fastest: the gate is "across all supported models", so a
 * sample smaller than the full matrix must still spread builds over every
 * model evenly before repeating any (model, case) combo.
 */
export function planSampleMatrix({ models, cases, sample = 100, repeat = null } = {}) {
  const modelList = (models || []).filter(Boolean);
  const caseList = (cases || []).filter(Boolean);
  if (modelList.length === 0) throw new Error('planSampleMatrix: at least one model required');
  if (caseList.length === 0) throw new Error('planSampleMatrix: at least one case required');
  const comboCount = modelList.length * caseList.length;
  const total = repeat != null
    ? comboCount * Math.max(1, Math.floor(Number(repeat)))
    : Math.max(1, Math.floor(Number(sample)));
  const plan = [];
  for (let i = 0; i < total; i += 1) {
    const model = modelList[i % modelList.length];
    const caseDef = caseList[Math.floor(i / modelList.length) % caseList.length];
    plan.push({
      index: i + 1,
      model,
      caseId: caseDef.id,
      scaffoldId: caseDef.scaffold,
      prompt: caseDef.prompt,
      expectedIntent: caseDef.expectedIntent,
      timeoutMin: caseDef.timeoutMin,
      iteration: Math.floor(i / comboCount) + 1,
      promptHash: hashPrompt(caseDef.prompt),
    });
  }
  return plan;
}

export function parseJsonlRecords(text) {
  const records = [];
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const record = JSON.parse(trimmed);
      if (record && typeof record === 'object' && record.model && record.caseId) records.push(record);
    } catch { /* skip corrupt line (e.g. truncated by a hard kill) */ }
  }
  return records;
}

function tupleKey(item) {
  return `${item.model}|${item.caseId}|${item.iteration ?? 1}`;
}

/** Drop plan entries whose (model, caseId, iteration) already have a recorded line. */
export function filterResumedPlan(plan, records) {
  const completed = new Set((records || []).map(tupleKey));
  return (plan || []).filter((item) => !completed.has(tupleKey(item)));
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

export function aggregateBuildSample(records) {
  const list = records || [];
  const byOutcome = {};
  const perModel = {};
  const perScaffold = {};
  const durations = {};
  let successes = 0;
  const bump = (table, key, ok) => {
    const row = table[key] || (table[key] = { total: 0, successes: 0 });
    row.total += 1;
    if (ok) row.successes += 1;
  };
  for (const record of list) {
    const outcome = record.outcome || 'unknown';
    byOutcome[outcome] = (byOutcome[outcome] || 0) + 1;
    const ok = outcome === 'success';
    if (ok) successes += 1;
    bump(perModel, record.model || 'unknown', ok);
    bump(perScaffold, record.scaffoldId || 'unknown', ok);
    if (Number.isFinite(record.durationMs)) {
      (durations[record.scaffoldId || 'unknown'] ||= []).push(record.durationMs);
    }
  }
  for (const table of [perModel, perScaffold]) {
    for (const row of Object.values(table)) {
      row.successRatePct = row.total > 0 ? (row.successes / row.total) * 100 : 0;
    }
  }
  const durationByScaffold = {};
  for (const [scaffold, values] of Object.entries(durations)) {
    const sorted = [...values].sort((a, b) => a - b);
    durationByScaffold[scaffold] = { p50Ms: percentile(sorted, 50), p95Ms: percentile(sorted, 95) };
  }
  const total = list.length;
  const successRatePct = total > 0 ? (successes / total) * 100 : 0;
  return {
    total,
    successes,
    successRatePct,
    gate: { thresholdPct: SUCCESS_RATE_GATE_PCT, pass: total > 0 && successRatePct >= SUCCESS_RATE_GATE_PCT },
    byOutcome,
    perModel,
    perScaffold,
    durationByScaffold,
  };
}

// ─── CLI plumbing ────────────────────────────────────────────────────

function parseArgs(arr) {
  const out = {};
  for (let i = 0; i < arr.length; i += 1) {
    const a = arr[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const next = arr[i + 1];
    if (next && !next.startsWith('--')) { out[k] = next; i += 1; }
    else out[k] = true;
  }
  return out;
}

async function resolveModelList(spec) {
  // Registry availability depends on env keys — load .env.local first
  // (same file the e2e harness and PM2 use), then import lazily so unit
  // tests importing this module never touch the registry.
  dotenv.config({ path: path.resolve(BACKEND_ROOT, '..', '.env.local') });
  const registry = await import('../providers/registry.js');
  if (spec && spec !== true && spec !== 'all') {
    return String(spec).split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (spec === 'all') {
    return registry.getAllModels({ includeUnavailable: true }).map((m) => m.id);
  }
  // Curated launch set: every visible model whose provider key is
  // configured, anchored by the default model.
  const ids = registry.getAllModels().map((m) => m.id);
  if (!ids.includes(registry.DEFAULT_MODEL)) ids.unshift(registry.DEFAULT_MODEL);
  return ids.length > 0 ? ids : [registry.DEFAULT_MODEL];
}

function runBuild(item, { backend, user, skipBrowserSmoke }) {
  return new Promise((resolve) => {
    const argv = createBuildCanaryCommand({
      caseDef: { scaffold: item.scaffoldId, prompt: item.prompt, expectedIntent: item.expectedIntent },
      scriptPath: E2E_SCRIPT,
      backend,
      model: item.model,
      user,
      skipBrowserSmoke,
    });
    const startedAt = Date.now();
    const tail = [];
    let timedOut = false;
    const child = spawn(process.execPath, argv, { cwd: BACKEND_ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const onData = (buf) => {
      for (const line of buf.toString().split('\n')) {
        tail.push(line);
        if (tail.length > FAILURE_TAIL_LINES * 3) tail.shift();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, item.timeoutMin * 60_000 * TIMEOUT_SLACK);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code,
        timedOut,
        durationMs: Date.now() - startedAt,
        failureTail: tail.filter((l) => l.trim()).slice(-FAILURE_TAIL_LINES).join('\n'),
      });
    });
  });
}

function formatRate(row) {
  return `${String(row.successes).padStart(4)}/${String(row.total).padEnd(4)} ${row.successRatePct.toFixed(1)}%`;
}

function printAggregate(aggregate, { partial = false } = {}) {
  console.log('');
  console.log(`═══ ${partial ? 'partial ' : ''}build sample aggregate ═══`);
  const outcomes = Object.entries(aggregate.byOutcome).map(([k, v]) => `${k}=${v}`).join(', ');
  console.log(`Builds:   ${aggregate.total} (${outcomes || 'none'})`);
  console.log(`Success:  ${aggregate.successRatePct.toFixed(1)}% — gate >=${aggregate.gate.thresholdPct}%: ${aggregate.gate.pass ? 'PASS' : 'FAIL'}`);
  console.log('Per model:');
  for (const [model, row] of Object.entries(aggregate.perModel)) {
    console.log(`  ${model.padEnd(32)} ${formatRate(row)}`);
  }
  console.log('Per scaffold:');
  for (const [scaffold, row] of Object.entries(aggregate.perScaffold)) {
    console.log(`  ${scaffold.padEnd(32)} ${formatRate(row)}`);
  }
  console.log('Duration P50/P95 per scaffold:');
  for (const [scaffold, row] of Object.entries(aggregate.durationByScaffold)) {
    console.log(`  ${scaffold.padEnd(32)} ${(row.p50Ms / 1000).toFixed(1)}s / ${(row.p95Ms / 1000).toFixed(1)}s`);
  }
}

function writeSummary(jsonlPath, aggregate) {
  const summaryPath = jsonlPath.replace(/\.jsonl$/, '') + '.summary.json';
  writeFileSync(summaryPath, JSON.stringify({ generatedAt: new Date().toISOString(), source: jsonlPath, ...aggregate }, null, 2));
  console.log(`Summary:  ${summaryPath}`);
  return summaryPath;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.aggregate) {
    const jsonlPath = path.resolve(String(args.aggregate));
    if (!existsSync(jsonlPath)) { console.error(`FATAL: no such results file: ${jsonlPath}`); process.exit(2); }
    const aggregate = aggregateBuildSample(parseJsonlRecords(readFileSync(jsonlPath, 'utf-8')));
    printAggregate(aggregate);
    writeSummary(jsonlPath, aggregate);
    process.exit(aggregate.gate.pass ? 0 : 1);
  }

  let cases;
  try {
    cases = selectBuildCanaryCases({ only: typeof args.cases === 'string' ? args.cases : undefined });
  } catch (err) {
    console.error(`FATAL: ${err.message}`);
    process.exit(2);
  }
  const models = await resolveModelList(args.models);
  const sample = Number(args.sample || 100);
  const repeat = typeof args.repeat === 'string' ? Number(args.repeat) : null;
  let plan = planSampleMatrix({ models, cases, sample, repeat });

  const resumePath = typeof args.resume === 'string' ? path.resolve(args.resume) : null;
  const resumedRecords = resumePath && existsSync(resumePath)
    ? parseJsonlRecords(readFileSync(resumePath, 'utf-8'))
    : [];
  if (resumePath) plan = filterResumedPlan(plan, resumedRecords);

  console.log('═══ build-sample-runner ═══');
  console.log(`Models:   ${models.join(', ')}`);
  console.log(`Cases:    ${cases.map((c) => c.id).join(', ')}`);
  console.log(`Builds:   ${plan.length} planned${resumedRecords.length ? ` (${resumedRecords.length} resumed from ${resumePath})` : ''}`);

  if (args['dry-run']) {
    for (const item of plan) {
      console.log(`  #${String(item.index).padStart(3)} ${item.model.padEnd(28)} ${item.caseId.padEnd(20)} iter=${item.iteration} timeout=${item.timeoutMin}m prompt=${item.promptHash}`);
    }
    console.log('Dry run — nothing executed.');
    process.exit(0);
  }

  const backend = (args.backend || 'http://127.0.0.1:3001').replace(/\/$/, '');
  const user = args.user || 'build-sample';
  const concurrency = Math.min(3, Math.max(1, Number(args.concurrency || 1)));
  const skipBrowserSmoke = Boolean(args['skip-browser-smoke']);
  const defaultOut = path.join(BACKEND_ROOT, 'output', `build-sample-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
  const outPath = typeof args.out === 'string' ? path.resolve(args.out) : (resumePath || defaultOut);
  mkdirSync(path.dirname(outPath), { recursive: true });
  console.log(`Backend:  ${backend}`);
  console.log(`Output:   ${outPath} (concurrency=${concurrency})`);
  console.log('');

  let interrupted = false;
  process.on('SIGINT', () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.log('\nSIGINT — no new builds will start; waiting for in-flight builds to record. Press again to force quit.');
  });

  const records = [...resumedRecords];
  let cursor = 0;
  let done = 0;
  const worker = async () => {
    while (!interrupted && cursor < plan.length) {
      const item = plan[cursor];
      cursor += 1;
      const result = await runBuild(item, { backend, user, skipBrowserSmoke });
      const outcome = classifyOutcome(result.exitCode, result.timedOut);
      const record = {
        ts: new Date().toISOString(),
        model: item.model,
        scaffoldId: item.scaffoldId,
        caseId: item.caseId,
        iteration: item.iteration,
        promptHash: item.promptHash,
        exitCode: result.exitCode,
        outcome,
        durationMs: result.durationMs,
        ...(outcome !== 'success' ? { failureTail: result.failureTail } : {}),
      };
      appendFileSync(outPath, `${JSON.stringify(record)}\n`);
      records.push(record);
      done += 1;
      console.log(`[${done}/${plan.length}] ${item.model} × ${item.caseId}#${item.iteration} → ${outcome} in ${(result.durationMs / 1000).toFixed(1)}s`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  const aggregate = aggregateBuildSample(records);
  printAggregate(aggregate, { partial: interrupted });
  writeSummary(outPath, aggregate);
  process.exit(interrupted ? 130 : (aggregate.gate.pass ? 0 : 1));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  await main();
}
