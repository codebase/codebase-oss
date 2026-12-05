#!/usr/bin/env node
/**
 * Mobile interaction flows. Real touch taps on a real device profile — proves
 * features WORK on a phone, where mobile-e2e.mjs only proves they render.
 *
 *   node scripts/mobile-flows.mjs [--device iphone13] [--project <id>]
 */
import { chromium, devices } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const BASE = arg('--base', 'http://localhost:3333').replace(/\/$/, '');
const OUT = arg('--out', '/tmp/mobile-flows');
mkdirSync(OUT, { recursive: true });

const DEVICES = {
  iphone13: devices['iPhone 13'], iphonese: devices['iPhone SE'],
  pixel7: devices['Pixel 7'], ipadmini: devices['iPad Mini'],
};
const dName = arg('--device', 'iphone13');
const PROJECT = arg('--project', '');
// The app's mobile breakpoint is 768px (useBreakpoint: isMobile = < 48em).
// At or above it a tablet is *supposed* to get the desktop shell — no burger,
// no Chat/Build tabs — so asserting the phone layout there tests nothing.
const PHONE = (DEVICES[dName]?.viewport?.width ?? 390) < 768;

const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};
const skip = (name, why) => {
  results.push({ name, ok: true, skipped: true, detail: why });
  console.log(`◦ SKIP ${name} — ${why}`);
};

/** Tap the true centre of an element, asserting hit-testing actually reaches it.
 *  A control covered by a sticky bar is "visible" to Playwright but dead to a
 *  thumb, so we check elementFromPoint before dispatching the touch. */
async function tapReal(page, locator, label) {
  const box = await locator.boundingBox();
  if (!box) { record(label, false, 'no bounding box (not rendered)'); return false; }
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const hit = await page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py);
    return el ? { tag: el.tagName, cls: String(el.className || '').slice(0, 50) } : null;
  }, [x, y]);
  const reaches = await locator.evaluate((node, pt) => {
    const el = document.elementFromPoint(pt[0], pt[1]);
    return !!el && (node.contains(el) || el.contains(node));
  }, [x, y]);
  if (!reaches) {
    record(label, false, `centre (${Math.round(x)},${Math.round(y)}) hits ${hit?.tag}.${hit?.cls} — occluded`);
    return false;
  }
  await page.touchscreen.tap(x, y);
  return true;
}

/** Measure the area a thumb can actually land on, not the element's own box.
 *  A control may render a 34px glyph while a ::after pseudo-element extends the
 *  hit region to 44px — geometry alone would fail it, so probe the hit test. */
async function touchReach(page, locator, limit = 30) {
  return locator.evaluate((node, max) => {
    const b = node.getBoundingClientRect();
    const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    const owns = (x, y) => {
      const el = document.elementFromPoint(x, y);
      return !!el && (node.contains(el) || el.contains(node));
    };
    const grow = (dx, dy) => {
      let n = 0;
      while (n < max && owns(cx + dx * (n + 1), cy + dy * (n + 1))) n += 1;
      return n;
    };
    // +1 for the centre pixel itself, which both grow() calls exclude.
    return { w: grow(-1, 0) + grow(1, 0) + 1, h: grow(0, -1) + grow(0, 1) + 1 };
  }, limit);
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ ...DEVICES[dName], baseURL: BASE });
const page = await ctx.newPage();
const jsErrors = [];
page.on('pageerror', (e) => jsErrors.push(String(e.message).slice(0, 140)));

const shot = (n) => page.screenshot({ path: `${OUT}/${dName}-${n}.png` }).catch(() => {});
const settle = (ms = 1500) => page.waitForTimeout(ms);

/** PlatformClass adds `.is-touch` / `.is-ios` in a post-hydration effect, and
 *  the touch CSS hangs off those classes. Measuring before hydration reads the
 *  desktop values and reports phantom failures, so wait for the marker the app
 *  already sets rather than guessing with a timeout. */
const hydrated = () => page.waitForFunction(
  () => document.documentElement.dataset.hydrated === 'true', null, { timeout: 30000 },
).catch(() => {});

// Chrome only honours Playwright's hasTouch for some device descriptors — the
// Android profiles come up with maxTouchPoints 0, i.e. not a touch device at
// all, and PlatformClass then correctly withholds `.is-touch`. Asking the page
// whether it marked itself as touch — rather than probing the emulator once up
// front — keeps the gate consistent with the rules actually being asserted.
const isTouch = () => page.evaluate(() =>
  document.documentElement.classList.contains('is-touch')).catch(() => false);

