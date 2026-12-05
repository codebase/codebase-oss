#!/usr/bin/env node
/**
 * Mobile layout sweep. Loads every route on a real device profile and reports
 * the defects that only show up on a phone: horizontal bleed, layout panes
 * that scroll sideways, sub-44px tap targets, controls buried under fixed
 * chrome, focus-zoom inputs, console/page errors.
 *
 *   node scripts/mobile-e2e.mjs [--device iphone13] [--routes /a,/b] [--shots]
 *
 * Devices: iphone13 | iphonese (320px, worst case) | pixel7 | ipadmini |
 * iphone13ls. Pair with scripts/mobile-flows.mjs, which drives interactions.
 */
import { chromium, devices } from 'playwright-core';
import { writeFileSync, mkdirSync } from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const has = (k) => process.argv.includes(k);
const BASE = arg('--base', 'http://localhost:3333').replace(/\/$/, '');
const OUT = arg('--out', '/tmp/mobile-e2e');
mkdirSync(OUT, { recursive: true });

const DEVICES = {
  iphone13: devices['iPhone 13'],
  iphonese: devices['iPhone SE'],
  pixel7: devices['Pixel 7'],
  ipadmini: devices['iPad Mini'],
  iphone13ls: devices['iPhone 13 landscape'],
};

const DEFAULT_ROUTES = [
  '/', '/create', '/projects', '/gallery', '/templates', '/pricing', '/login',
  '/chat', '/skills',
  '/changelog', '/frameworks', '/settings',
  '/docs', '/security', '/privacy', '/terms', '/waitlist',
];

