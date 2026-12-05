#!/usr/bin/env node

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import {
  BROKEN_PROJECT_REPAIRS,
  ROUTINE_FOLLOW_UPS,
  SEMANTIC_ROUTER_DOGFOOD_CASES,
  terminalObservationTimeoutMs,
  validateSemanticRouterDogfoodMatrix,
} from './semantic-router-dogfood-cases.mjs';
import {
  auditGuiPreview,
  isTransientGuiPreviewFailure,
} from './semantic-router-gui-audit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const execFile = promisify(execFileCallback);
const args = parseArgs(process.argv.slice(2));
const baseUrl = String(args['base-url'] || 'https://dev.codebase.design').replace(/\/+$/, '');
const apiKey = process.env.CODEBASE_DOGFOOD_API_KEY || process.env.GATEWAY_API_KEY;
const concurrency = positiveInt(args.concurrency, 2);
const timeoutMs = positiveInt(args['timeout-min'], 20) * 60_000;
const queueTimeoutMs = positiveInt(args['queue-timeout-min'], 30) * 60_000;
const pollMs = positiveInt(args['poll-ms'], 2_000);
const guiEnabled = args.gui === true;
const expectedSha = String(args['expected-sha'] || '').trim() || null;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const artifactDir = path.resolve(args.out || path.join(
  repoRoot,
  'output',
  'semantic-router-dogfood',
  stamp,
));

if (!apiKey) {
  console.error('CODEBASE_DOGFOOD_API_KEY or GATEWAY_API_KEY is required');
  process.exit(2);
}
if (guiEnabled && !/^[0-9a-f]{40}$/.test(expectedSha || '')) {
  console.error('--gui requires --expected-sha with the exact 40-character deployed Git SHA');
  process.exit(2);
}
const sourceSha = guiEnabled ? await readSourceSha() : null;
if (guiEnabled && sourceSha !== expectedSha) {
  console.error(`GUI audit source SHA ${sourceSha} does not match expected deployed SHA ${expectedSha}`);
  process.exit(2);
}
const activeSha = sourceSha || expectedSha;

const expectedCounts = {
  'visual-landing': 4,
  game: 4,
  dashboard: 4,
  'routine-follow-up': 4,
  'complex-application': 4,
  'broken-project-repair': 4,
};
const actualCounts = validateSemanticRouterDogfoodMatrix();
if (
  Object.keys(expectedCounts).some((category) => actualCounts[category] !== expectedCounts[category])
  || Object.keys(actualCounts).some((category) => !(category in expectedCounts))
) {
  throw new Error(`Invalid fixed matrix: ${JSON.stringify(actualCounts)}`);
}

await fs.mkdir(artifactDir, { recursive: true });
const headers = {
  'x-api-key': apiKey,
  'x-codebase-qa': 'true',
};
const previousRecord = await readPreviousRecord();
if (previousRecord && (previousRecord.deployedSha || null) !== activeSha) {
  throw new Error(`Cannot resume receipts from deployed SHA ${previousRecord.deployedSha || 'unknown'} on ${activeSha || 'an unpinned source'}`);
}
if (previousRecord && Boolean(previousRecord.guiEnabled) !== guiEnabled) {
  throw new Error('Cannot resume a GUI matrix with a different GUI evidence mode');
}
const initialCaseIds = new Set(SEMANTIC_ROUTER_DOGFOOD_CASES.map((testCase) => testCase.id));
const continuationSources = new Map([
  ...ROUTINE_FOLLOW_UPS.map((followUp) => [`follow-up-${followUp.sourceId}`, followUp.sourceId]),
  ...BROKEN_PROJECT_REPAIRS.map((repair) => [`repair-${repair.sourceId}`, repair.sourceId]),
]);
const passingPreviousResults = (previousRecord?.results || []).filter(
  (result) => result.pass === true
    && result.routing
    && result.status === 'completed'
    && (!guiEnabled || result.gui?.ok === true),
);
const passingInitialIds = new Set(
  passingPreviousResults.filter((result) => initialCaseIds.has(result.id)).map((result) => result.id),
);
const resumableResults = passingPreviousResults.filter((result) => {
  const sourceId = continuationSources.get(result.id);
  return !sourceId || passingInitialIds.has(sourceId);
});
const record = previousRecord
  ? {
      ...previousRecord,
      resumedAt: new Date().toISOString(),
      concurrency,
      guiEnabled,
      deployedSha: activeSha,
      results: resumableResults,
    }
  : {
      startedAt: new Date().toISOString(),
      baseUrl,
      concurrency,
      guiEnabled,
      deployedSha: activeSha,
      expectedCounts,
      beforeMetrics: await fetchAdminMetrics(),
      results: [],
    };
