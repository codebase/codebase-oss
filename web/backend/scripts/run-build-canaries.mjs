#!/usr/bin/env node
/**
 * Production build canary gate.
 *
 * Runs representative prompts through the existing real build -> preview
 * harness. The process exits nonzero when any canary fails or exceeds the
 * material regression threshold, making it suitable for pre-deploy CI.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  BUILD_CANARY_CASES,
  createBuildCanaryCommand,
  defaultBuildCanaryArtifactDir,
  selectBuildCanaryCases,
  summarizeBuildCanaryResults,
} from '../services/buildCanarySuite.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const singleRunScript = path.join(__dirname, 'test-build-preview-e2e.mjs');
const args = parseArgs(process.argv.slice(2));

if (args.list) {
  for (const canary of BUILD_CANARY_CASES) {
    console.log(`${canary.id}\t${canary.scaffold}\t${canary.prompt}`);
  }
  process.exit(0);
}

const cases = selectBuildCanaryCases({ only: args.only || process.env.BUILD_CANARY_CASES });
const backend = String(args.backend || process.env.BUILD_CANARY_BACKEND || 'http://127.0.0.1:3001').replace(/\/$/, '');
const model = args.model || process.env.BUILD_CANARY_MODEL || '';
const user = String(args.user || `build-canary-${Date.now()}`);
const artifactDir = args.artifactDir
  ? path.resolve(args.artifactDir)
  : defaultBuildCanaryArtifactDir(repoRoot, String(args.label || 'production-build-canaries'));
const baseline = await readBaseline(args.baseline || process.env.BUILD_CANARY_BASELINE);
const dryRun = Boolean(args['dry-run']);

await fs.mkdir(artifactDir, { recursive: true });

console.log('Production build canary gate');
console.log(`Cases:    ${cases.map((canary) => canary.id).join(', ')}`);
console.log(`Backend:  ${backend}`);
console.log(`Model:    ${model || '(harness default)'}`);
console.log(`Artifacts: ${artifactDir}`);
console.log('');

const results = [];
let index = 0;
for (const canary of cases) {
  index += 1;
  const childArgs = createBuildCanaryCommand({
    caseDef: canary,
    scriptPath: singleRunScript,
    backend,
    model,
    user,
    maxRepairAttempts: numberArg(args['max-repair-attempts'], 1),
    browserTimeoutMs: numberArg(args['browser-timeout-ms'], 20_000),
    skipBrowserSmoke: Boolean(args['skip-browser-smoke']),
  });
  const logPath = path.join(artifactDir, `${canary.id}.log`);
  console.log(`[${index}/${cases.length}] ${canary.id} (${canary.scaffold})`);

  if (dryRun) {
    const rendered = [process.execPath, ...childArgs].map(shellQuote).join(' ');
    console.log(`  ${rendered}`);
    results.push({ caseId: canary.id, ok: true, exitCode: 0, elapsedSec: 0, dryRun: true, logPath });
    continue;
  }

  const startedAt = Date.now();
  const result = await runChild({
    caseId: canary.id,
    args: childArgs,
    timeoutMs: canary.timeoutMin * 60_000,
    logPath,
  });
  result.elapsedSec = Math.round((Date.now() - startedAt) / 1000);
  result.scaffold = canary.scaffold;
  results.push(result);
  await fs.writeFile(path.join(artifactDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`  ${result.ok ? 'PASS' : 'FAIL'} exit=${result.exitCode ?? 'timeout'} elapsed=${result.elapsedSec}s`);
}

const summary = summarizeBuildCanaryResults(results, baseline);
await fs.writeFile(path.join(artifactDir, 'summary.json'), JSON.stringify({ summary, results }, null, 2));

console.log('');
console.log(`Summary: ${summary.ok ? 'PASS' : 'FAIL'}`);
for (const failure of summary.failures) {
  console.log(`- ${failure.caseId}: ${failure.reason}`);
}

if (!summary.ok) process.exit(1);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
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
  return out;
}

async function readBaseline(file) {
  if (!file) return {};
  const raw = await fs.readFile(path.resolve(file), 'utf-8');
  return JSON.parse(raw);
}

function numberArg(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function runChild({ caseId, args, timeoutMs, logPath }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: backendRoot,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let timedOut = false;
    const chunks = [];
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
    }, timeoutMs);

    const onChunk = (chunk, isErr = false) => {
      const text = chunk.toString();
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
      resolve({
        caseId,
        ok: !timedOut && code === 0,
        exitCode: code,
        signal,
        timedOut,
        logPath,
      });
    });
  });
}

function shellQuote(value) {
  const text = String(value);
  return /^[A-Za-z0-9_./:=,-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
}
