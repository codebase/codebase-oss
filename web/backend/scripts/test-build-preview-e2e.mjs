#!/usr/bin/env node
/**
 * End-to-end build → preview test.
 *
 * Real build, real disk, real preview URL — fills the gap that
 * test-build.mjs leaves (which only verifies file writes, not that the
 * preview iframe would actually load).
 *
 * Flow:
 *   1. Pick a model + scaffold + prompt.
 *   2. Create a real project under generated-projects/<userId>/<name>.
 *   3. Scaffold the project (so files exist + metadata is registered).
 *   4. Run runBuildTurn() with that session.
 *   5. After build, HTTP GET /preview/<projectId>/index.html on the
 *      running backend (default https://codebase.design:3001).
 *   6. Assert: 200 status, HTML body > 1KB, contains <html or <!doctype.
 *   7. (For non-static scaffolds) GET /project/<id>/index-location and
 *      verify serverPort is set so the iframe would proxy correctly.
 *
 * Exits non-zero on any check failure. Prints a per-stage report.
 *
 * Usage:
 *   node scripts/test-build-preview-e2e.mjs
 *   node scripts/test-build-preview-e2e.mjs --model minimax-m2.7 --scaffold scaffold-vanilla
 *   node scripts/test-build-preview-e2e.mjs --model claude-haiku-4-5-20251001 --scaffold scaffold-react
 *   node scripts/test-build-preview-e2e.mjs --prompt "a tic tac toe board"
 *   node scripts/test-build-preview-e2e.mjs --backend https://codebase.design:3001
 *
 * The script uses ../.env.local so all model + Codebase Auto + Glue
 * credentials work without re-config.
 */

import path from 'path';
import { existsSync, promises as fs } from 'fs';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Match the backend's layered configuration sources while preserving
// explicit shell variables, so production dogfood runs do not silently
// omit provider credentials that only exist in backend/runtime config.
for (const envPath of [
  path.resolve(__dirname, '..', '..', '.env.local'),
  path.resolve(__dirname, '..', '.env.local'),
  path.resolve(__dirname, '..', '.env'),
  '/etc/codebase/runtime.env',
]) {
  if (existsSync(envPath)) dotenv.config({ path: envPath, quiet: true });
}

const { runBuildTurn } = await import('../agent/nativeStreamProcessor.js');
const { ConversationManager } = await import('../agent/conversationManager.js');
const { DEFAULT_MODEL, resolveModel, getContextWindow } = await import('../providers/registry.js');
const { projectService } = await import('../services/projectService.js');
const { smokePreviewInBrowser } = await import('../agent/previewSmokeTest.js');
const { getRunningPort } = await import('../services/processManager.js');

const args = parseArgs(process.argv.slice(2));
const REQUESTED_MODEL = args.model || process.env.DEFAULT_MODEL || DEFAULT_MODEL; // Codebase Auto
const resolvedInitialModel = resolveModel(REQUESTED_MODEL);
if (!resolvedInitialModel) { fail(`Unknown model and default model could not resolve: ${REQUESTED_MODEL}`); }
const MODEL = resolvedInitialModel.model.id;
const SCAFFOLD = args.scaffold || 'scaffold-vanilla';  // static — simplest preview
const PROMPT = args.prompt
  || 'Build a simple landing page with a centered hero, a heading, a paragraph, and one CTA button.';
const EXPECTED_INTENT = args['expected-intent'] || PROMPT;
const BACKEND = (args.backend || 'http://127.0.0.1:3001').replace(/\/$/, '');
const USER_ID = args.user || 'e2e-test';
const SKIP_BROWSER_SMOKE = Boolean(args['skip-browser-smoke']);
const BROWSER_TIMEOUT_MS = Number(args['browser-timeout-ms'] || 20_000);
const MAX_REPAIR_ATTEMPTS = Math.max(0, Number(args['max-repair-attempts'] ?? 2));

console.log('═══ test-build-preview-e2e ═══');
console.log(`Model:    ${MODEL}${MODEL !== REQUESTED_MODEL ? ` (requested ${REQUESTED_MODEL})` : ''}`);
console.log(`Scaffold: ${SCAFFOLD}`);
console.log(`Prompt:   ${PROMPT}`);
console.log(`Backend:  ${BACKEND}`);
console.log(`User ID:  ${USER_ID}`);
console.log('');