record.runKind = previousRecord
  ? 'resumed-diagnostic'
  : guiEnabled
    ? 'fresh-gui-diagnostic'
    : 'fresh-api-diagnostic';
record.authoritativeLaunchGate = false;
record.launchGateReason = 'The canonical public Create/workspace GUI journey is the launch gate; this broad matrix is diagnostic coverage only.';
const projects = new Map();
for (const testCase of SEMANTIC_ROUTER_DOGFOOD_CASES) {
  const existing = record.results.find((result) => result.id === testCase.id);
  if (existing?.projectId) projects.set(testCase.id, existing);
}

console.log(`Semantic Router diagnostic: 24 measured turns, concurrency ${concurrency}`);
console.log(`Artifacts: ${artifactDir}`);
if (previousRecord) {
  console.log(`Resuming with ${record.results.length} completed measured turns`);
}

const pendingInitialCases = SEMANTIC_ROUTER_DOGFOOD_CASES.filter(
  (testCase) => !record.results.some((result) => result.id === testCase.id),
);
await runPool(pendingInitialCases, concurrency, async (testCase) => {
  const result = await runBuild(testCase);
  if (result.projectId) projects.set(testCase.id, result);
  record.results.push(result);
  await checkpoint();
  return result;
});

for (const followUp of ROUTINE_FOLLOW_UPS) {
  const resultId = `follow-up-${followUp.sourceId}`;
  if (record.results.some((result) => result.id === resultId)) continue;
  const source = requireProject(followUp.sourceId);
  record.results.push(await runBuild({
    id: resultId,
    category: 'routine-follow-up',
    projectId: source.projectId,
    prompt: followUp.prompt,
  }));
  await checkpoint();
}

for (const repair of BROKEN_PROJECT_REPAIRS) {
  const resultId = `repair-${repair.sourceId}`;
  if (record.results.some((result) => result.id === resultId)) continue;
  const sourceCase = SEMANTIC_ROUTER_DOGFOOD_CASES.find((item) => item.id === repair.sourceId);
  const source = requireProject(repair.sourceId);
  await overwriteProjectFile(
    source.projectId,
    sourceCase.breakPath,
    'export const deliberatelyBroken = ;\n',
  );
  record.results.push(await runBuild({
    id: resultId,
    category: 'broken-project-repair',
    projectId: source.projectId,
    prompt: repair.prompt,
  }));
  await checkpoint();
}

record.finishedAt = new Date().toISOString();
record.afterMetrics = await fetchAdminMetrics();
record.summary = summarize(record.results);
await checkpoint();
await fs.writeFile(path.join(artifactDir, 'report.md'), markdownReport(record));

console.log(JSON.stringify(record.summary, null, 2));
console.log(`Report: ${path.join(artifactDir, 'report.md')}`);
if (!record.summary.pass) process.exitCode = 1;

