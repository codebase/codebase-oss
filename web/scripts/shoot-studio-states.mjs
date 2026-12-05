#!/usr/bin/env node
/**
 * Screenshot the studio's interactive states.
 *
 * The frontend runs locally but the backend does not, so no real build can be
 * driven from here. Everything below is either genuinely interactive (the
 * scaffold picker, the drawers, accent adoption) or an explicitly faked
 * *layout* check — the two-column game state is forced by setting the same
 * data attribute the live preview would set, which exercises the CSS and
 * nothing else. Claims made from these shots must say which.
 *
 * Usage: node scripts/shoot-studio-states.mjs <baseUrl> <outDir>
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { findChromium } from './verify-game.mjs';

const [base, outDir] = process.argv.slice(2);
if (!base || !outDir) {
  console.error('usage: shoot-studio-states.mjs <baseUrl> <outDir>');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({
  colorScheme: 'dark',
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
await ctx.addInitScript(() => {
  try { window.localStorage.setItem('mantine-color-scheme-value', 'dark'); } catch { /* ignore */ }
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const shot = async (name) => {
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file });
  console.log(`  → ${name}`);
};

await page.goto(`${base}/studio`, { waitUntil: 'networkidle', timeout: 45_000 });
await page.waitForSelector('.gs', { timeout: 15_000 });
// The consent banner reserves a strip at the bottom of every shot; dismiss it
// so the composer is not competing with it for the eye.
await page.getByRole('button', { name: /decline|allow/i }).first().click().catch(() => {});
await page.waitForTimeout(400);

console.log('states:');
await page.click('.gs-pick-btn');
await page.waitForTimeout(350);
await shot('01-picker-open');

// Pick a coloured skeleton and confirm the accent propagates out of the tile
// into the composer chrome.
await page.click('.gs-tile[aria-pressed="false"]:has-text("3D Voxel")').catch(async () => {
  await page.click('.gs-grid .gs-tile:nth-child(13)');
});
await page.waitForTimeout(400);
await shot('02-scaffold-picked');

await page.click('.gs-rail-btn[aria-label="Health"]');
await page.waitForTimeout(350);
await shot('03-health-drawer');
await page.click('.gs-drawer-head .gs-tool');
await page.waitForTimeout(250);

// LAYOUT ONLY: force the state the live preview would produce, so the grid
// transition, the frame and the toolbar can be seen. No game is running.
await page.evaluate(() => {
  const gs = document.querySelector('.gs');
  if (gs) gs.setAttribute('data-game', '1');
  const frame = document.querySelector('.gs-frame');
  if (frame && !frame.querySelector('iframe')) {
    const el = document.createElement('div');
    el.style.cssText = 'width:100%;height:100%;background:'
      + 'radial-gradient(circle at 50% 40%, #1b3a5c, #07101c 70%);'
      + 'display:grid;place-items:center;color:#7fb3e0;font:12px system-ui';
    el.textContent = 'game surface (layout check — no live build)';
    frame.appendChild(el);
  }
});
await page.waitForTimeout(700);
await shot('04-game-layout');

await page.evaluate(() => {
  document.querySelector('.gs-frame')?.setAttribute('data-fit', 'tall');
});
await page.waitForTimeout(400);
await shot('05-portrait-framing');

console.log(errors.length ? `\npage errors:\n${errors.slice(0, 6).join('\n')}` : '\nno page errors');
await browser.close();
