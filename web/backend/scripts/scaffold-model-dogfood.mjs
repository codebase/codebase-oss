#!/usr/bin/env node
/**
 * Production-shaped scaffold × model dogfood matrix.
 *
 * This runner uses the public v1 build API, explicit scaffold selection, the
 * real queue, real provider clients, preview boot, and browser runtime QA. It
 * keeps generated projects so every result has a shareable preview.
 *
 * Required:
 *   CODEBASE_DOGFOOD_API_KEY=<temporary admin key>
 *
 * Examples:
 *   node scripts/scaffold-model-dogfood.mjs
 *   node scripts/scaffold-model-dogfood.mjs --models d4f,q27fp8 --concurrency 2
 *   node scripts/scaffold-model-dogfood.mjs --models MiniMax-M3,glm-5.2,kimi-k3 \
 *     --scaffolds scaffold-react
 */

import path from 'path';
import { promises as fs } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { SCAFFOLD_DOGFOOD_CASES, dogfoodCaseFor } from './scaffold-dogfood-cases.mjs';
import { scaffoldIdsOnDisk } from '../agent/scaffoldManifest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const scaffoldingRoot = path.join(repoRoot, 'web', 'scaffolding');

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const current = argv[i];
    if (!current.startsWith('--')) continue;
    const eq = current.indexOf('=');
    if (eq !== -1) {
      out[current.slice(2, eq)] = current.slice(eq + 1);
      continue;
    }
    const key = current.slice(2);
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

export function createDogfoodHeaders(apiKey) {
  return {
    'x-api-key': apiKey,
    'x-codebase-qa': 'true',
  };
}

function splitList(value) {
  return String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
}

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function sanitize(value) {
  return String(value || 'run')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100) || 'run';
}

export async function discoverScaffolds(root = scaffoldingRoot) {
  // Routing ids, with preset bases expanded to their presets.
  return scaffoldIdsOnDisk(root).filter((id) => dogfoodCaseFor(id));
}

function totalTokenUsage(events) {
  const usage = events.filter((event) => event.type === 'token-usage');
  return usage.reduce((total, event) => ({
    inputTokens: total.inputTokens + (Number(event.inputTokens) || 0),
    outputTokens: total.outputTokens + (Number(event.outputTokens) || 0),
    cachedInputTokens: total.cachedInputTokens + (Number(event.cachedInputTokens) || 0),
  }), { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 });
}

export function summarizeEvents(events) {
  const usage = totalTokenUsage(events);
  const completion = [...events].reverse().find((event) => event.type === 'completion') || null;
  const done = [...events].reverse().find((event) => event.type === 'done') || null;
  const terminalError = [...events].reverse().find((event) => /error|failed/i.test(event.type || '')) || null;
  return {
    ...usage,
    toolCalls: events.filter((event) => event.type === 'tool-executing').length,
    governorInterventions: events.filter((event) => event.type === 'build-governor').length,
    confidence: Number(completion?.confidence || 0),
    doneReason: done?.reason || null,
    terminalError: terminalError?.message || terminalError?.error || null,
  };
}

function parseSse(text) {
  const events = [];
  for (const block of String(text || '').split(/\n\n+/)) {
    const eventType = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();
    const data = block.match(/^data:\s*(.+)$/m)?.[1];
    if (!data) continue;
    try {
      const parsed = JSON.parse(data);
      events.push({ ...(eventType ? { type: eventType } : {}), ...parsed });
    } catch {
      // A malformed event is evidence, but should not crash the whole matrix.
      events.push({ type: eventType || 'malformed-sse', raw: data.slice(0, 500) });
    }
  }
  return events;
}

async function collectReplayEvents(url, headers, waitMs = 1_500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), waitMs);
  let text = '';
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok || !response.body) return [];
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error?.name !== 'AbortError') throw error;
  } finally {
    clearTimeout(timer);
  }
  return parseSse(text);
}

