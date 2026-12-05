#!/usr/bin/env node
/**
 * Focused React scaffold model matrix E2E.
 *
 * Runs the existing real build -> preview -> browser QA harness once per
 * model against scaffold-react. This is intentionally thin: the single-run
 * harness owns project creation, builder execution, preview probing, browser
 * runtime checks, and repair attempts. This wrapper makes the GLM / Haiku /
 * in-house model regressions repeatable as one command.
 *
 * Usage:
 *   node scripts/test-react-scaffold-model-e2e.mjs
 *   node scripts/test-react-scaffold-model-e2e.mjs --models zai-glm-4.7,claude-haiku-4-5-20251001,MiniMax-M2.7
 *   node scripts/test-react-scaffold-model-e2e.mjs --prompt "Build a learning tracker with goals, streaks, and charts."
 *   node scripts/test-react-scaffold-model-e2e.mjs --runs 2 --max-repair-attempts 1
 */

import path from 'path';
import { promises as fs } from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const singleRunScript = path.join(__dirname, 'test-build-preview-e2e.mjs');

const args = parseArgs(process.argv.slice(2));

const DEFAULT_MODELS = [
  // GLM via Cerebras, the model family called out in local regressions.
  'zai-glm-4.7',
  // Direct Z.AI GLM, kept in the default so provider-specific behavior is covered.
  'glm-5.1',
  // Cheap Claude tier called out in the main-panel regression.
  'claude-haiku-4-5-20251001',
  // Codebase in-house default path.
  'MiniMax-M2.7',
];

const DEFAULT_PROMPT = [
  'Build a learning tracker app for a bootcamp cohort.',
  'It should have a dashboard with progress metrics, a searchable goal list,',
  'category filters, streak indicators, and a visible empty-state path.',
  'Use the React scaffold and modify the main App component.',
].join(' ');

const models = splitList(args.models || process.env.REACT_SCAFFOLD_E2E_MODELS || DEFAULT_MODELS.join(','));
const runs = positiveInt(args.runs, 1);
const prompt = String(args.prompt || DEFAULT_PROMPT);
const expectedIntent = String(args['expected-intent'] || prompt);
const backend = String(args.backend || 'http://127.0.0.1:3001').replace(/\/$/, '');
const browserTimeoutMs = positiveInt(args['browser-timeout-ms'], 20_000);
const maxRepairAttempts = nonNegativeInt(args['max-repair-attempts'], 1);
const timeoutMin = positiveInt(args['timeout-min'], 12);
const user = String(args.user || `react-model-e2e-${Date.now()}`);
const skipBrowserSmoke = Boolean(args['skip-browser-smoke']);
const label = sanitize(String(args.label || 'react-model-matrix'));
const now = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const artifactDir = path.resolve(repoRoot, 'output', 'react-scaffold-model-e2e', `${label}-${now}`);

await fs.mkdir(artifactDir, { recursive: true });

console.log('React scaffold model E2E');
console.log(`Models:   ${models.join(', ')}`);
console.log(`Runs:     ${runs} each`);
console.log(`Backend:  ${backend}`);
console.log(`Artifacts: ${artifactDir}`);
console.log('');

const results = [];
let index = 0;
const total = models.length * runs;

for (const model of models) {
  for (let run = 1; run <= runs; run += 1) {
    index += 1;
    const caseId = `${sanitize(model)}-r${run}`;
    console.log(`[${index}/${total}] ${model} run ${run}/${runs}`);

    const childArgs = [
      singleRunScript,
      '--model', model,
      '--scaffold', 'scaffold-react',
      '--prompt', prompt,
      '--expected-intent', expectedIntent,
      '--backend', backend,
      '--user', user,
      '--browser-timeout-ms', String(browserTimeoutMs),
      '--max-repair-attempts', String(maxRepairAttempts),
    ];
    if (skipBrowserSmoke) childArgs.push('--skip-browser-smoke');

    const startedAt = Date.now();
    const result = await runChild({
      caseId,
      args: childArgs,
      timeoutMs: timeoutMin * 60_000,
      logPath: path.join(artifactDir, `${caseId}.log`),
    });
    result.model = model;
    result.run = run;
    result.elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    results.push(result);
    await fs.writeFile(path.join(artifactDir, 'results.json'), JSON.stringify(results, null, 2));

    console.log(`  ${result.ok ? 'PASS' : 'FAIL'} exit=${result.exitCode ?? 'timeout'} elapsed=${result.elapsedSec}s`);
    if (!result.ok && result.summary) {
      console.log(`  ${result.summary}`);
    }
  }
}