async function runBuild(testCase) {
  const startedAt = Date.now();
  let accepted = null;
  const result = {
    id: testCase.id,
    category: testCase.category,
    scaffold: testCase.scaffold || null,
    prompt: testCase.prompt,
    deployedSha: activeSha,
    startedAt: new Date(startedAt).toISOString(),
  };
  console.log(`START ${testCase.id}`);
  try {
    accepted = await fetchJson(`${baseUrl}/api/v1/builds`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: testCase.prompt,
        model: 'd4f',
        ...(testCase.scaffold ? { scaffold: testCase.scaffold } : {}),
        ...(testCase.projectId ? { projectId: testCase.projectId } : {}),
      }),
    });
    result.sessionId = accepted.sessionId;
    result.projectId = accepted.projectId;
    result.continued = accepted.continued;
    const terminal = await pollBuild(accepted.sessionId);
    Object.assign(result, {
      status: terminal.status,
      model: terminal.model,
      routing: terminal.routing,
      timeline: terminal.timeline || [],
      filesCreated: terminal.filesCreated || [],
      error: terminal.error || null,
      timing: summarizeTiming(terminal),
    });
    if (terminal.status === 'completed') {
      const preview = await fetchJson(`${baseUrl}/api/v1/builds/${accepted.sessionId}/preview`, {
        method: 'POST',
        headers,
      });
      result.previewUrl = preview.previewPath
        ? new URL(preview.previewPath.replace(/\/?$/, '/'), `${baseUrl}/`).toString()
        : null;
      result.preview = result.previewUrl ? await checkPreview(result.previewUrl) : { ok: false };
      if (guiEnabled && result.preview?.ok && result.previewUrl) {
        result.gui = await auditGuiPreview({
          url: result.previewUrl,
          caseId: testCase.id,
          category: testCase.category,
          artifactDir,
        });
        if (isTransientGuiPreviewFailure(result.gui)) {
          result.guiInitialFailure = result.gui;
          result.guiRecovery = await restartPreviewForGuiAudit(accepted.sessionId);
          if (result.guiRecovery.ok) {
            result.gui = await auditGuiPreview({
              url: result.previewUrl,
              caseId: testCase.id,
              category: testCase.category,
              artifactDir,
            });
          }
        }
      }
    }
  } catch (error) {
    result.status = result.status || 'harness-error';
    result.error = String(error?.message || error);
  } finally {
    if (accepted?.sessionId) {
      try {
        await fetchJson(`${baseUrl}/api/v1/builds/${accepted.sessionId}/preview`, {
          method: 'DELETE',
          headers,
        });
        result.cleanup = { previewStopped: true, at: new Date().toISOString() };
      } catch (error) {
        result.cleanup = {
          previewStopped: false,
          error: String(error?.message || error),
          at: new Date().toISOString(),
        };
        // Preview cleanup is best-effort and must not overwrite the build receipt.
      }
    }
  }
  result.elapsedMs = Date.now() - startedAt;
  result.pass = result.status === 'completed'
    && result.preview?.ok === true
    && result.routing?.semanticRecommendation?.status === 'ok'
    && result.routing?.qaResult === 'PASS'
    && (!guiEnabled || result.gui?.ok === true)
    && result.cleanup?.previewStopped === true;
  console.log(`${result.pass ? 'PASS' : 'FAIL'} ${testCase.id} ${Math.round(result.elapsedMs / 1000)}s`);
  return result;
}

async function restartPreviewForGuiAudit(sessionId) {
  const startedAt = new Date().toISOString();
  try {
    await fetchJson(`${baseUrl}/api/v1/builds/${sessionId}/preview`, {
      method: 'DELETE',
      headers,
    });
    const preview = await fetchJson(`${baseUrl}/api/v1/builds/${sessionId}/preview`, {
      method: 'POST',
      headers,
    });
    const previewUrl = preview.previewPath
      ? new URL(preview.previewPath.replace(/\/?$/, '/'), `${baseUrl}/`).toString()
      : null;
    const readiness = previewUrl ? await checkPreview(previewUrl) : { ok: false };
    return {
      attempted: true,
      ok: readiness.ok === true,
      reason: 'transient-preview-resource-5xx',
      startedAt,
      finishedAt: new Date().toISOString(),
      readiness,
    };
  } catch (error) {
    return {
      attempted: true,
      ok: false,
      reason: 'transient-preview-resource-5xx',
      startedAt,
      finishedAt: new Date().toISOString(),
      error: String(error?.message || error),
    };
  }
}

