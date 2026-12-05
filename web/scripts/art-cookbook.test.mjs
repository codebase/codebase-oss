#!/usr/bin/env node
/**
 * Executable documentation test for ART.md (the procedural-art cookbook).
 *
 * ART.md is the file that stops generated 3D games from being grey boxes — the
 * model copies its snippets almost verbatim, so a snippet that throws is worse
 * than no snippet at all. This test extracts every ```js fence from the
 * cookbook, concatenates them in document order, and runs the result in headless
 * Chromium against the REAL vendored Three.js build. A renamed or removed
 * three.js API breaks CI instead of breaking every game we generate.
 *
 * Also enforces that ART.md is byte-identical across the 3D scaffolds, for the
 * same reason scaffold-3d.test.mjs guards the shared kernel.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAFFOLDS = path.join(ROOT, 'scaffolding');

const withArt = fs.readdirSync(SCAFFOLDS, { withFileTypes: true })
  .filter((e) => e.isDirectory() && /^scaffold-3d(-|$)/.test(e.name))
  .map((e) => e.name)
  .filter((id) => fs.existsSync(path.join(SCAFFOLDS, id, 'ART.md')))
  .sort();

test('every 3D scaffold ships ART.md', () => {
  const all3d = fs.readdirSync(SCAFFOLDS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^scaffold-3d(-|$)/.test(e.name))
    .map((e) => e.name).sort();
  assert.deepEqual(withArt, all3d, 'ART.md must exist in every scaffold-3d-*');
});

test('ART.md is byte-identical across 3D scaffolds', () => {
  const [base, ...rest] = withArt;
  const ref = fs.readFileSync(path.join(SCAFFOLDS, base, 'ART.md'));
  for (const other of rest) {
    assert.ok(
      ref.equals(fs.readFileSync(path.join(SCAFFOLDS, other, 'ART.md'))),
      `ART.md drifted between ${base} and ${other}`,
    );
  }
});

/**
 * Locate a Chromium the installed playwright-core can drive. The pinned
 * revision often differs from what's in the cache, so resolve by glob rather
 * than trusting playwright's default path. Returns null when none is present
 * (a machine without browsers skips the render check instead of failing).
 * @returns {string | null}
 */
function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = path.join(process.env.HOME || '', '.cache', 'ms-playwright');
  if (!fs.existsSync(cache)) return null;
  const candidates = fs.readdirSync(cache)
    .filter((d) => d.startsWith('chromium'))
    .sort()
    .reverse()
    .flatMap((d) => [
      path.join(cache, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      path.join(cache, d, 'chrome-linux64', 'chrome'),
    ]);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

/** Pull fenced ```js blocks out of the markdown, in document order. */
function jsFences(md) {
  return [...md.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);
}

test('every ART.md snippet executes against the vendored three.js', async (t) => {
  const scaffold = withArt[0];
  const dir = path.join(SCAFFOLDS, scaffold);
  const snippets = jsFences(fs.readFileSync(path.join(dir, 'ART.md'), 'utf8'));
  assert.ok(snippets.length >= 8, `expected the cookbook to carry snippets, got ${snippets.length}`);

  const executablePath = findChromium();
  if (!executablePath) {
    t.skip('no Chromium available — run `npx playwright install chromium`');
    return;
  }

  // Externals the prose refers to but does not define (they come from the game
  // or the kernel). Everything else must be self-contained in the snippets.
  const preamble = `
    const engine = { scene: new THREE.Scene() };
    const color = 0x8fd3ff, accent = 0xff4d6d;
    const body = new THREE.MeshStandardMaterial({ color });
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x776655 });
  `;

  // Serve the scaffold so the import map + relative vendor imports resolve
  // exactly as they do in the real preview sandbox.
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]);
    const file = path.join(dir, rel === '/' ? '/__art.html' : rel);
    if (!file.startsWith(dir)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, {
        'Content-Type': file.endsWith('.js') ? 'text/javascript' : 'text/html',
      }).end(buf);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = /** @type {{ port: number }} */ (server.address()).port;

  const harness = path.join(dir, '__art.html');
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"./vendor/three.module.js"}}</script>
<canvas id="c"></canvas>
<script type="module">
import * as THREE from 'three';
window.__result = { ok: false, error: null };
try {
  ${preamble}
${snippets.join('\n\n')}
  window.__result.ok = true;
} catch (e) {
  window.__result.error = (e && e.stack) || String(e);
}
</script>`);

  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    /** @type {string[]} */
    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
    const result = await page.evaluate(() => /** @type {any} */ (window).__result);

    assert.equal(result.error, null, `ART.md snippet threw:\n${result.error}`);
    assert.equal(result.ok, true, 'ART.md snippets did not run to completion');
    assert.deepEqual(consoleErrors, [], 'ART.md snippets logged console errors');
    t.diagnostic(`${snippets.length} snippets executed clean against vendored three.js`);
  } finally {
    await browser.close();
    fs.rmSync(harness, { force: true });
    server.close();
  }
});
