#!/usr/bin/env node
/**
 * Screenshot a running frontend route in both colour schemes and at a narrow
 * width. Exists because the Playwright MCP in this environment looks for
 * Chrome at a path that is not installed, while the repo already vendors a
 * Chromium through the Playwright cache — verify-game.mjs finds it the same way.
 *
 * Usage: node scripts/shoot-studio.mjs <url> <outDir> [width] [height]
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { findChromium } from './verify-game.mjs';

const [url, outDir, w = '1440', h = '900'] = process.argv.slice(2);
if (!url || !outDir) {
  console.error('usage: shoot-studio.mjs <url> <outDir> [width] [height]');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const executablePath = findChromium();
if (!executablePath) throw new Error('no Chromium found — set CHROMIUM_PATH');

const browser = await chromium.launch({
  executablePath,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});

const shots = [
  { name: 'dark', scheme: 'dark', width: Number(w), height: Number(h) },
  { name: 'light', scheme: 'light', width: Number(w), height: Number(h) },
  { name: 'narrow', scheme: 'dark', width: 900, height: 800 },
];

const allErrors = [];
for (const shot of shots) {
  const ctx = await browser.newContext({
    colorScheme: shot.scheme,
    viewport: { width: shot.width, height: shot.height },
    deviceScaleFactor: 1,
  });
  // Mantine forces defaultColorScheme="dark", so the OS preference alone never
  // flips light-dark(). Seed its stored preference the way the theme toggle
  // does, or a "light" shot is just the dark one again.
  await ctx.addInitScript((scheme) => {
    try { window.localStorage.setItem('mantine-color-scheme-value', scheme); } catch { /* ignore */ }
  }, shot.scheme);

  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  await page.goto(url, { waitUntil: 'networkidle', timeout: 45_000 }).catch((e) => {
    errors.push(`goto: ${e.message}`);
  });
  await page.waitForTimeout(1200);

  const file = path.join(outDir, `studio-${shot.name}.png`);
  await page.screenshot({ path: file });
  console.log(`${shot.name.padEnd(7)} → ${file}  (${errors.length} console errors)  url=${page.url()}`);
  if (errors.length) allErrors.push(`── ${shot.name} ──\n${errors.slice(0, 12).join('\n')}`);
  await ctx.close();
}

if (allErrors.length) console.log(`\n${allErrors.join('\n\n')}`);
await browser.close();
