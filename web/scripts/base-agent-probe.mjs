#!/usr/bin/env node
/**
 * Base agent probe — can an agent create a real Base mini app through the
 * public REST API, end to end, on production?
 *
 *   owner creates a limited key → bad recipe is refused with a clear 400 →
 *   POST /api/v1/builds { scaffold: scaffold-base, recipe: game } → poll →
 *   preview opens cookie-less → /game/ route renders the runtime without
 *   console errors → mini-app ready hook is present → export is a zip → revoke.
 *
 * Usage:
 *   CODEBASE_SMOKE_AUTH=<storageState.json> [CODEBASE_SMOKE_BASE=<url>] node web/scripts/base-agent-probe.mjs
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const AUTH = process.env.CODEBASE_SMOKE_AUTH ? path.resolve(process.env.CODEBASE_SMOKE_AUTH) : '';
if (!AUTH || !existsSync(AUTH)) {
  console.error('CODEBASE_SMOKE_AUTH must point at a Playwright storageState file for a signed-in account.');
  process.exit(2);
}
const BASE = (process.env.CODEBASE_SMOKE_BASE || 'https://codebase.design').replace(/\/+$/, '');
const CHANNEL = process.env.CODEBASE_SMOKE_BROWSER_CHANNEL || 'chrome';
const RECIPE = process.env.CODEBASE_BASE_RECIPE || 'game';
const TERMINAL = ['completed', 'failed', 'cancelled', 'rejected'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (step, data) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${step}`, data === undefined ? '' : JSON.stringify(data));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: Boolean(ok) }); log(`${ok ? 'PASS' : 'FAIL'} ${name}`, detail); };

const browser = await chromium.launch({ channel: CHANNEL, headless: true });
const context = await browser.newContext({ storageState: AUTH });
const page = await context.newPage();
await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' });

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
  return { status: res.status, json, text };
};

async function waitForBuild(sessionId) {
  const deadline = Date.now() + 25 * 60_000;
  let last = null;
  while (Date.now() < deadline) {
    const r = await api('GET', `/api/v1/builds/${sessionId}/status`);
    last = r.json;
    if (r.status === 200 && TERMINAL.includes(last?.status)) return last;
    await sleep(10_000);
  }
  return last;
}

/** Open a preview page in a browser with no cookies; collect console errors and page errors. */
async function openFresh(url, { settleMs = 6000 } = {}) {
  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  try {
    const tab = await fresh.newPage();
    const failedRequests = [];
    tab.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    tab.on('pageerror', (e) => errors.push(`pageerror: ${String(e.message || e).slice(0, 200)}`));
    tab.on('response', (r) => { if (r.status() >= 400) failedRequests.push({ status: r.status(), type: r.request().resourceType(), url: r.url().replace(/pt=[^&]+/, 'pt=…').slice(0, 140) }); });
    const response = await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await tab.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
    await sleep(settleMs);
    const info = await tab.evaluate(() => ({
      title: document.title,
      text: (document.body?.innerText || '').slice(0, 4000),
      canvases: document.querySelectorAll('canvas').length,
      buttons: [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter(Boolean).slice(0, 12),
      hasMain: Boolean(document.querySelector('main')),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      miniAppReady: Boolean(document.querySelector('[data-miniapp-ready]')) || /miniapp/i.test(document.documentElement.outerHTML.slice(0, 200_000)),
      links: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).filter(Boolean).slice(0, 20),
    }));
    // A favicon or OG image miss is cosmetic; anything else that 4xx/5xx-ed is a real defect.
    const cosmetic = (f) => /favicon|\/icon\.|apple-touch|og\.png|opengraph/i.test(f.url);
    const realFailures = failedRequests.filter((f) => !cosmetic(f));
    const realErrors = errors.filter((e) => !/Failed to load resource/.test(e) || realFailures.length > 0);
    return { status: response?.status() ?? 0, finalUrl: tab.url(), errors: realErrors, failedRequests, ...info };
  } finally {
    await fresh.close();
  }
}

