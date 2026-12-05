#!/usr/bin/env node
/**
 * Real mobile (Pixel 7) smoke of the live site. Loads key routes, captures
 * console/page errors, checks for the elements a mobile user needs, and
 * screenshots each. Read the verdict + /tmp/mobile-*.png.
 *
 *   node scripts/mobile-smoke.mjs [--base https://codebase.design]
 */
import { chromium, devices } from 'playwright-core';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const BASE = (arg('--base', 'https://codebase.design')).replace(/\/$/, '');
const pixel = devices['Pixel 7'];

const ROUTES = [
  { name: 'landing', path: '/', wantText: null },
  { name: 'login', path: '/login', wantText: null },
  { name: 'signin', path: '/sign-in', wantText: null },
  { name: 'easymode', path: '/workspace?mode=easy', wantText: null },
  { name: 'workspace-default', path: '/workspace', wantText: null },
];

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ ...pixel });
const results = [];

for (const r of ROUTES) {
  const page = await ctx.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 180)); });
  page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 180)));
  let status = 0, finalUrl = '', overflowX = false, viewportTag = false, tapTargets = 0;
  try {
    const resp = await page.goto(`${BASE}${r.path}`, { waitUntil: 'networkidle', timeout: 30000 });
    status = resp?.status() ?? 0;
    await page.waitForTimeout(1500); // let client JS settle
    finalUrl = page.url().replace(BASE, '');
    // horizontal overflow = broken mobile layout
    overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    viewportTag = await page.evaluate(() => !!document.querySelector('meta[name="viewport"]'));
    // count tappable things (buttons/links/inputs) as a rough "is there a usable UI"
    tapTargets = await page.evaluate(() => document.querySelectorAll('button, a[href], input, textarea, [role="button"]').length);
    await page.screenshot({ path: `/tmp/mobile-${r.name}.png`, fullPage: false });
  } catch (e) {
    pageErrors.push(`NAV FAIL: ${String(e.message).slice(0, 120)}`);
  }
  results.push({ ...r, status, finalUrl, overflowX, viewportTag, tapTargets, consoleErrors, pageErrors });
  await page.close();
}
await browser.close();

console.log(`\n=== MOBILE SMOKE (Pixel 7) vs ${BASE} ===\n`);
for (const r of results) {
  const flags = [];
  if (r.overflowX) flags.push('HORIZ-OVERFLOW');
  if (!r.viewportTag) flags.push('NO-VIEWPORT-META');
  if (r.pageErrors.length) flags.push(`PAGEERR(${r.pageErrors.length})`);
  if (r.consoleErrors.length) flags.push(`CONSOLE-ERR(${r.consoleErrors.length})`);
  if (r.tapTargets < 3) flags.push('FEW-TAP-TARGETS');
  const verdict = flags.length === 0 ? 'OK' : flags.join(' ');
  console.log(`[${r.name}] ${r.path} -> ${r.status}  final=${r.finalUrl}  taps=${r.tapTargets}  ${verdict}`);
  for (const e of r.pageErrors) console.log(`    pageerror: ${e}`);
  for (const e of r.consoleErrors.slice(0, 4)) console.log(`    console:   ${e}`);
}
console.log('\nscreenshots: /tmp/mobile-<name>.png');