// ── 1. Marketing nav drawer ────────────────────────────────────────────────
try {
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await hydrated();
  await settle(2500);
  const burger = page.locator('[aria-label="Open navigation menu"]').first();
  if (!PHONE) {
    // Mantine's hiddenFrom hides with CSS, so the node stays in the DOM —
    // presence proves nothing, visibility is the actual contract.
    const shown = await burger.isVisible().catch(() => false);
    record('nav: tablet shows desktop nav, not the burger', !shown,
      `${DEVICES[dName].viewport.width}px >= 768px breakpoint`);
  } else if (await burger.count()) {
    const box = await burger.boundingBox();
    const reach = await touchReach(page, burger);
    const geom = `hit area ${reach.w}x${reach.h} (glyph box ${box ? Math.round(box.width) + 'x' + Math.round(box.height) : '?'})`;
    if (await isTouch()) record('nav: burger meets 44px touch target', reach.w >= 44 && reach.h >= 44, geom);
    else skip('nav: burger meets 44px touch target', `no touch emulation; ${geom}`);
    if (await tapReal(page, burger, 'nav: burger tap reaches control')) {
      await settle(1200);
      const drawerLinks = await page.locator('.mantine-Drawer-content a, [role=dialog] a').count();
      record('nav: drawer opens with links', drawerLinks > 0, `${drawerLinks} links`);
      await shot('nav-drawer');
      // does it close?
      const closeBtn = page.locator('.mantine-Drawer-close, [aria-label="Close"]').first();
      if (await closeBtn.count()) {
        await tapReal(page, closeBtn, 'nav: close button reachable');
        await settle(900);
        record('nav: drawer closes', await page.locator('.mantine-Drawer-content').count() === 0
          || !(await page.locator('.mantine-Drawer-content').first().isVisible().catch(() => false)));
      } else {
        await page.keyboard.press('Escape'); await settle(700);
        record('nav: drawer closes (Escape)',
          !(await page.locator('.mantine-Drawer-content').first().isVisible().catch(() => false)));
      }
    }
  } else record('nav: burger present on landing', false, 'no [aria-label="Open navigation menu"]');
} catch (e) { record('nav drawer flow', false, String(e.message).slice(0, 110)); }