/** Runs in-page. Keep it dependency-free. */
const AUDIT = () => {
  const de = document.documentElement;
  const out = { url: location.pathname, vw: innerWidth, vh: innerHeight, title: document.title };

  out.docOverflow = Math.max(0, de.scrollWidth - innerWidth);

  // Anything sticking out past the right edge, ignoring fixed chrome and
  // anything living inside a deliberate horizontal scroller.
  const inHScroller = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if ((ox === 'auto' || ox === 'scroll') && p.scrollWidth > p.clientWidth + 2) return true;
    }
    return false;
  };
  const bleed = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right <= innerWidth + 1 && r.left >= -1) continue;
    if (getComputedStyle(el).position === 'fixed') continue;
    if (inHScroller(el)) continue;
    const p = el.parentElement, pr = p && p.getBoundingClientRect();
    if (pr && pr.right > innerWidth + 1) continue; // report outermost only
    bleed.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 80),
      left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width),
      txt: (el.textContent || '').trim().slice(0, 40) });
    if (bleed.length > 10) break;
  }
  out.bleed = bleed;

  // Content wider than its box. A carousel with overflow-x:auto is a designed
  // affordance, so only two shapes count as defects: content escaping a box
  // that cannot scroll (overflow-x: visible), and a *layout* container that
  // scrolls sideways — that one means the page itself does not fit.
  const panes = [];
  for (const el of document.querySelectorAll('body, body *')) {
    if (el.scrollWidth <= el.clientWidth + 2) continue;
    if (el.clientWidth < 120) continue;
    if (inHScroller(el)) continue; // already inside a designed scroller
    const ox = getComputedStyle(el).overflowX;
    const scrolls = ox === 'auto' || ox === 'scroll';
    const isLayoutRoot = el === document.body || el.tagName === 'MAIN' ||
      el.clientWidth >= innerWidth - 2;
    if (!scrolls) continue;        // non-scrollers are covered by `bleed`, and
    if (!isLayoutRoot) continue;   // a nested scroller is a designed carousel
    panes.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 70),
      clientW: el.clientWidth, scrollW: el.scrollWidth, over: el.scrollWidth - el.clientWidth,
      ox, kind: 'layout-scrolls-sideways' });
    if (panes.length > 6) break;
  }
  out.wideScrollPanes = panes;

  // Tap targets below the 44px platform guidance.
  const SEL = 'a[href],button,[role=button],[role=tab],[role=radio],[role=switch],[role=menuitem],input:not([type=hidden]),select,textarea,summary';
  const small = [], seen = new Set();
  for (const el of document.querySelectorAll(SEL)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.pointerEvents === 'none' || +cs.opacity < 0.05) continue;
    if (el.disabled) continue;
    const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('title') || '').trim().slice(0, 38) || '(unlabelled)';
    const eff = Math.min(r.width, r.height);
    if (eff >= 40) continue;
    const key = label + '|' + Math.round(r.width) + 'x' + Math.round(r.height);
    if (seen.has(key)) continue;
    seen.add(key);
    small.push({ tag: el.tagName.toLowerCase(), label, w: Math.round(r.width), h: Math.round(r.height) });
  }
  out.smallTargets = small.slice(0, 20);
  out.smallTargetCount = small.length;

  // Controls a thumb cannot reach: on-screen, but something else (a consent
  // bar, a sticky footer) wins the hit test at their centre.
  //
  // An element scrolled out of an inner pane still reports an on-screen rect —
  // Mantine's ScrollArea scrolls by transform, so its clipped children claim
  // viewport coordinates they are not painted at. Clipping the rect against
  // every scrollable ancestor is what separates "buried" from "not there".
  const clippedOut = (el, r) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflow === 'visible' && cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const pr = p.getBoundingClientRect();
      if (r.bottom <= pr.top || r.top >= pr.bottom || r.right <= pr.left || r.left >= pr.right) return true;
    }
    return false;
  };
  const occluded = [];
  for (const el of document.querySelectorAll(SEL)) {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.pointerEvents === 'none' || +cs.opacity < 0.05) continue;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    if (clippedOut(el, r)) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (hit && (el.contains(hit) || hit.contains(el))) continue;
    occluded.push({
      tag: el.tagName.toLowerCase(),
      label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 34) || '(unlabelled)',
      by: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className || '').slice(0, 40)}` : 'nothing (null hit)',
    });
    if (occluded.length > 8) break;
  }
  out.occluded = occluded;

  // Inputs under 16px trigger iOS focus-zoom.
  const zoomy = [];
  for (const el of document.querySelectorAll('input:not([type=hidden]),textarea,select')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 16) zoomy.push({ tag: el.tagName.toLowerCase(), fs,
      label: (el.getAttribute('aria-label') || el.placeholder || el.name || '').slice(0, 30) });
    if (zoomy.length > 8) break;
  }
  out.iosZoomInputs = zoomy;

  const txt = document.body.innerText;
  out.bodyLen = txt.length;
  out.crash = ['Application error', 'Unhandled Runtime Error', 'This page could not be found',
    'Internal Server Error', 'ChunkLoadError', 'client-side exception']
    .filter((m) => txt.includes(m));
  return out;
};

const dName = arg('--device', 'iphone13');
const device = DEVICES[dName];
if (!device) { console.error('unknown device', dName, Object.keys(DEVICES)); process.exit(2); }
const routes = arg('--routes', '') ? arg('--routes', '').split(',') : DEFAULT_ROUTES;

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ ...device, baseURL: BASE });
const results = [];

for (const path of routes) {
  const page = await ctx.newPage();
  const consoleErrors = [], pageErrors = [], failedReqs = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 200)));
  page.on('requestfailed', (r) => failedReqs.push(`${r.method()} ${r.url().slice(0, 90)} ${r.failure()?.errorText || ''}`));
  const rec = { path, device: dName };
  try {
    const resp = await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 90000 });
    rec.status = resp?.status() ?? 0;
    // `.is-touch` / `.is-ios` land in a post-hydration effect; measuring before
    // that reads desktop values and reports touch defects that do not exist.
    await page.waitForFunction(
      () => document.documentElement.dataset.hydrated === 'true', null, { timeout: 30000 },
    ).catch(() => { rec.notHydrated = true; });
    await page.waitForTimeout(2200);
    rec.finalUrl = new URL(page.url()).pathname;
    Object.assign(rec, await page.evaluate(AUDIT));
    // Occlusion at scroll-top is usually transient — scroll down and the
    // control clears the fixed bar. What matters is what is STILL buried once
    // the page is scrolled to its end, because that can never be cleared.
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(900);
    const atEnd = await page.evaluate(AUDIT);
    rec.occludedAtEnd = atEnd.occluded;
    rec.occludedTransient = rec.occluded?.length ?? 0;
    rec.occluded = atEnd.occluded;
    if (has('--shots')) {
      const f = `${OUT}/${dName}${path.replace(/\W+/g, '_') || '_root'}.png`;
      await page.screenshot({ path: f });
      rec.shot = f;
    }
  } catch (e) {
    rec.error = String(e.message).split('\n')[0].slice(0, 160);
  }
  // Ignore the dev-server's own HMR/websocket noise.
  rec.consoleErrors = consoleErrors.filter((t) => !/_next\/static|hot-update|HMR|websocket/i.test(t)).slice(0, 6);
  rec.pageErrors = pageErrors.slice(0, 6);
  rec.failedReqs = failedReqs.filter((t) => !/_next\/|hot-update/.test(t)).slice(0, 6);
  results.push(rec);
  await page.close();

  const flags = [];
  if (rec.error) flags.push(`NAV_ERR ${rec.error}`);
  if (rec.crash?.length) flags.push(`CRASH ${rec.crash.join(',')}`);
  if (rec.docOverflow > 1) flags.push(`DOC_OVERFLOW +${rec.docOverflow}px`);
  if (rec.wideScrollPanes?.length) flags.push(`WIDE_PANE ${rec.wideScrollPanes.map((p) => p.cls.slice(0, 22) + ':' + (p.scrollW - p.clientW)).join(' ')}`);
  if (rec.bleed?.length) flags.push(`BLEED ${rec.bleed.length}`);
  if (rec.occluded?.length) flags.push(`OCCLUDED ${rec.occluded.length} (${rec.occluded[0].label} by ${rec.occluded[0].by.slice(0, 28)})`);
  if (rec.pageErrors.length) flags.push(`JS_ERR ${rec.pageErrors[0].slice(0, 70)}`);
  if (rec.consoleErrors.length) flags.push(`CONSOLE ${rec.consoleErrors.length}`);
  if (rec.status && rec.status >= 400) flags.push(`HTTP ${rec.status}`);
  console.log(`${flags.length ? '✗' : '✓'} ${path.padEnd(16)} ${String(rec.status).padStart(3)} ` +
    `tap<44:${String(rec.smallTargetCount ?? '-').padStart(3)} zoom:${rec.iosZoomInputs?.length ?? 0} ` +
    `len:${String(rec.bodyLen ?? 0).padStart(6)} ${flags.join(' | ')}`);
}

writeFileSync(`${OUT}/../e2e-${dName}.json`, JSON.stringify(results, null, 1));
await browser.close();
console.log(`\nwrote e2e-${dName}.json`);