async function pollBuild(sessionId) {
  const acceptedAt = Date.now();
  let executionStartedAt = null;
  let last;
  while (true) {
    last = await fetchJson(`${baseUrl}/api/v1/builds/${sessionId}/status`, { headers });
    if (['completed', 'failed', 'cancelled'].includes(last.status)) {
      const terminalAt = Date.now();
      return {
        ...last,
        admission: {
          acceptedAt,
          executionStartedAt,
          terminalAt,
          queueWaitMs: executionStartedAt === null
            ? terminalAt - acceptedAt
            : Math.max(0, executionStartedAt - acceptedAt),
          executionMs: executionStartedAt === null
            ? 0
            : Math.max(0, terminalAt - executionStartedAt),
          cancellationSource: null,
        },
      };
    }
    if (last.queued === false && Number.isFinite(last.buildStartedAt)) {
      executionStartedAt = executionStartedAt || last.buildStartedAt;
    }
    const queueExpired = executionStartedAt === null
      && Date.now() - acceptedAt >= queueTimeoutMs;
    const effectiveExecutionTimeoutMs = terminalObservationTimeoutMs(last, timeoutMs);
    const executionExpired = executionStartedAt !== null
      && Date.now() - executionStartedAt >= effectiveExecutionTimeoutMs;
    if (queueExpired || executionExpired) break;
    await sleep(pollMs);
  }
  try {
    await fetchJson(`${baseUrl}/api/v1/builds/${sessionId}/cancel`, {
      method: 'POST',
      headers,
    });
  } catch {
    // Preserve the last status and routing receipt even if cancellation fails.
  }
  return {
    ...last,
    status: 'timed-out',
    error: executionStartedAt === null
      ? `build queue timed out after ${Math.round(queueTimeoutMs / 60_000)} minutes`
      : `build execution timed out after ${Math.round(terminalObservationTimeoutMs(last, timeoutMs) / 60_000)} minutes`,
    admission: {
      acceptedAt,
      executionStartedAt,
      terminalAt: Date.now(),
      queueWaitMs: executionStartedAt === null
        ? Date.now() - acceptedAt
        : Math.max(0, executionStartedAt - acceptedAt),
      executionMs: executionStartedAt === null
        ? 0
        : Math.max(0, Date.now() - executionStartedAt),
      cancellationSource: executionStartedAt === null
        ? 'harness-queue-timeout'
        : 'harness-execution-timeout',
    },
  };
}

function summarizeTiming(terminal) {
  const phases = Array.isArray(terminal.timeline) ? terminal.timeline : [];
  const phaseMs = (phase) => phases
    .filter((entry) => entry.phase === phase)
    .reduce((total, entry) => total + Math.max(0, Number(entry.durationMs) || 0), 0);
  const baseline = phases.find((entry) => entry.phase === 'baseline-preview' && entry.success);
  return {
    ...(terminal.admission || {}),
    dependencySetupMs: phaseMs('dependencies'),
    modelExecutionMs: phaseMs('model-stream'),
    qaMs: phaseMs('qa'),
    repairMs: phaseMs('repair'),
    baselinePreviewAvailable: Boolean(baseline),
    baselinePreviewReadyAt: baseline?.endedAt || null,
  };
}

async function checkPreview(url) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < 120_000) {
    try {
      const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
      const text = await response.text();
      last = {
        ok: response.ok
          && /<!doctype|<html/i.test(text)
          && text.length >= 200
          && !/Spinning up your preview|<title>\s*Starting preview/i.test(text),
        status: response.status,
        bytes: Buffer.byteLength(text),
        title: text.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() || null,
      };
      if (last.ok) return last;
    } catch (error) {
      last = { ok: false, error: String(error?.message || error) };
    }
    await sleep(3_000);
  }
  return { ...last, ok: false, timedOut: true };
}

async function overwriteProjectFile(projectId, filePath, content) {
  return fetchJson(`${baseUrl}/api/v1/projects/${projectId}/files/${filePath}`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ content }),
  });
}

async function fetchAdminMetrics() {
  try {
    const body = await fetchJson(`${baseUrl}/api/v1/admin/dashboard?windowMs=604800000`, { headers });
    return body.routingMetrics || body.routing || null;
  } catch (error) {
    return { error: String(error?.message || error) };
  }
}

function requireProject(id) {
  const project = projects.get(id);
  if (!project?.projectId) throw new Error(`setup project unavailable: ${id}`);
  return project;
}

async function checkpoint() {
  await fs.writeFile(path.join(artifactDir, 'results.json'), JSON.stringify(record, null, 2));
}