// ── 2. Create composer ─────────────────────────────────────────────────────
try {
  await page.goto('/create', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await hydrated();
  await settle(2500);
  const ta = page.locator('textarea').first();
  record('create: composer present', await ta.count() > 0);
  if (await ta.count()) {
    const fs = await ta.evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
    if (await isTouch()) record('create: composer font >=16px (no iOS zoom)', fs >= 16, `${fs}px`);
    else skip('create: composer font >=16px', `no touch emulation; raw ${fs}px`);
    await ta.tap();
    await page.keyboard.type('a todo app with dark mode');
    await settle(900);
    const typed = await ta.inputValue();
    record('create: typing works', typed.includes('todo'), JSON.stringify(typed.slice(0, 30)));
    // CTA must be on-screen and un-occluded with the keyboard notionally open
    const cta = page.locator('button:has-text("Start building")').first();
    if (await cta.count()) {
      const b = await cta.boundingBox();
      const vw = page.viewportSize().width;
      record('create: CTA fully inside viewport', !!b && b.x >= 0 && b.x + b.width <= vw + 1,
        b ? `x ${Math.round(b.x)}..${Math.round(b.x + b.width)} of ${vw}` : 'missing');
      record('create: CTA meets 44px touch target', !!b && b.height >= 44,
        b ? `h=${Math.round(b.height)}` : 'missing');
      await tapReal(page, cta, 'create: CTA tap reaches control');
    } else record('create: Start building CTA present', false);
    await shot('create-typed');
  }
  const docOver = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  record('create: no horizontal page overflow', docOver <= 1, `+${docOver}px`);
} catch (e) { record('create composer flow', false, String(e.message).slice(0, 110)); }

// ── 3. Workspace: Chat / Build tabs ────────────────────────────────────────
try {
  const wsPath = PROJECT ? `/workspace/${PROJECT}` : '/workspace';
  await page.goto(wsPath, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await hydrated();
  const seg = page.locator('.mantine-SegmentedControl-root').first();
  // The workspace mounts its panels well after hydration (project fetch, then
  // the panel tree), so wait on the control itself rather than a fixed delay —
  // a fixed delay just moves the flake around.
  await seg.waitFor({ state: 'attached', timeout: 30000 }).catch(() => {});
  await settle(2000);
  const hasTabs = await seg.count() > 0;
  if (!PHONE) {
    record('workspace: tablet keeps the desktop split, not phone tabs', !hasTabs,
      `${DEVICES[dName].viewport.width}px >= 768px breakpoint`);
  } else record('workspace: mobile Chat/Build tabs render', hasTabs, page.url().replace(BASE, ''));
  if (hasTabs && PHONE) {
    const b = await seg.boundingBox();
    const vh = page.viewportSize().height;
    record('workspace: tab bar sits inside viewport', !!b && b.y + b.height <= vh + 1,
      b ? `bottom=${Math.round(b.y + b.height)} of ${vh}` : '');
    const buildTab = page.locator('.mantine-SegmentedControl-label', { hasText: /^Build$/ }).first();
    if (await buildTab.count() && await tapReal(page, buildTab, 'workspace: Build tab tap reaches control')) {
      await settle(3000);
      // A project with no build has no iframe to show, so the contract is
      // "preview OR an explicit empty state" — a blank pane is the failure.
      const preview = await page.evaluate(() => {
        const f = document.querySelector('iframe');
        const r = f && f.getBoundingClientRect();
        const txt = document.body.innerText;
        return {
          iframe: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
          emptyState: /Preview will appear here|Start a build/i.test(txt),
        };
      });
      record('workspace: Build tab shows preview or empty state',
        (preview.iframe && preview.iframe.w > 100) || preview.emptyState,
        JSON.stringify(preview));
      await shot('workspace-build');
      const chatTab = page.locator('.mantine-SegmentedControl-label', { hasText: /^Chat$/ }).first();
      if (await tapReal(page, chatTab, 'workspace: Chat tab tap reaches control')) {
        await settle(2000);
        const composer = await page.locator('textarea').count();
        record('workspace: Chat tab restores composer', composer > 0, `${composer} textarea`);
      }
    }
    const burger = page.locator('[aria-label="Open menu"], [aria-label="Open navigation menu"]').first();
    if (await burger.count()) {
      const bb = await burger.boundingBox();
      const reach = await touchReach(page, burger);
      const geom = `hit area ${reach.w}x${reach.h} (glyph box ${bb ? Math.round(bb.width) + 'x' + Math.round(bb.height) : '?'})`;
      if (await isTouch()) record('workspace: burger meets 44px touch target', reach.w >= 44 && reach.h >= 44, geom);
      else skip('workspace: burger meets 44px touch target', `no touch emulation; ${geom}`);
    }
  }
  await shot('workspace-chat');
} catch (e) { record('workspace tab flow', false, String(e.message).slice(0, 110)); }

// ── 4. Projects search + gallery filter ────────────────────────────────────
for (const [path, label, sel] of [
  ['/projects', 'projects: search input accepts touch input', 'input[placeholder*="Search" i]'],
  ['/gallery', 'gallery: search input accepts touch input', 'input[placeholder*="Search" i]'],
]) {
  try {
    await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await hydrated();
  await settle(2500);
    const input = page.locator(sel).first();
    if (!(await input.count())) { record(label, false, 'input not found'); continue; }
    const fs = await input.evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
    await input.tap();
    await page.keyboard.type('test');
    await settle(700);
    const v = await input.inputValue();
    record(label, v === 'test', `value=${JSON.stringify(v)} font=${fs}px`);
    if (await isTouch()) record(`${path}: search font >=16px (no iOS zoom)`, fs >= 16, `${fs}px`);
    else skip(`${path}: search font >=16px`, `no touch emulation; raw ${fs}px`);
  } catch (e) { record(label, false, String(e.message).slice(0, 100)); }
}

// ── 5. Sticky chrome must not bury page content ────────────────────────────
try {
  await page.goto('/pricing', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await hydrated();
  await settle(2500);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await settle(1200);
  // Scrolled to the very end, no on-screen control may lose the hit test at
  // its own centre — that is the state a fixed bar can never be cleared from.
  const buried = await page.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll('a[href],button,input,textarea')) {
      const r = e.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      if (r.top < 0 || r.bottom > innerHeight) continue;
      const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (h && (e.contains(h) || h.contains(e))) continue;
      out.push(((e.getAttribute('aria-label') || e.textContent || '').trim() || '(unlabelled)').slice(0, 28));
    }
    return out;
  });
  record('pricing: nothing buried once scrolled to the end',
    buried.length === 0, buried.join(', '));
  await shot('pricing-bottom');
} catch (e) { record('sticky chrome check', false, String(e.message).slice(0, 100)); }

record('no uncaught JS errors during flows', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed on ${dName}`);
if (failed.length) { console.log('FAILED:'); failed.forEach((f) => console.log(`  - ${f.name}: ${f.detail}`)); }
process.exit(failed.length ? 1 : 0);