export function isTransientHttpStatus(status) {
  return [429, 502, 503, 504].includes(Number(status));
}

async function fetchJson(url, options = {}, { retries = 0, retryDelayMs = 1_000 } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      lastError = error;
      if (attempt === retries) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      continue;
    }

    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 1_000) }; }
    if (response.ok) return body;

    const detail = body?.error_description || body?.error || body?.raw || response.statusText;
    lastError = new Error(`HTTP ${response.status}: ${detail}`);
    if (!isTransientHttpStatus(response.status) || attempt === retries) throw lastError;
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }
  throw lastError;
}

async function pollBuild({ baseUrl, sessionId, headers, timeoutMs, pollMs }) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < timeoutMs) {
    last = await fetchJson(
      `${baseUrl}/api/v1/builds/${sessionId}/status`,
      { headers },
      { retries: 4, retryDelayMs: 1_500 },
    );
    if (['completed', 'failed', 'cancelled'].includes(last.status)) return last;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error(`build timed out after ${Math.round(timeoutMs / 60_000)} minutes (last status ${last?.status || 'unknown'})`);
}

export function isPreviewStartingHtml(text) {
  return /<title>\s*Starting preview/i.test(text)
    || /Spinning up your preview/i.test(text);
}

async function previewHttpCheck(previewUrl, timeoutMs = 120_000, pollMs = 3_000) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(previewUrl, {
        signal: AbortSignal.timeout(45_000),
        redirect: 'follow',
      });
      const text = await response.text();
      const starting = isPreviewStartingHtml(text);
      last = {
        ok: response.ok
          && /<!doctype|<html/i.test(text)
          && text.length >= 200
          && !starting,
        status: response.status,
        bytes: Buffer.byteLength(text),
        title: text.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() || null,
        starting,
      };
      if (last.ok) return last;
    } catch (error) {
      last = {
        ok: false,
        status: null,
        bytes: 0,
        title: null,
        starting: true,
        error: String(error?.message || error),
      };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return {
    ...(last || {
      status: null,
      bytes: 0,
      title: null,
      starting: true,
    }),
    ok: false,
    timedOut: true,
  };
}

async function browserCheck(previewUrl, expectedIntent, enabled) {
  if (!enabled) return { ok: null, reason: 'skipped' };
  const { smokePreviewInBrowser } = await import('../agent/previewSmokeTest.js');
  return smokePreviewInBrowser({
    url: previewUrl,
    expectedIntent,
    timeoutMs: 30_000,
  });
}

function phaseDuration(timeline, phase) {
  return (timeline || [])
    .filter((entry) => entry.phase === phase)
    .reduce((sum, entry) => sum + Number(entry.durationMs || 0), 0);
}