// ─── Stage 1: project bootstrap ──────────────────────────────────────
// projectService.createProject writes the canonical metadata (with an
// `id` field listProjects() can find), creates the user dir, and
// caches in-process. The id ends up as an 8-char hex slug.
const sessionId = `e2e-${Date.now()}`;
const project = await projectService.createProject(PROMPT, sessionId, USER_ID);
const projectId = project.id;
const projectDir = project.path;
console.log(`[stage 1] Project: ${project.fullName} (id=${projectId})`);
console.log(`         dir: ${projectDir}`);

// ─── Stage 2: scaffold clone ─────────────────────────────────────────
console.log(`[stage 2] Cloning ${SCAFFOLD}...`);
const scaffoldResult = await projectService.scaffoldProject({
  projectPath: projectDir,
  scaffoldId: SCAFFOLD,
  projectId,
});
console.log(`         ${scaffoldResult.filesCopied.length} files cloned, convexSynced=${scaffoldResult.convexSynced}`);
// scaffoldProject writes scaffoldId + projectType into metadata; refresh our cache.
const meta = JSON.parse(await fs.readFile(path.join(projectDir, '.codebase-metadata.json'), 'utf-8').catch(() => '{}'));
const projectType = meta.projectType || meta.metadata?.projectType || meta.metadata?.type || meta.type || 'static';
console.log(`         projectType: ${projectType}`);

// Init git so the build's commit step doesn't error out.
try {
  execSync('git init -q && git config user.name "E2E" && git config user.email "e2e@local" && git add -A && git commit -q -m init --allow-empty',
    { cwd: projectDir, stdio: 'ignore' });
} catch { /* ignore */ }

// ─── Stage 3: session + build ────────────────────────────────────────
const resolved = resolvedInitialModel;
const session = {
  conversation: new ConversationManager({ contextWindow: getContextWindow(MODEL) }),
  userId: USER_ID,
  sessionId,
  projectId,
  projectDir,
  projectName: project.fullName,
  scaffoldId: SCAFFOLD,
  projectType,
  model: MODEL,
  provider: resolved.provider,
  state: 'idle',
  buildCount: 0,
  isFollowUp: false,
  originalPrompt: PROMPT,
  qaHistory: [],
  followUpHistory: [],
  buildLedger: [],
  chatHistory: [],
  abortController: null,
  wsClients: new Set(),
  wsClientsMeta: new Map(),
  tasks: [],
  // This harness directly exercises the build pipeline. Keep its synthetic
  // user out of real billing, quotas, and inter-build cooldown state so a
  // prior E2E run cannot make the next one fail before the model is called.
  isQaSession: true,
  // Synthetic harness projects live in this process's project cache, not the
  // separately running backend's cache. Skip the in-build /preview/:id probe;
  // stage 4 below tests the exact preview process launched by this harness.
  _harnessMode: true,
};

// Mock WS — the build pipeline expects one but we don't need to ferry events anywhere.
const events = [];
const mockWs = {
  readyState: 1,
  send: (msg) => {
    try { events.push(JSON.parse(msg)); }
    catch { events.push({ raw: msg }); }
  },
};

console.log(`[stage 3] Running build with ${MODEL}...`);
const buildStart = Date.now();
let buildErr = null;
try {
  await runBuildTurn(PROMPT, session, mockWs);
} catch (err) {
  buildErr = err;
}
const buildElapsedS = ((Date.now() - buildStart) / 1000).toFixed(1);
let latestRun = summarizeRunEvents(events);
let completion = latestRun.completion;
let done = latestRun.done;
let doneReason = latestRun.doneReason;
let terminalErrorEvent = latestRun.terminalErrorEvent;
let fileCount = latestRun.fileCount;
let governorEvents = latestRun.governorEvents;
let directPreviewPort = getRunningPort(projectId);
console.log(`         elapsed ${buildElapsedS}s | files-created events=${fileCount} | governor events=${governorEvents.length}`);
if (directPreviewPort) console.log(`         direct preview port: ${directPreviewPort}`);
if (buildErr) {
  console.log(`         BUILD ERROR: ${buildErr.message}`);
}
if (done) console.log(`         done.reason: ${doneReason ?? '(none)'}`);
if (terminalErrorEvent) console.log(`         stream error event: ${describeStreamError(terminalErrorEvent)}`);
if (completion) console.log(`         completion confidence: ${completion.confidence}%`);