async function readPreviousRecord() {
  try {
    return JSON.parse(await fs.readFile(path.join(artifactDir, 'results.json'), 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function summarize(results) {
  const byCategory = {};
  for (const category of Object.keys(expectedCounts)) {
    const rows = results.filter((result) => result.category === category);
    byCategory[category] = {
      total: rows.length,
      completed: rows.filter((row) => row.status === 'completed').length,
      passed: rows.filter((row) => row.pass).length,
      routerAvailable: rows.filter((row) => row.routing?.semanticRecommendation?.status === 'ok').length,
    };
  }
  const routerAvailable = results.filter(
    (result) => result.routing?.semanticRecommendation?.status === 'ok',
  ).length;
  return {
    total: results.length,
    completed: results.filter((result) => result.status === 'completed').length,
    passed: results.filter((result) => result.pass).length,
    routingReceipts: results.filter((result) => result.routing).length,
    qaPassed: results.filter((result) => result.routing?.qaResult === 'PASS').length,
    routerAvailability: results.length ? routerAvailable / results.length : 0,
    providerFallbacks: results.filter((result) => result.routing?.providerFallback).length,
    guiPassed: results.filter((result) => result.gui?.ok === true).length,
    cleanupPassed: results.filter((result) => result.cleanup?.previewStopped === true).length,
    malformedStreams: results.filter((result) => result.error && /stream|tool/i.test(result.error)).length,
    byCategory,
    collectionComplete: results.length === 24
      && results.every((result) => result.routing)
      && routerAvailable / results.length > 0.99,
    authoritativeLaunchGate: false,
    pass: results.length === 24
      && results.every((result) => result.pass),
  };
}

function markdownReport(data) {
  const lines = [
    '# Semantic Router Dogfood',
    '',
    `- Started: ${data.startedAt}`,
    `- Finished: ${data.finishedAt}`,
    `- Base URL: ${data.baseUrl}`,
    `- Deployed SHA: ${data.deployedSha || 'not pinned'}`,
    `- Completed: ${data.summary.completed}/${data.summary.total}`,
    `- Preview and router pass: ${data.summary.passed}/${data.summary.total}`,
    `- Durable QA pass: ${data.summary.qaPassed}/${data.summary.total}`,
    `- GUI evidence pass: ${data.guiEnabled ? `${data.summary.guiPassed}/${data.summary.total}` : 'not enabled'}`,
    `- Preview cleanup pass: ${data.summary.cleanupPassed}/${data.summary.total}`,
    `- Router availability: ${(data.summary.routerAvailability * 100).toFixed(1)}%`,
    `- Collection complete: ${data.summary.collectionComplete ? 'yes' : 'no'}`,
    `- Run kind: ${data.runKind || 'diagnostic'}`,
    `- Diagnostic matrix result: ${data.summary.pass ? 'pass' : 'fail'}`,
    '- Production launch gate: not evaluated (requires the canonical public GUI golden journey)',
    '',
    '| case | category | status | selected/actual | QA | GUI | queue/model/QA/repair | tokens in/out | cost | duration | preview |',
    '|---|---|---|---|---|---|---:|---:|---:|---:|---|',
  ];
  for (const result of data.results) {
    const routing = result.routing || {};
    const timing = result.timing || {};
    lines.push(`| ${result.id} | ${result.category} | ${result.status} | ${routing.selectedModel || '-'}/${routing.actualModel || '-'} | ${routing.qaResult || '-'} | ${result.gui?.ok === true ? 'PASS' : data.guiEnabled ? 'FAIL' : '-'} | ${Math.round((timing.queueWaitMs || 0) / 1000)}s/${Math.round((timing.modelExecutionMs || 0) / 1000)}s/${Math.round((timing.qaMs || 0) / 1000)}s/${Math.round((timing.repairMs || 0) / 1000)}s | ${routing.inputTokens ?? '-'}/${routing.outputTokens ?? '-'} | ${routing.costMicrodollars ?? '-'} µUSD | ${Math.round(result.elapsedMs / 1000)}s | ${result.previewUrl ? `[open](${result.previewUrl})` : '-'} |`);
  }
  return `${lines.join('\n')}\n`;
}

async function readSourceSha() {
  const { stdout } = await execFile('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  });
  const sha = stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error(`Unable to resolve exact GUI audit source SHA from ${repoRoot}`);
  }
  return sha;
}

async function fetchJson(url, options = {}, retries = 5) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, options);
      const text = await response.text();
      let body;
      try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 500) }; }
      if (response.ok) return body;
      lastError = new Error(`HTTP ${response.status}: ${body?.error || body?.raw || response.statusText}`);
      if (![429, 502, 503, 504].includes(response.status)) throw lastError;
    } catch (error) {
      lastError = error;
    }
    if (attempt < retries) await sleep(Math.min(15_000, 1_000 * 2 ** attempt));
  }
  throw lastError;
}

async function runPool(items, limit, worker) {
  const queue = [...items];
  const results = [];
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (queue.length) {
      const item = queue.shift();
      if (!item) return;
      const result = await worker(item);
      results.push(result);
    }
  }));
  return results;
}

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const current = argv[index];
    if (!current.startsWith('--')) continue;
    const key = current.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      parsed[key] = next;
      index += 1;
    } else {
      parsed[key] = true;
    }
  }
  return parsed;
}

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