async function runCase({
  baseUrl,
  headers,
  model,
  scaffold,
  timeoutMs,
  pollMs,
  browser,
  keepPreviews,
}) {
  const dogfood = dogfoodCaseFor(scaffold);
  const startedAt = Date.now();
  const result = {
    model,
    scaffold,
    caseName: dogfood.name,
    prompt: dogfood.prompt,
    startedAt: new Date(startedAt).toISOString(),
  };

  try {
    const accepted = await fetchJson(`${baseUrl}/api/v1/builds`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: dogfood.prompt, model, scaffold }),
    });
    result.sessionId = accepted.sessionId;
    result.projectId = accepted.projectId;
    result.acceptedModel = accepted.model;

    const terminal = await pollBuild({
      baseUrl,
      sessionId: accepted.sessionId,
      headers,
      timeoutMs,
      pollMs,
    });
    result.status = terminal.status;
    result.filesCreated = terminal.filesCreated || [];
    result.timeline = terminal.timeline || [];
    result.error = terminal.error || null;

    const events = await collectReplayEvents(
      `${baseUrl}/api/v1/builds/${accepted.sessionId}/events`,
      headers,
    );
    result.eventSummary = summarizeEvents(events);

    if (terminal.status === 'completed') {
      const preview = await fetchJson(`${baseUrl}/api/v1/builds/${accepted.sessionId}/preview`, {
        method: 'POST',
        headers,
      }, { retries: 4, retryDelayMs: 1_500 });
      result.previewReady = !!preview.ok;
      result.previewReason = preview.reason || null;
      result.previewUrl = preview.ok
        ? new URL(`${preview.previewPath.replace(/\/?$/, '/')}`, `${baseUrl}/`).toString()
        : null;

      if (result.previewUrl) {
        result.http = await previewHttpCheck(result.previewUrl);
        result.browser = await browserCheck(result.previewUrl, dogfood.prompt, browser);
      }
    }
  } catch (error) {
    result.status = result.status || 'harness-error';
    result.error = String(error?.message || error);
  } finally {
    if (result.sessionId && !keepPreviews) {
      try {
        await fetchJson(`${baseUrl}/api/v1/builds/${result.sessionId}/preview`, {
          method: 'DELETE',
          headers,
        }, { retries: 4, retryDelayMs: 1_500 });
        result.previewReleased = true;
      } catch (error) {
        result.previewReleased = false;
        result.previewReleaseError = String(error?.message || error);
      }
    }
  }

  result.elapsedMs = Date.now() - startedAt;
  result.modelStreamMs = phaseDuration(result.timeline, 'model-stream');
  result.validationMs = phaseDuration(result.timeline, 'validation');
  result.dependenciesMs = phaseDuration(result.timeline, 'dependencies');
  result.pass = result.status === 'completed'
    && result.previewReady === true
    && result.http?.ok === true
    && (result.browser?.ok === true || result.browser?.ok === null);
  return result;
}