// ─── Stage 4: HTTP probes ────────────────────────────────────────────
const completedWithFiles = completion && fileCount > 0;
let buildFailed = !!buildErr || doneReason === 'error' || (!!terminalErrorEvent && !completedWithFiles);
let previewCheck = await runPreviewChecks({
  backend: BACKEND,
  projectId,
  fileCount,
  skipBrowserSmoke: SKIP_BROWSER_SMOKE,
  browserTimeoutMs: BROWSER_TIMEOUT_MS,
  expectedIntent: EXPECTED_INTENT,
  directPreviewPort,
  stageLabel: 'stage 4',
});
let failures = previewCheck.failures;
let previewUrl = previewCheck.previewUrl;

// ─── Stage 5: browser-evidence repair loop ───────────────────────────
// A production loop cannot stop at "Preview unavailable" or "contrast
// failed" after the first model pass. Feed the exact preview evidence
// back into the active project as follow-up build turns, then re-run the
// same HTTP + browser/WCAG gates.
let repairAttempts = 0;
while (!buildFailed && failures.length > 0 && repairAttempts < MAX_REPAIR_ATTEMPTS) {
  repairAttempts += 1;
  const repairPrompt = buildRepairPrompt({
    attempt: repairAttempts,
    maxAttempts: MAX_REPAIR_ATTEMPTS,
    prompt: PROMPT,
    previewUrl,
    failures,
  });

  console.log(`[stage 5] Repair attempt ${repairAttempts}/${MAX_REPAIR_ATTEMPTS} from preview evidence...`);
  console.log(`         evidence: ${failures.map((f) => f.slice(0, 180)).join(' | ')}`);

  session.lastFollowUpPrompt = repairPrompt;
  const eventOffset = events.length;
  let repairErr = null;
  const repairStart = Date.now();
  try {
    await runBuildTurn(repairPrompt, session, mockWs);
  } catch (err) {
    repairErr = err;
  }

  const repairElapsedS = ((Date.now() - repairStart) / 1000).toFixed(1);
  latestRun = summarizeRunEvents(events.slice(eventOffset));
  completion = latestRun.completion || completion;
  done = latestRun.done || done;
  doneReason = latestRun.doneReason;
  terminalErrorEvent = latestRun.terminalErrorEvent;
  fileCount += latestRun.fileCount;
  governorEvents = [...governorEvents, ...latestRun.governorEvents];

  console.log(`         elapsed ${repairElapsedS}s | files-created events=${latestRun.fileCount} | governor events=${latestRun.governorEvents.length}`);
  if (repairErr) console.log(`         REPAIR ERROR: ${repairErr.message}`);
  if (done) console.log(`         done.reason: ${doneReason ?? '(none)'}`);
  if (terminalErrorEvent) console.log(`         stream error event: ${describeStreamError(terminalErrorEvent)}`);
  if (completion) console.log(`         completion confidence: ${completion.confidence}%`);

  buildErr = repairErr || buildErr;
  const repairCompleted = completion && latestRun.fileCount > 0;
  buildFailed = !!repairErr || doneReason === 'error' || (!!terminalErrorEvent && !repairCompleted);
  if (buildFailed) break;

  directPreviewPort = getRunningPort(projectId);
  previewCheck = await runPreviewChecks({
    backend: BACKEND,
    projectId,
    fileCount,
    skipBrowserSmoke: SKIP_BROWSER_SMOKE,
    browserTimeoutMs: BROWSER_TIMEOUT_MS,
    expectedIntent: EXPECTED_INTENT,
    directPreviewPort,
    stageLabel: `stage 5.${repairAttempts}`,
  });
  failures = previewCheck.failures;
  previewUrl = previewCheck.previewUrl;
}

// ─── Summary ─────────────────────────────────────────────────────────
console.log('');
console.log('═══ summary ═══');
console.log(`Build:    ${buildFailed ? `FAIL — ${buildErr?.message || doneReason || terminalErrorEvent?.type || 'unknown error'}` : `${buildElapsedS}s, files-created=${fileCount}, governor=${governorEvents.length}`}`);
console.log(`Preview:  ${failures.length === 0 ? 'all checks passed' : `${failures.length} failure(s)`}`);
if (repairAttempts > 0) console.log(`Repairs:  ${repairAttempts}/${MAX_REPAIR_ATTEMPTS}`);
for (const f of failures) console.log(`  - ${f}`);
console.log(`Project:  ${projectDir} (kept for inspection — delete manually if not needed)`);