const reportPath = path.join(artifactDir, 'report.md');
await fs.writeFile(reportPath, buildReport({ results, prompt, expectedIntent, backend, artifactDir }));

const failed = results.filter((result) => !result.ok);
console.log('');
console.log(`Report: ${reportPath}`);
console.log(`Result: ${failed.length === 0 ? 'all model runs passed' : `${failed.length}/${results.length} failed`}`);

if (failed.length > 0) process.exit(1);

function parseArgs(argv) {
  const out = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq >= 0) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = true;
    }
  }
  out._ = positionals;
  return out;
}

function splitList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function nonNegativeInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function sanitize(value) {
  return String(value || 'case')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'case';
}

function runChild({ caseId, args, timeoutMs, logPath }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: backendRoot,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let timedOut = false;
    let output = '';
    const chunks = [];
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
    }, timeoutMs);

    const onChunk = (chunk, isErr = false) => {
      const text = chunk.toString();
      output += text;
      chunks.push(text);
      const prefix = isErr ? `[${caseId} stderr] ` : `[${caseId}] `;
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) console.log(prefix + line);
      }
    };

    child.stdout.on('data', (chunk) => onChunk(chunk, false));
    child.stderr.on('data', (chunk) => onChunk(chunk, true));

    child.on('close', async (code, signal) => {
      clearTimeout(timer);
      await fs.writeFile(logPath, chunks.join('')).catch(() => {});
      const ok = !timedOut && code === 0;
      resolve({
        caseId,
        ok,
        exitCode: code,
        signal,
        timedOut,
        logPath,
        summary: summarizeFailure(output),
      });
    });
  });
}

function summarizeFailure(output) {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const interesting = lines.filter((line) => (
    /FAIL|BAD|BUILD ERROR|REPAIR ERROR|Preview:|browser runtime smoke failed|failure\(s\)|FATAL/i.test(line)
  ));
  return (interesting.at(-1) || lines.at(-1) || '').slice(0, 240);
}

function buildReport({ results, prompt, expectedIntent, backend, artifactDir }) {
  const failed = results.filter((r) => !r.ok);
  const lines = [];
  lines.push('# React Scaffold Model E2E Report');
  lines.push('');
  lines.push(`- Backend: \`${backend}\``);
  lines.push(`- Prompt: ${prompt}`);
  if (expectedIntent !== prompt) lines.push(`- Expected intent: ${expectedIntent}`);
  lines.push(`- Artifacts: \`${artifactDir}\``);
  lines.push(`- Result: ${failed.length === 0 ? 'PASS' : `FAIL (${failed.length}/${results.length})`}`);
  lines.push('');
  lines.push('| model | run | result | elapsed | log |');
  lines.push('|---|---:|---|---:|---|');
  for (const result of results) {
    lines.push(`| ${result.model} | ${result.run} | ${result.ok ? 'PASS' : 'FAIL'} | ${result.elapsedSec}s | ${path.basename(result.logPath)} |`);
  }
  if (failed.length > 0) {
    lines.push('');
    lines.push('## Failures');
    lines.push('');
    for (const result of failed) {
      lines.push(`- ${result.model} run ${result.run}: ${result.summary || 'see log'} (${path.basename(result.logPath)})`);
    }
  }
  lines.push('');
  return lines.join('\n');
}
