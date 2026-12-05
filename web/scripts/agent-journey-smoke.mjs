#!/usr/bin/env node
/**
 * Agent journey smoke test (manual / ops; not wired into CI).
 *
 * Walks the whole external-agent path against a live deployment with an
 * ordinary signed-in account: the owner creates a limited API key → whoami →
 * build with Idempotency-Key (concurrent duplicates, replay, reused key) →
 * completed status with summary + hand-off links → previewUrl opened in a
 * fresh, cookie-less browser → follow-up build on the same project →
 * reconnect → source export → hosted MCP → publish refused → key budget
 * refused → revoke. It spends real credits (the key is capped at 400).
 *
 * Usage:
 *   CODEBASE_SMOKE_AUTH=/path/to/state.json node web/scripts/agent-journey-smoke.mjs
 *
 * Environment:
 *   CODEBASE_SMOKE_AUTH   (required) Playwright storageState JSON of a signed-in
 *                         Codebase account. Produce it once by signing in by hand:
 *                           npx playwright-core codegen --channel chrome \
 *                             --save-storage=/secure/place/codebase-state.json \
 *                             https://codebase.design/login
 *                         Sign in in the window that opens, then close it. The file
 *                         holds a live session cookie: keep it out of the repo.
 *   CODEBASE_SMOKE_BASE   Deployment to test (default https://codebase.design).
 *   CODEBASE_SMOKE_BROWSER_CHANNEL
 *                         Playwright browser channel (default chrome, the local
 *                         Chrome install, as the other web scripts use).
 *
 * The API key never leaves this process: it is not printed, and neither is
 * its prefix. Exits 1 when any check fails.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('Usage: CODEBASE_SMOKE_AUTH=<storageState.json> [CODEBASE_SMOKE_BASE=<url>] node web/scripts/agent-journey-smoke.mjs');
  process.exit(0);
}

const AUTH = process.env.CODEBASE_SMOKE_AUTH ? path.resolve(process.env.CODEBASE_SMOKE_AUTH) : '';
if (!AUTH || !existsSync(AUTH)) {
  console.error('CODEBASE_SMOKE_AUTH must point at a Playwright storageState file for a signed-in account (see the header of this script).');
  process.exit(2);
}
const BASE = (process.env.CODEBASE_SMOKE_BASE || 'https://codebase.design').replace(/\/+$/, '');
const CHANNEL = process.env.CODEBASE_SMOKE_BROWSER_CHANNEL || 'chrome';
const TERMINAL = ['completed', 'failed', 'cancelled', 'rejected'];
const SUMMARY_MAX_CHARS = 600;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (step, data) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${step}`, data === undefined ? '' : JSON.stringify(data));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: Boolean(ok) }); log(`${ok ? 'PASS' : 'FAIL'} ${name}`, detail); };

const browser = await chromium.launch({ channel: CHANNEL, headless: true });
const context = await browser.newContext({ storageState: AUTH });
const page = await context.newPage();
await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' });

// Signed-in owner actions go through the browser session, like the Settings page.
const asOwner = (method, url, body) => page.evaluate(async ({ method, url, body }) => {
  const res = await fetch(url, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
}, { method, url, body });

let key = null;
let prefix = null;
const api = async (method, url, { body, headers = {}, noKey = false } = {}) => {
  const res = await fetch(url.startsWith('http') ? url : `${BASE}${url}`, {
    method,
    headers: { ...(noKey ? {} : { 'X-API-Key': key }), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
};

async function waitForBuild(sessionId, label) {
  const deadline = Date.now() + 20 * 60_000;
  let last = null;
  while (Date.now() < deadline) {
    const r = await api('GET', `/api/v1/builds/${sessionId}/status`);
    last = r.json;
    if (r.status !== 200) { log(`${label} status http ${r.status}`, r.json); await sleep(10_000); continue; }
    if (TERMINAL.includes(last.status)) return last;
    await sleep(10_000);
  }
  return last;
}

function checkSummary(name, status) {
  const summary = status?.summary;
  check(name, typeof summary === 'string' && summary.trim().length > 0 && summary.length <= SUMMARY_MAX_CHARS
    && !/[\u0000-\u001F\u007F-\u009F]/.test(summary) && Array.isArray(status?.changedFiles),
  { summary: typeof summary === 'string' ? summary.slice(0, 160) : summary, changedFiles: status?.changedFiles?.length });
}

/** Opens previewUrl the way a human does: a new browser with no cookies at all. */
async function openPreviewInFreshBrowser(previewUrl) {
  const fresh = await browser.newContext();
  try {
    const tab = await fresh.newPage();
    const response = await tab.goto(previewUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const title = await tab.title();
    return { status: response?.status() ?? 0, title, host: new URL(tab.url()).host, tokenStripped: !new URL(tab.url()).searchParams.has('pt') };
  } finally {
    await fresh.close();
  }
}

try {
  // 0. The published agent docs.
  const skill = await fetch(`${BASE}/agents/skill.md`);
  const skillText = await skill.text();
  check('skill.md is served as markdown', skill.status === 200 && /^text\/markdown/.test(skill.headers.get('content-type') || '') && /^---\nname: codebase\n/.test(skillText),
    { status: skill.status, contentType: skill.headers.get('content-type') });

  // 1. Owner creates a limited key.
  const created = await asOwner('POST', `${BASE}/api/v1/api-keys`, {
    name: `agent journey smoke ${new Date().toISOString().slice(0, 16)}`,
    scopes: ['builds:write', 'builds:read', 'projects:read'],
    expiresInDays: 1,
    budgetCredits: 400,
  });
  key = created.json?.key || created.json?.apiKey || created.json?.secret || null;
  prefix = created.json?.prefix || created.json?.keyPrefix || null;
  check('owner creates a limited key', (created.status === 201 || created.status === 200) && Boolean(key && prefix),
    { status: created.status, error: created.json?.error });
  if (!key) throw new Error('no key');

  // 2. Agent confirms the key.
  const who = await api('GET', '/api/v1/whoami');
  check('whoami with the key', who.status === 200, { scopes: who.json?.scopes });

  // 3. Start a build with an Idempotency-Key; duplicates must not start another.
  const idem = `journey-${Date.now()}`;
  const body = { prompt: 'A single-page tip calculator with a bill amount, tip percentage buttons and a split-between-people field' };
  const concurrent = await Promise.all([1, 2, 3].map(() => api('POST', '/api/v1/builds', { body, headers: { 'Idempotency-Key': idem } })));
  const started = concurrent.find((r) => r.status === 202);
  check('concurrent duplicates start exactly one build', concurrent.filter((r) => r.status === 202).length === 1,
    concurrent.map((r) => ({ status: r.status, sessionId: r.json?.sessionId, error: r.json?.error })));
  const sessionId = started?.json?.sessionId;
  const projectId = started?.json?.projectId;
  log('build started', { sessionId, projectId, workspaceUrl: started?.json?.workspaceUrl });
  await sleep(3000);
  const replay = await api('POST', '/api/v1/builds', { body, headers: { 'Idempotency-Key': idem } });
  check('a retried request replays the original build', replay.status === 202 && replay.json?.sessionId === sessionId && replay.headers.get('idempotent-replayed') === 'true',
    { status: replay.status, sessionId: replay.json?.sessionId, replayed: replay.headers.get('idempotent-replayed') });
  const reused = await api('POST', '/api/v1/builds', { body: { prompt: 'Something else entirely' }, headers: { 'Idempotency-Key': idem } });
  check('same key with a different body is refused', reused.status === 409, { status: reused.status, error: reused.json?.error });

  // 4. Follow the build to completion.
  const done = await waitForBuild(sessionId, 'build 1');
  check('first build completes', done?.status === 'completed', { status: done?.status, failure: done?.failure, fileCount: done?.fileCount });
  checkSummary('completed status carries the build summary', done);
  check('status carries the handoff links', done?.previewUrl && done?.workspaceUrl && done?.sourceUrl,
    { previewHost: done?.previewUrl ? new URL(done.previewUrl).host : null, previewExpiresAt: done?.previewExpiresAt, workspaceUrl: done?.workspaceUrl, sourceUrl: done?.sourceUrl });

  // 5. previewUrl is a browser link: it opens in a fresh browser with no session,
  //    and a client that drops cookies is refused, as the docs say.
  const pr = await api('POST', `/api/v1/builds/${sessionId}/preview`);
  check('preview endpoint returns a previewUrl', pr.status === 200 && Boolean(pr.json?.previewUrl), { status: pr.status, state: pr.json?.status });
  const previewUrl = pr.json?.previewUrl || done?.previewUrl;
  if (previewUrl) {
    const opened = await openPreviewInFreshBrowser(previewUrl);
    check('previewUrl opens in a cookie-less browser', opened.status === 200 && opened.title !== 'Private preview' && opened.tokenStripped, opened);
    const jarless = await fetch(previewUrl, { redirect: 'follow' });
    await jarless.arrayBuffer();
    check('a client without a cookie jar gets 403, as documented', jarless.status === 403, { status: jarless.status });
  }

  // 6. Request a modification on the same project.
  const mod = await api('POST', '/api/v1/builds', { body: { projectId, prompt: 'Add a dark mode toggle in the top right corner' }, headers: { 'Idempotency-Key': `${idem}-mod` } });
  check('follow-up continues the same project', mod.status === 202 && mod.json?.continued === true, { status: mod.status, sessionId: mod.json?.sessionId, continued: mod.json?.continued, error: mod.json?.error });
  const modDone = await waitForBuild(mod.json?.sessionId || sessionId, 'build 2');
  check('follow-up completes', modDone?.status === 'completed', { status: modDone?.status, failure: modDone?.failure });
  checkSummary('follow-up status carries its own summary', modDone);

  // 7. Reconnect: a fresh client reads the final state.
  const again = await api('GET', `/api/v1/builds/${mod.json?.sessionId || sessionId}/status`);
  check('reconnecting returns the final state', again.status === 200 && again.json?.status === 'completed' && Number.isFinite(again.json?.finishedAt) && again.json?.summary === modDone?.summary,
    { status: again.json?.status, finishedAt: again.json?.finishedAt, fileCount: again.json?.fileCount });

  // 8. Export the source.
  const exp = await fetch(`${BASE}/api/v1/projects/${projectId}/export`, { headers: { 'X-API-Key': key } });
  const zip = Buffer.from(await exp.arrayBuffer());
  check('source export is a zip', exp.status === 200 && zip.subarray(0, 2).toString() === 'PK', { status: exp.status, bytes: zip.length });

  // 9. Hosted MCP with the same key.
  const mcp = await api('POST', '/api/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: { Accept: 'application/json, text/event-stream', Authorization: `Bearer ${key}` }, noKey: true });
  const tools = (mcp.text.match(/"name":"(codebase_[a-z_]+)"/g) || []).length;
  check('hosted MCP lists tools with the key', mcp.status === 200 && tools > 5, { status: mcp.status, tools });

  // 10. Building never publishes.
  const pub = await api('POST', '/api/v1/deploys', { body: { projectId } });
  check('the key cannot publish', pub.status === 403, { status: pub.status, error: pub.json?.error });

  // 11. Owner lowers the key's limit to what it has spent; the next build is refused.
  const list = await asOwner('GET', `${BASE}/api/v1/api-keys`);
  const mine = (list.json?.keys || list.json || []).find?.((k) => k.prefix === prefix || k.keyPrefix === prefix);
  check('owner sees the key usage', Number.isFinite(mine?.creditsSpent) && mine?.buildCount >= 1,
    { creditsSpent: mine?.creditsSpent, buildCount: mine?.buildCount, budgetCredits: mine?.budgetCredits });
  const cap = await asOwner('PATCH', `${BASE}/api/v1/api-keys/${prefix}`, { budgetCredits: Math.max(1, mine?.creditsSpent || 1) });
  const refused = await api('POST', '/api/v1/builds', { body: { projectId, prompt: 'Change the accent color to green' } });
  check('an exhausted key is refused before any work', cap.status === 200 && refused.status === 402 && (refused.json?.code === 'key-budget-exhausted'),
    { patch: cap.status, status: refused.status, code: refused.json?.code });

  // 12. Revoke.
  const rev = await asOwner('DELETE', `${BASE}/api/v1/api-keys/${prefix}`);
  await sleep(2000);
  const after = await api('GET', '/api/v1/whoami');
  check('a revoked key stops working', (rev.status === 200 || rev.status === 204) && after.status === 401, { revoke: rev.status, whoamiAfter: after.status });
  prefix = null;
} catch (err) {
  check('journey ran to the end', false, { error: err.message });
} finally {
  if (prefix) {
    const rev = await asOwner('DELETE', `${BASE}/api/v1/api-keys/${prefix}`).catch(() => ({ status: 'error' }));
    log('cleanup revoke', rev.status);
  }
  key = null;
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; failed: ${failed.map((f) => f.name).join('; ')}` : ''}`);
  if (failed.length) process.exitCode = 1;
}