if (buildFailed || failures.length > 0) process.exit(1);
console.log('');
console.log('OK ✓');
process.exit(0);

// ─── Helpers ─────────────────────────────────────────────────────────
function parseArgs(arr) {
  const out = {};
  for (let i = 0; i < arr.length; i++) {
    const a = arr[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const next = arr[i + 1];
    if (next && !next.startsWith('--')) { out[k] = next; i++; }
    else out[k] = true;
  }
  return out;
}
function randomId(len) {
  return Math.random().toString(36).slice(2, 2 + len);
}
function fail(msg) {
  console.error(`FATAL: ${msg}`);
  process.exit(2);
}

function findLastEvent(arr, predicate) {
  for (let i = arr.length - 1; i >= 0; i -= 1) {
    if (predicate(arr[i])) return arr[i];
  }
  return null;
}

function summarizeRunEvents(runEvents) {
  const completionEvent = findLastEvent(runEvents, (e) => e?.type === 'completion') || null;
  const doneEvent = findLastEvent(runEvents, (e) => e?.type === 'done') || null;
  const reason = doneEvent?.reason || doneEvent?.data?.reason || doneEvent?.payload?.reason || null;
  const errorEvent = findLastEvent(runEvents, (e) => typeof e?.type === 'string' && /error/i.test(e.type)) || null;
  return {
    completion: completionEvent,
    done: doneEvent,
    doneReason: reason,
    terminalErrorEvent: errorEvent,
    fileCount: runEvents.filter((e) => e.type === 'file-created').length,
    governorEvents: runEvents.filter((e) => e.type === 'build-governor'),
  };
}

function describeStreamError(event) {
  const detail = event?.message
    || event?.error?.message
    || event?.data?.message
    || event?.data?.error?.message
    || event?.payload?.message
    || event?.payload?.error?.message
    || event?.code;
  return detail ? `${event.type}: ${String(detail).slice(0, 500)}` : event?.type || 'unknown';
}

async function runPreviewChecks({
  backend,
  projectId,
  fileCount,
  skipBrowserSmoke,
  browserTimeoutMs,
  expectedIntent,
  directPreviewPort,
  stageLabel,
}) {
  console.log(`[${stageLabel}] HTTP preview checks against ${backend}...`);
  const failures = [];

  // /project/:projectId/files — the file tab fetch.
  // These routes require auth (requireAuthOrSession); 401 is expected in
  // headless e2e runs without a session token — log but don't fail.
  {
    const url = `${backend}/project/${projectId}/files`;
    const r = await safeFetch(url);
    const ok = r.ok && Array.isArray(r.body?.files);
    const count = r.body?.files?.length ?? 0;
    if (r.status === 401) {
      console.log(`         GET /files                  → 401 (auth required — skipped)`);
    } else {
      console.log(`         GET /files                  → ${r.status} ${ok ? `(${count} files)` : '(BAD)'}`);
      if (!ok) failures.push(`/files returned ${r.status}, ${describeResponse(r)}`);
      else if (count === 0) failures.push('/files returned empty list — scaffold/build never produced anything');
    }
  }

  // /project/:projectId/index-location — what the iframe asks first.
  let indexPath = 'index.html';
  let proxyMode = false;
  let previewUrl = null;
  {
    const url = `${backend}/project/${projectId}/index-location`;
    const r = await safeFetch(url);
    const ok = r.ok && r.body?.success;
    if (r.status === 401) {
      console.log(`         GET /index-location         → 401 (auth required — skipped)`);
    } else {
      console.log(`         GET /index-location         → ${r.status} ${ok ? `(path=${r.body.path}, proxy=${r.body.proxyMode || false})` : '(BAD)'}`);
      if (!ok) failures.push(`/index-location returned ${r.status} success=${r.body?.success}, ${describeResponse(r)}`);
      else {
        proxyMode = !!r.body.proxyMode;
        indexPath = proxyMode ? '' : (r.body.path || 'index.html');
      }
    }
  }

  // /preview/:projectId/<indexPath> — the actual iframe URL.
  {
    const previewLabel = proxyMode ? '/' : `/${indexPath}`;
    const previewBase = directPreviewPort
      ? `http://127.0.0.1:${directPreviewPort}`
      : `${backend}/preview/${projectId}`;
    const url = `${previewBase}${previewLabel}`;
    previewUrl = url;
    const r = await safeFetch(url, { raw: true });
    const ok = r.status === 200;
    const looksHTML = typeof r.text === 'string'
      && (r.text.includes('<html') || r.text.toLowerCase().includes('<!doctype html'));
    const sizeKB = r.text ? (r.text.length / 1024).toFixed(1) : '0.0';
    const source = directPreviewPort ? `direct:${directPreviewPort}` : '/preview';
    console.log(`         GET ${source}${previewLabel}    → ${r.status} ${ok ? `(${sizeKB}KB, html=${looksHTML})` : '(BAD)'}`);
    if (!ok) failures.push(`/preview${previewLabel} returned ${r.status}: ${r.text?.slice(0, 200)}`);
    if (ok && !looksHTML) failures.push(`/preview${previewLabel} returned 200 but body isn't HTML`);
    if (ok && r.text.length < 200) failures.push(`/preview${previewLabel} returned suspiciously small body (${r.text.length}B)`);
  }

  // Browser runtime smoke — HTTP 200 is not enough. Execute the page,
  // crawl same-preview links, and fail on runtime/resource/WCAG issues.
  if (!skipBrowserSmoke && previewUrl) {
    const r = await smokePreviewInBrowser({ url: previewUrl, timeoutMs: browserTimeoutMs, expectedIntent });
    console.log(`         browser runtime smoke       → ${r.ok ? 'ok' : `BAD (${r.reason})`}`);
    if (!r.ok) failures.push(`browser runtime smoke failed: ${r.reason}${r.evidence ? ` — ${r.evidence.slice(0, 500)}` : ''}`);
  } else if (skipBrowserSmoke) {
    console.log('         browser runtime smoke       → skipped by --skip-browser-smoke');
  }

  // Sanity: report whether the page contains any sign of model output
  // instead of a raw scaffold.
  {
    const previewLabel = proxyMode ? '/' : `/${indexPath}`;
    const previewBase = directPreviewPort
      ? `http://127.0.0.1:${directPreviewPort}`
      : `${backend}/preview/${projectId}`;
    const url = `${previewBase}${previewLabel}`;
    const r = await safeFetch(url, { raw: true });
    if (r.status === 200 && typeof r.text === 'string') {
      const scaffoldTitle = r.text.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim();
      const bodyChars = r.text.length;
      const hasModelOutput = bodyChars > 1500;
      console.log(`         page title:                  "${scaffoldTitle || '(none)'}"`);
      console.log(`         body looks AI-modified:      ${hasModelOutput ? 'yes' : 'no — looks like raw scaffold'}`);
      if (!hasModelOutput && fileCount > 0) {
        console.log(`         (note: model created ${fileCount} files but index.html is small — likely composed via includes)`);
      }
    }
  }

  return { failures, previewUrl, indexPath, proxyMode };
}

function buildRepairPrompt({ attempt, maxAttempts, prompt, previewUrl, failures }) {
  const evidence = failures.map((failure, i) => `${i + 1}. ${failure}`).join('\n');
  return `Automated preview QA failed after the build. This is repair attempt ${attempt}/${maxAttempts}.

Original request:
${prompt}

Preview URL:
${previewUrl || '(not available)'}

Failures to fix:
${evidence}

Make targeted source changes until the preview is production-ready. Requirements:
- Do not ask follow-up questions.
- Inspect the generated files and any linked same-preview pages or routes.
- Fix runtime, console, missing resource, broken route, and visual contrast issues from the evidence above.
- All readable text must pass WCAG AA contrast; avoid white-on-gray and low-contrast muted text.
- Do not reference local scripts, styles, fonts, media, or non-image assets that do not exist.
- Missing/unfinished images should use intentional default placeholders that the user can regenerate later.
- Keep the existing scaffold and architecture unless a minimal targeted change is needed.`;
}

async function safeFetch(url, { raw = false, timeoutMs = 30_000 } = {}) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const resp = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (raw) {
      const text = await resp.text();
      return { status: resp.status, ok: resp.ok, text };
    }
    let body = null;
    try { body = await resp.json(); } catch { /* not JSON */ }
    return { status: resp.status, ok: resp.ok, body };
  } catch (err) {
    return { status: 0, ok: false, error: err.message };
  }
}
function describeResponse(r) {
  if (r.error) return `error=${r.error}`;
  const value = r.body ?? r.text ?? null;
  const json = JSON.stringify(value);
  return `body=${(json ?? String(value)).slice(0, 200)}`;
}
