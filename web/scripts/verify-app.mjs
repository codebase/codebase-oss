#!/usr/bin/env node
/**
 * Headless browser check for a built APP scaffold — the stage `verify-game`
 * is for games. A scaffold that installs, typechecks and builds can still
 * open on a console error, overflow a phone, show "Edit src/App.tsx", or
 * ship a form nobody can label; none of that is visible to a build step.
 *
 * Serves the staged project the way the platform does — the static tree, the
 * bundler's output directory (including a static Next export), or
 * `npm run start` for a server-rendered Next build — opens it at desktop
 * (1440×900) and phone (375×812) widths, and
 * asserts:
 *   - zero console errors and page errors
 *   - no horizontal overflow (document wider than the viewport)
 *   - no template copy (the denylist shared with the starter-file check)
 *   - a <main> landmark (header/nav/footer/aside are reported)
 *   - one h1, heading levels never skipping down (h1 → h3)
 *   - every input/select/textarea labelled, every button named
 *   - a visible focus style on buttons and links reached with Tab
 *   - axe-core WCAG 2 A/AA: no serious or critical violation (skipped, and
 *     said so, when axe-core is not installed in web/node_modules)
 *
 * Usage: node scripts/verify-app.mjs <staged-dir> [--shot out.png]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

import { findChromium } from './verify-game.mjs';
import { findStarterCopy } from '../scaffolding/_kit/check/starter-copy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AXE_PATH = path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js');

export const VIEWPORTS = Object.freeze([
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 375, height: 812 },
]);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.map': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain',
};

/** @returns {Promise<{ port: number, close: () => void }>} */
function serveStatic(root) {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(root, rel);
    if (!path.resolve(file).startsWith(path.resolve(root))) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(buf);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ port: /** @type {{ port: number }} */ (server.address()).port, close: () => server.close() });
  }));
}

async function freePort() {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = /** @type {{ port: number }} */ (server.address());
  await new Promise((r) => server.close(r));
  return port;
}

async function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await new Promise((resolve) => {
      const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode || 0); });
      req.on('error', () => resolve(0));
      req.setTimeout(2000, () => { req.destroy(); resolve(0); });
    });
    if (status >= 200 && status < 500) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`server at ${url} did not answer within ${timeoutMs} ms`);
}

/** `npm run start` with PORT, as the platform serves a proxy-mode scaffold. */
async function serveWithStart(dir, readyPath) {
  const port = await freePort();
  const child = spawn('npm', ['run', 'start'], {
    cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production' },
  });
  let output = '';
  child.stdout?.on('data', (d) => { output += d; });
  child.stderr?.on('data', (d) => { output += d; });
  const close = () => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  };
  try {
    await waitForHttp(`http://127.0.0.1:${port}${readyPath || '/'}`, 60_000);
  } catch (err) {
    close();
    throw new Error(`${err.message}: ${output.trim().split('\n').slice(-3).join(' | ')}`);
  }
  return { port, close };
}

/**
 * How the platform serves this scaffold once built: a dev-less file server
 * for static and bundled output, `npm run start` for a server-rendered app.
 * @param {string} dir @param {object} manifest
 */
export async function serveApp(dir, manifest) {
  const out = manifest.buildOutput ? path.join(dir, manifest.buildOutput) : dir;
  // A Next app with `output: "export"` builds to a static tree (`out/`) that
  // `next start` refuses to serve; only a server-rendered build needs the server.
  if (manifest.projectType === 'nextjs' && !fs.existsSync(path.join(out, 'index.html'))) {
    return serveWithStart(dir, manifest.previewReadyPath);
  }
  if (!fs.existsSync(path.join(out, 'index.html'))) {
    throw new Error(`${path.relative(dir, out) || '.'}/index.html not found — build first`);
  }
  return serveStatic(out);
}

/** The checks run in the page; one object back so a failure names its check. */
const PAGE_AUDIT = `(() => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const doc = document.documentElement;
  const overflow = doc.scrollWidth - doc.clientWidth;
  const roles = { header: 'banner', nav: 'navigation', main: 'main', footer: 'contentinfo', aside: 'complementary' };
  const landmarks = Object.entries(roles).filter(([tag, role]) => document.querySelector(tag + ', [role="' + role + '"]')).map(([tag]) => tag);
  const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(visible).map((h) => ({ level: Number(h.tagName[1]), text: (h.textContent || '').trim().slice(0, 60) }));
  const unlabelled = [];
  for (const el of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    if (!visible(el)) continue;
    const labelled = el.labels?.length > 0 || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.closest('label');
    if (!labelled) unlabelled.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.name ? '[name=' + el.name + ']' : ''));
  }
  for (const el of document.querySelectorAll('button, [role="button"]')) {
    if (!visible(el)) continue;
    const named = (el.textContent || '').trim() || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title') || el.querySelector('img[alt], svg[aria-label], [aria-label]');
    if (!named) unlabelled.push('button' + (el.id ? '#' + el.id : '') + ' (no name)');
  }
  return { overflow, landmarks, headings, unlabelled, text: document.body.innerText || '' };
})()`;