try {
  // 1. Owner creates a limited key for the agent.
  const created = await asOwner('POST', `${BASE}/api/v1/api-keys`, {
    name: `base agent probe ${new Date().toISOString().slice(0, 16)}`,
    scopes: ['builds:write', 'builds:read', 'projects:read'],
    expiresInDays: 1,
    budgetCredits: 400,
  });
  key = created.json?.key || created.json?.apiKey || created.json?.secret || null;
  prefix = created.json?.prefix || created.json?.keyPrefix || null;
  check('owner creates a limited key', (created.status === 201 || created.status === 200) && Boolean(key && prefix), { status: created.status, error: created.json?.error });
  if (!key) throw new Error('no key');

  // 2. The recipe contract is enforced with readable errors.
  const badRecipe = await api('POST', '/api/v1/builds', { body: { prompt: 'x', scaffold: 'scaffold-base', recipe: 'casino' } });
  check('unknown recipe is refused with the valid list', badRecipe.status === 400 && /recipe must be one of .*game/.test(badRecipe.json?.error || ''), { status: badRecipe.status, error: badRecipe.json?.error });
  const noScaffold = await api('POST', '/api/v1/builds', { body: { prompt: 'x', recipe: RECIPE } });
  check('a recipe without the Base scaffold is refused', noScaffold.status === 400 && /scaffold-base/.test(noScaffold.json?.error || ''), { status: noScaffold.status, error: noScaffold.json?.error });

  // 3. Build a Base mini game.
  const idem = `base-probe-${Date.now()}`;
  const start = await api('POST', '/api/v1/builds', {
    body: {
      prompt: 'An endless-runner mini game called Orbit Dash where you tap to jump over asteroids. Keep the leaderboard panel and the result screen.',
      scaffold: 'scaffold-base',
      recipe: RECIPE,
    },
    headers: { 'Idempotency-Key': idem },
  });
  check('Base recipe build is accepted', start.status === 202 && Boolean(start.json?.sessionId), { status: start.status, sessionId: start.json?.sessionId, projectId: start.json?.projectId, error: start.json?.error });
  const sessionId = start.json?.sessionId;
  const projectId = start.json?.projectId;
  if (!sessionId) throw new Error('no session');

  const done = await waitForBuild(sessionId);
  check('Base build completes', done?.status === 'completed', { status: done?.status, failure: done?.failure, fileCount: done?.fileCount, durationS: done?.finishedAt && done?.startedAt ? Math.round((done.finishedAt - done.startedAt) / 1000) : null });
  check('status reports the Base scaffold', (done?.scaffoldId || done?.scaffold) === 'scaffold-base' || /scaffold-base/.test(JSON.stringify(done || {})), { scaffoldId: done?.scaffoldId ?? done?.scaffold, recipe: done?.recipe });

  // 4. The preview is a working mini app: home and the game route render without errors.
  const pr = await api('POST', `/api/v1/builds/${sessionId}/preview`);
  const previewUrl = pr.json?.previewUrl || done?.previewUrl;
  check('preview endpoint returns a previewUrl', pr.status === 200 && Boolean(previewUrl), { status: pr.status });
  if (previewUrl) {
    const home = await openFresh(previewUrl);
    check('home renders cookie-less on a phone viewport without console errors', home.status === 200 && home.errors.length === 0 && home.overflow <= 0,
      { status: home.status, title: home.title, errors: home.errors.slice(0, 3), failedRequests: home.failedRequests.slice(0, 3), overflow: home.overflow, buttons: home.buttons.slice(0, 6) });
    // The scaffold ships <main>; a model that drops it costs the app its landmark on Base App.
    check('home keeps a <main> landmark', home.hasMain, { hasMain: home.hasMain });
    check('home mentions Base and the mini-app surface', /base/i.test(home.text) && (home.miniAppReady || /wallet|connect/i.test(home.text)), { textStart: home.text.slice(0, 120).replace(/\s+/g, ' ') });

    const gameUrl = new URL(previewUrl);
    gameUrl.pathname = `${gameUrl.pathname.replace(/\/$/, '')}/game/`;
    const game = await openFresh(gameUrl.toString(), { settleMs: 8000 });
    check('/game/ route serves the canvas runtime without console errors', game.status === 200 && game.canvases >= 1 && game.errors.length === 0,
      { status: game.status, canvases: game.canvases, errors: game.errors.slice(0, 3), buttons: game.buttons.slice(0, 6) });
    check('game screen has a start control and no horizontal overflow', game.buttons.some((b) => /start|play|tap|launch|go\b|begin|run/i.test(b)) && game.overflow <= 0, { buttons: game.buttons.slice(0, 8), overflow: game.overflow });
  }

  // 5. The agent can take the source away.
  const exp = await fetch(`${BASE}/api/v1/projects/${projectId}/export`, { headers: { 'X-API-Key': key } });
  const zip = Buffer.from(await exp.arrayBuffer());
  check('source export is a zip', exp.status === 200 && zip.subarray(0, 2).toString() === 'PK', { status: exp.status, bytes: zip.length });

  // 6. Hosted MCP exposes the same recipe path.
  const mcp = await api('POST', '/api/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: { Accept: 'application/json, text/event-stream', Authorization: `Bearer ${key}` }, noKey: true });
  check('MCP codebase_start_build advertises recipe', mcp.status === 200 && /codebase_start_build/.test(mcp.text) && /"recipe"/.test(mcp.text), { status: mcp.status });

  // 7. Revoke.
  const rev = await asOwner('DELETE', `${BASE}/api/v1/api-keys/${prefix}`);
  await sleep(2000);
  const after = await api('GET', '/api/v1/whoami');
  check('a revoked key stops working', (rev.status === 200 || rev.status === 204) && after.status === 401, { revoke: rev.status, whoamiAfter: after.status });
  prefix = null;
} catch (err) {
  check('probe ran to the end', false, { error: err.message });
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
