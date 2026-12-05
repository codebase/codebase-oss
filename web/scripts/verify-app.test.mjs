#!/usr/bin/env node
/**
 * verify-app grades a page the way the health suite's play stage does. One
 * deliberately broken static page must produce every class of finding; one
 * clean page must pass. Skips (and says so) without a Chromium.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findChromium } from './verify-game.mjs';
import { verifyApp } from './verify-app.mjs';

const STATIC_MANIFEST = { projectType: 'static', previewMode: 'static', buildOutput: null, previewReadyPath: '/' };
const chromium = findChromium();

function stage(html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-app-'));
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  return dir;
}

const BROKEN = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>t</title>
<style>button,a{outline:none;box-shadow:none}.wide{width:1600px;height:10px}</style></head>
<body>
  <h1>Overview</h1><h3>Jumped</h3>
  <p>Edit src/App.tsx to get started.</p>
  <input id="q" type="text">
  <button id="b">Go</button>
  <a id="l" href="#x">link</a>
  <div class="wide"></div>
  <img src="missing.png" alt="">
  <script>console.error('boom'); undefinedFunction();</script>
</body></html>`;

const CLEAN = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clean</title>
<style>html,body{margin:0;max-width:100%}:focus-visible{outline:2px solid #2563eb}</style></head>
<body>
  <header><nav aria-label="Primary"><a href="#main">Home</a></nav></header>
  <main id="main"><h1>Clean</h1><h2>Section</h2>
    <label for="q">Search</label><input id="q" type="search">
    <button type="button">Save</button>
  </main>
</body></html>`;

test('a broken page produces every class of finding', { skip: chromium ? false : 'no Chromium' }, async () => {
  const dir = stage(BROKEN);
  try {
    const r = await verifyApp(dir, STATIC_MANIFEST);
    assert.equal(r.ok, false);
    const joined = r.errors.join('\n');
    assert.match(joined, /console: boom/);
    assert.match(joined, /pageerror: ReferenceError/);
    assert.match(joined, /horizontal overflow of \d+px/);
    assert.match(joined, /template copy on screen \("Edit src\/"\)/);
    assert.match(joined, /no <main> landmark/);
    assert.match(joined, /heading jumps h1 → h3/);
    assert.match(joined, /unlabelled controls: input#q/);
    assert.match(joined, /no visible focus style on button#b "Go", a#l "link"/);
    assert.match(joined, /axe .*\((?:serious|critical)/);
    // Both viewports graded; the phone one overflows too.
    assert.ok(r.viewports.desktop.overflow > 0 && r.viewports.phone.overflow > 0);
    assert.deepEqual(r.viewports.phone.landmarks, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a clean page passes at both widths', { skip: chromium ? false : 'no Chromium' }, async () => {
  const dir = stage(CLEAN);
  try {
    const r = await verifyApp(dir, STATIC_MANIFEST);
    assert.deepEqual(r.errors, []);
    assert.equal(r.ok, true);
    assert.deepEqual(r.landmarks, ['header', 'nav', 'main']);
    assert.deepEqual(r.headings.map((h) => h.level), [1, 2]);
    assert.equal(r.viewports.phone.tabbed, 2);
    assert.equal(r.axe.serious, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a static Next export is served from its output directory, never via next start', { skip: chromium ? false : 'no Chromium' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-app-export-'));
  try {
    fs.mkdirSync(path.join(dir, 'out'));
    fs.writeFileSync(path.join(dir, 'out', 'index.html'), CLEAN);
    // No package.json: `npm run start` would fail, so a pass proves the static path was taken.
    const r = await verifyApp(dir, { projectType: 'nextjs', previewMode: 'proxy', buildOutput: 'out', previewReadyPath: '/' });
    assert.equal(r.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a built scaffold must have been built before it can be served', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-app-unbuilt-'));
  try {
    await assert.rejects(
      verifyApp(dir, { ...STATIC_MANIFEST, projectType: 'built-frontend', buildOutput: 'dist' }),
      /dist\/index\.html not found/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