/** Visible focus: the focused element's outline or box-shadow differs from its blurred state. */
const FOCUS_PROBE = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const tag = el.tagName.toLowerCase();
  if (tag !== 'button' && tag !== 'a') return { tag, skip: true };
  const focused = getComputedStyle(el);
  const f = { outline: focused.outlineStyle !== 'none' && parseFloat(focused.outlineWidth) > 0 ? focused.outline : '', shadow: focused.boxShadow };
  el.blur();
  const blurred = getComputedStyle(el);
  const b = { outline: blurred.outlineStyle !== 'none' && parseFloat(blurred.outlineWidth) > 0 ? blurred.outline : '', shadow: blurred.boxShadow };
  el.focus();
  const visible = (f.outline && f.outline !== b.outline) || (f.shadow !== 'none' && f.shadow !== b.shadow);
  return { tag, id: el.id, text: (el.textContent || '').trim().slice(0, 30), visible };
})()`;

/** @param {string[]} errors @param {{ level: number, text: string }[]} headings */
function checkHeadings(errors, headings, where) {
  const h1s = headings.filter((h) => h.level === 1);
  if (h1s.length !== 1) errors.push(`${where}: expected one h1, found ${h1s.length}`);
  for (let i = 1; i < headings.length; i += 1) {
    if (headings[i].level > headings[i - 1].level + 1) {
      errors.push(`${where}: heading jumps h${headings[i - 1].level} → h${headings[i].level} ("${headings[i].text}")`);
      break;
    }
  }
}

/**
 * @param {string} dir staged, built project
 * @param {object} manifest the scaffold manifest
 * @param {{ shot?: string | null, tabStops?: number }} [opts]
 */
export async function verifyApp(dir, manifest, { shot = null, tabStops = 6 } = {}) {
  const executablePath = findChromium();
  if (!executablePath) throw new Error('no Chromium found — set CHROMIUM_PATH');
  const server = await serveApp(dir, manifest);
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  /** @type {string[]} */
  const errors = [];
  const result = { ok: false, errors, viewports: {}, axe: null, landmarks: [], headings: [] };
  try {
    for (const vp of VIEWPORTS) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      /** @type {string[]} */
      const consoleErrors = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e)}`));
      page.on('requestfailed', (r) => {
        // A cancelled request (navigation superseded, prefetch dropped) is not a
        // failure the user sees; a refused connection or a missing asset is.
        const reason = r.failure()?.errorText || '';
        if (reason === 'net::ERR_ABORTED') return;
        consoleErrors.push(`request failed: ${r.url()} (${reason})`);
      });
      await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);

      const audit = await page.evaluate(PAGE_AUDIT);
      const where = `${vp.name} ${vp.width}px`;
      for (const err of consoleErrors) errors.push(`${where}: console: ${err.slice(0, 200)}`);
      if (audit.overflow > 0) errors.push(`${where}: horizontal overflow of ${audit.overflow}px`);
      const copy = findStarterCopy(audit.text);
      if (copy) errors.push(`${where}: template copy on screen ("${copy}")`);
      // <main> is the one landmark every page owes a screen reader; header/nav
      // are reported (vanilla-minimal is a single <main> on purpose).
      if (!audit.landmarks.includes('main')) errors.push(`${where}: no <main> landmark`);
      checkHeadings(errors, audit.headings, where);
      if (audit.unlabelled.length) errors.push(`${where}: unlabelled controls: ${audit.unlabelled.join(', ')}`);

      // Reach buttons and links the way a keyboard user does.
      const focusFailures = [];
      let tabbed = 0;
      for (let i = 0; i < tabStops; i += 1) {
        await page.keyboard.press('Tab');
        const probe = await page.evaluate(FOCUS_PROBE);
        if (!probe) break;
        if (probe.skip) continue;
        tabbed += 1;
        if (!probe.visible) focusFailures.push(`${probe.tag}${probe.id ? `#${probe.id}` : ''}${probe.text ? ` "${probe.text}"` : ''}`);
      }
      if (focusFailures.length) errors.push(`${where}: no visible focus style on ${focusFailures.join(', ')}`);

      let axe = null;
      if (fs.existsSync(AXE_PATH)) {
        await page.addScriptTag({ path: AXE_PATH });
        const run = await page.evaluate(async () => {
          // @ts-ignore axe is injected
          const out = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } });
          return out.violations.map((v) => ({
            id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help,
            // Enough to find the element: its selector and axe's own reason.
            first: v.nodes[0] ? `${v.nodes[0].target.join(' ')} — ${(v.nodes[0].failureSummary || '').replace(/\s+/g, ' ').slice(0, 220)}` : '',
          }));
        });
        const serious = run.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        axe = { violations: run.length, serious: serious.length, ids: run.map((v) => `${v.id}(${v.impact})`) };
        for (const v of serious) errors.push(`${where}: axe ${v.id} (${v.impact}, ${v.nodes} node${v.nodes === 1 ? '' : 's'}): ${v.help} [${v.first}]`);
      }
      if (shot && vp.name === 'desktop') await page.screenshot({ path: shot, fullPage: true });

      result.viewports[vp.name] = {
        consoleErrors: consoleErrors.length, overflow: audit.overflow, copy, landmarks: audit.landmarks,
        headings: audit.headings.map((h) => h.level), unlabelled: audit.unlabelled.length, tabbed, focusFailures: focusFailures.length, axe,
      };
      if (vp.name === 'desktop') { result.landmarks = audit.landmarks; result.headings = audit.headings; result.axe = axe; }
      await page.close();
    }
    if (!fs.existsSync(AXE_PATH)) result.axe = { skipped: 'axe-core not installed in web/node_modules' };
    result.ok = errors.length === 0;
    return result;
  } finally {
    await browser.close();
    server.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: verify-app.mjs <staged-dir> [--shot f.png]'); process.exit(2); }
  const shotIdx = process.argv.indexOf('--shot');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.codebase', 'scaffold-manifest.json'), 'utf8'));
  const r = await verifyApp(dir, manifest, { shot: shotIdx > -1 ? process.argv[shotIdx + 1] : null });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}