async function runPool(jobs, concurrency, worker) {
  const queue = [...jobs];
  const results = [];
  const runners = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (queue.length > 0) {
      const job = queue.shift();
      if (!job) return;
      results.push(await worker(job));
    }
  });
  await Promise.all(runners);
  return results;
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export function buildMarkdownReport(record) {
  const lines = [
    '# Scaffold × Model Dogfood',
    '',
    `- Started: ${record.startedAt}`,
    `- Base URL: \`${record.baseUrl}\``,
    `- Models: ${record.models.map((model) => `\`${model}\``).join(', ')}`,
    `- Scaffolds: ${record.scaffolds.length}`,
    `- Browser smoke: ${record.browser ? 'enabled' : 'disabled'}`,
    '',
    '| scaffold | model | result | total | model | files | tokens in/out | browser | preview |',
    '|---|---|---|---:|---:|---:|---:|---|---|',
  ];

  for (const result of record.results) {
    const usage = result.eventSummary || {};
    const browser = result.browser?.ok === true ? 'pass'
      : result.browser?.ok === false ? `fail: ${String(result.browser.reason || '').slice(0, 45)}`
        : 'skipped';
    lines.push([
      result.scaffold,
      result.model,
      result.pass ? 'PASS' : `FAIL: ${result.status}`,
      `${Math.round(result.elapsedMs / 1_000)}s`,
      result.modelStreamMs ? `${Math.round(result.modelStreamMs / 1_000)}s` : '-',
      result.filesCreated?.length || 0,
      `${usage.inputTokens || 0}/${usage.outputTokens || 0}`,
      browser,
      result.previewUrl ? `[open](${result.previewUrl})` : '-',
    ].join(' | ').replace(/^/, '| ').concat(' |'));
  }

  lines.push('', '## Model Summary', '');
  lines.push('| model | pass | median total | median model | median output |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const model of record.models) {
    const rows = record.results.filter((result) => result.model === model);
    lines.push(`| ${model} | ${rows.filter((row) => row.pass).length}/${rows.length} | ${Math.round(median(rows.map((row) => row.elapsedMs)) / 1_000)}s | ${Math.round(median(rows.map((row) => row.modelStreamMs)) / 1_000)}s | ${median(rows.map((row) => row.eventSummary?.outputTokens || 0))} |`);
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiKey = process.env.CODEBASE_DOGFOOD_API_KEY || process.env.GATEWAY_API_KEY;
  if (!apiKey) {
    console.error('CODEBASE_DOGFOOD_API_KEY is required');
    process.exit(2);
  }

  const baseUrl = String(args['base-url'] || 'https://dev.codebase.design').replace(/\/+$/, '');
  const models = splitList(args.models || 'd4f,q27fp8');
  const discovered = await discoverScaffolds();
  const requestedScaffolds = args.scaffolds ? splitList(args.scaffolds) : discovered;
  const unknownScaffolds = requestedScaffolds.filter((id) => !dogfoodCaseFor(id));
  if (unknownScaffolds.length) {
    console.error(`No dogfood brief for: ${unknownScaffolds.join(', ')}`);
    process.exit(2);
  }

  const concurrency = positiveInt(args.concurrency, 2);
  const timeoutMs = positiveInt(args['timeout-min'], 15) * 60_000;
  const pollMs = positiveInt(args['poll-ms'], 2_000);
  const browser = !args['skip-browser'];
  const keepPreviews = Boolean(args['keep-previews']);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const label = sanitize(args.label || `${models.join('-vs-')}-${requestedScaffolds.length}-scaffolds`);
  const artifactDir = path.resolve(args.out || path.join(repoRoot, 'output', 'scaffold-model-dogfood', `${stamp}-${label}`));
  await fs.mkdir(artifactDir, { recursive: true });

  const record = {
    startedAt: new Date().toISOString(),
    baseUrl,
    models,
    scaffolds: requestedScaffolds,
    concurrency,
    browser,
    keepPreviews,
    results: [],
  };
  const headers = createDogfoodHeaders(apiKey);
  const jobs = requestedScaffolds.flatMap((scaffold) => models.map((model) => ({ scaffold, model })));
  let completed = 0;
  const completedResults = [];

  console.log(`Scaffold × model dogfood: ${jobs.length} builds (${requestedScaffolds.length} scaffolds × ${models.length} models)`);
  console.log(`Base URL: ${baseUrl}`);
  console.log(`Artifacts: ${artifactDir}`);
  console.log('');

  record.results = await runPool(jobs, concurrency, async (job) => {
    const index = completed + 1;
    console.log(`[${index}/${jobs.length}] START ${job.scaffold} × ${job.model}`);
    const result = await runCase({
      ...job,
      baseUrl,
      headers,
      timeoutMs,
      pollMs,
      browser,
      keepPreviews,
    });
    completed += 1;
    completedResults.push(result);
    console.log(`[${completed}/${jobs.length}] ${result.pass ? 'PASS' : 'FAIL'} ${job.scaffold} × ${job.model} — ${Math.round(result.elapsedMs / 1_000)}s${result.previewUrl ? ` — ${result.previewUrl}` : ''}`);
    await fs.writeFile(path.join(artifactDir, 'results.partial.json'), JSON.stringify({
      ...record,
      results: completedResults,
    }, null, 2));
    return result;
  });

  record.finishedAt = new Date().toISOString();
  record.results.sort((a, b) => (
    a.scaffold.localeCompare(b.scaffold) || a.model.localeCompare(b.model)
  ));
  await fs.writeFile(path.join(artifactDir, 'results.json'), JSON.stringify(record, null, 2));
  await fs.writeFile(path.join(artifactDir, 'report.md'), buildMarkdownReport(record));

  const passing = record.results.filter((result) => result.pass).length;
  console.log('');
  console.log(`Result: ${passing}/${record.results.length} passed`);
  console.log(`Report: ${path.join(artifactDir, 'report.md')}`);
  if (passing !== record.results.length) process.exitCode = 1;
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) await main();

export { SCAFFOLD_DOGFOOD_CASES };
