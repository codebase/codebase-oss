#!/usr/bin/env node
/**
 * Publish probe — the hosted-site lifecycle an agent can drive, end to end, on
 * a live release: build → publish → leak check → change → republish → list →
 * rollback → unpublish → revoke. Publishes a throwaway site briefly and always
 * unpublishes it at the end. A Codebase publish answers 202 `building` and is
 * polled until ready or error before the site is checked.
 *
 *   CODEBASE_SMOKE_AUTH=<storageState.json> [CODEBASE_SMOKE_BASE=<url>] node web/scripts/publish-probe.mjs
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const AUTH = process.env.CODEBASE_SMOKE_AUTH ? path.resolve(process.env.CODEBASE_SMOKE_AUTH) : '';
if (!AUTH || !existsSync(AUTH)) { console.error('CODEBASE_SMOKE_AUTH must point at a signed-in storageState.'); process.exit(2); }
const BASE = (process.env.CODEBASE_SMOKE_BASE || 'https://codebase.design').replace(/\/+$/, '');
const TERMINAL = ['completed', 'failed', 'cancelled', 'rejected'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (step, data) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${step}`, data === undefined ? '' : JSON.stringify(data));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: Boolean(ok) }); log(`${ok ? 'PASS' : 'FAIL'} ${name}`, detail); };

const browser = await chromium.launch({ channel: process.env.CODEBASE_SMOKE_BROWSER_CHANNEL || 'chrome', headless: true });
const page = await (await browser.newContext({ storageState: AUTH })).newPage();
await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' });
const asOwner = (method, url, body) => page.evaluate(async ({ method, url, body }) => {
  const res = await fetch(url, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
}, { method, url, body });

let key = null; let prefix = null;
const api = async (method, url, { body, headers = {} } = {}) => {
  const res = await fetch(`${BASE}${url}`, { method, headers: { 'X-API-Key': key, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};
async function waitForBuild(sessionId) {
  const deadline = Date.now() + 20 * 60_000; let last = null;
  while (Date.now() < deadline) {
    const r = await api('GET', `/api/v1/builds/${sessionId}/status`); last = r.json;
    if (r.status === 200 && TERMINAL.includes(last?.status)) return last;
    await sleep(10_000);
  }
  return last;
}
// POST a Codebase publish and poll it to its result. Returns { accepted, final }.
async function publishAndWait() {
  const accepted = await api('POST', '/api/v1/deploys', { body: { projectId, provider: 'codebase' } });
  if (accepted.status !== 202) return { accepted, final: accepted.json };
  const poll = accepted.json?.poll || `/api/v1/deploys/codebase/${encodeURIComponent(accepted.json?.deployId)}`;
  const deadline = Date.now() + 15 * 60_000; let final = accepted.json;
  while (Date.now() < deadline) {
    await sleep(5000);
    const r = await api('GET', poll);
    if (r.status === 200) final = r.json;
    if (final?.status === 'ready' || final?.status === 'error') break;
  }
  log('publish finished', { deployId: final?.deployId, status: final?.status, code: final?.code, message: final?.message });
  return { accepted, final };
}
const pick = (o, ...ks) => { for (const k of ks) if (o && o[k] != null) return o[k]; return null; };
// Read the site as a browser renders it: React/Next apps fill their content in with JS.
const siteGet = async (url) => {
  const ctx = await browser.newContext();
  try {
    const tab = await ctx.newPage();
    const res = await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await tab.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
    const text = await tab.evaluate(() => document.body?.innerText || '');
    return { status: res?.status() ?? 0, text };
  } finally { await ctx.close(); }
};
// Which scaffold to publish. Default is a plain static site; set a built scaffold
// (scaffold-react, scaffold-next, scaffold-base) to exercise the fresh production build.
const SCAFFOLD = process.env.CODEBASE_PUBLISH_SCAFFOLD || 'scaffold-vanilla-minimal';

let projectId = null; let siteUrl = null;
try {
  const created = await asOwner('POST', `${BASE}/api/v1/api-keys`, {
    name: `publish probe ${new Date().toISOString().slice(0, 16)}`,
    scopes: ['builds:write', 'builds:read', 'projects:read', 'deploys:read', 'deploys:write'],
    expiresInDays: 1, budgetCredits: 400,
  });
  key = created.json?.key || created.json?.apiKey || null; prefix = created.json?.prefix || created.json?.keyPrefix || null;
  check('owner creates a key with deploy permission', Boolean(key && prefix), { status: created.status });
  if (!key) throw new Error('no key');

  const marker1 = `probe-v1-${Date.now()}`;
  const start = await api('POST', '/api/v1/builds', { body: { prompt: `A one-page site with a heading that reads exactly "${marker1}" and a short paragraph.`, scaffold: SCAFFOLD }, headers: { 'Idempotency-Key': marker1 } });
  projectId = start.json?.projectId;
  check(`build accepted (${SCAFFOLD})`, start.status === 202 && projectId, { status: start.status, error: start.json?.error });
  if (!projectId) throw new Error('no project');
  const b1 = await waitForBuild(start.json.sessionId);
  check('build completes', b1?.status === 'completed', { status: b1?.status });

  const keyless = await fetch(`${BASE}/api/v1/deploys`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, provider: 'codebase' }) });
  check('publishing without a key is refused', keyless.status === 401 || keyless.status === 403, { status: keyless.status });

  const p1 = await publishAndWait();
  const dep1 = pick(p1.accepted.json, 'deployId', 'id');
  check('publish answers 202 building with a poll path', p1.accepted.status === 202 && p1.accepted.json?.status === 'building' && p1.accepted.json?.poll,
    { status: p1.accepted.status, body: p1.accepted.json });
  siteUrl = p1.final?.status === 'ready' ? pick(p1.final, 'url', 'publicUrl', 'siteUrl') : null;
  check('first publish polls to ready with the site url', dep1 && siteUrl, { dep1, siteUrl, status: p1.final?.status, code: p1.final?.code, message: p1.final?.message || p1.final?.error });
  if (!dep1 || !siteUrl) throw new Error('publish failed');

  await sleep(3000);
  const live1 = await siteGet(siteUrl);
  check('site serves the first build', live1.status === 200 && live1.text.includes(marker1), { status: live1.status, url: siteUrl });
  const leaks = {};
  for (const f of ['package.json', 'README.md', 'DESIGN.md', '.codebase/scaffold-manifest.json', 'AGENTS.md']) {
    const r = await fetch(new URL(f, siteUrl)); const t = await r.text();
    leaks[f] = r.status === 200 && !/<html/i.test(t) ? 'LEAKED' : r.status;
  }
  check('project files are not published', !Object.values(leaks).includes('LEAKED'), leaks);

  const marker2 = `probe-v2-${Date.now()}`;
  const mod = await api('POST', '/api/v1/builds', { body: { projectId, prompt: `Change the heading text to exactly "${marker2}". Change nothing else.` }, headers: { 'Idempotency-Key': marker2 } });
  const b2 = await waitForBuild(mod.json?.sessionId);
  check('change build completes', b2?.status === 'completed', { status: b2?.status });
  const p2 = await publishAndWait();
  const dep2 = pick(p2.accepted.json, 'deployId', 'id');
  await sleep(3000);
  const live2 = await siteGet(siteUrl);
  check('republish serves a fresh build', p2.final?.status === 'ready' && live2.text.includes(marker2), { status: p2.final?.status, dep2, code: p2.final?.code });

  const list = await api('GET', `/api/v1/projects/${projectId}/deploys`);
  const deploys = list.json?.deploys || [];
  check('deploy history lists both publishes with one live', list.status === 200 && deploys.length >= 2 && deploys.filter((d) => d.live || d.isLive).length === 1,
    { status: list.status, n: deploys.length, live: deploys.filter((d) => d.live || d.isLive).map((d) => pick(d, 'deployId', 'id')) });

  const rb = await api('POST', `/api/v1/deploys/${encodeURIComponent(dep1)}/rollback`);
  await sleep(3000);
  const live3 = await siteGet(siteUrl);
  check('rollback serves the first build again', rb.status === 200 && live3.text.includes(marker1) && !live3.text.includes(marker2), { status: rb.status, code: rb.json?.code });

  const un = await api('DELETE', `/api/v1/projects/${projectId}/site`);
  await sleep(3000);
  const gone = await siteGet(siteUrl);
  check('unpublish takes the site down', un.status === 200 && gone.status === 404, { unpublish: un.status, site: gone.status });
  siteUrl = null;

  const rev = await asOwner('DELETE', `${BASE}/api/v1/api-keys/${prefix}`);
  check('key revoked', rev.status === 200 || rev.status === 204, { status: rev.status });
  prefix = null;
} catch (err) {
  check('probe ran to the end', false, { error: err.message });
} finally {
  if (siteUrl && projectId && key) { const un = await api('DELETE', `/api/v1/projects/${projectId}/site`).catch(() => ({ status: 'error' })); log('cleanup unpublish', un.status); }
  if (prefix) { const rev = await asOwner('DELETE', `${BASE}/api/v1/api-keys/${prefix}`).catch(() => ({ status: 'error' })); log('cleanup revoke', rev.status); }
  key = null; await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; failed: ${failed.map((f) => f.name).join('; ')}` : ''}`);
  if (failed.length) process.exitCode = 1;
}
