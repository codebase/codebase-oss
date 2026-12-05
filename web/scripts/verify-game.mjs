#!/usr/bin/env node
/**
 * Headless play-through check for a built game scaffold.
 *
 * Serves the scaffold's dist/ (Vite tier) or its source dir (zero-build tier),
 * boots it in Chromium, presses a key to leave the menu, plays for a few
 * seconds, and reports console errors plus whether anything was actually drawn.
 * A game that builds but renders a black screen is the most common failure and
 * `vite build` cannot see it.
 *
 * Usage: node scripts/verify-game.mjs <scaffold-dir> [--shot out.png] [--seconds 4]
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright-core';

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

/** @returns {string | null} */
export function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  // Playwright's browser cache: ~/.cache on Linux, ~/Library/Caches on macOS.
  const home = process.env.HOME || '';
  const cache = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(home, '.cache', 'ms-playwright'),
    path.join(home, 'Library', 'Caches', 'ms-playwright'),
  ].find((dir) => dir && fs.existsSync(dir));
  if (!cache) return null;
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return fs.readdirSync(cache)
    .filter((d) => d.startsWith('chromium'))
    .sort().reverse()
    .flatMap((d) => [
      path.join(cache, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      path.join(cache, d, 'chrome-linux64', 'chrome'),
      path.join(cache, d, `chrome-headless-shell-mac-${arch}`, 'chrome-headless-shell'),
      path.join(cache, d, `chrome-mac-${arch}`, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
      path.join(cache, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
    ])
    .find((p) => fs.existsSync(p)) || null;
}

/**
 * @param {string} scaffoldDir
 * @param {{ seconds?: number, shot?: string | null }} [opts]
 */
export async function verifyGame(scaffoldDir, { seconds = 4, shot = null } = {}) {
  const dist = path.join(scaffoldDir, 'dist');
  const root = fs.existsSync(dist) ? dist : scaffoldDir;

  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel === '/') rel = '/index.html';
    const file = path.join(root, rel);
    if (!path.resolve(file).startsWith(path.resolve(root))) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' })
        .end(buf);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = /** @type {{ port: number }} */ (server.address()).port;

  const executablePath = findChromium();
  if (!executablePath) throw new Error('no Chromium found — set CHROMIUM_PATH');
  const browser = await chromium.launch({
    executablePath,
    // SwiftShader gives a real WebGL context in a headless container; without
    // it three.js silently falls back and every scaffold "renders" black.
    args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  });

  /** @type {string[]} */
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });

    // Wait for FIRST PAINT rather than a fixed sleep. Engines boot at very
    // different speeds and the harness runs scaffolds back to back, so a fixed
    // wait raced under load: sampling began before anything had rendered and a
    // working game intermittently scored as dead.
    let painted = await page.screenshot();
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(200);
      const next = await page.screenshot();
      if (!next.equals(painted)) { painted = next; break; }
      painted = next;
    }

    // Leave the menu the way a player would, then play.
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    // Hold a direction and jump periodically. Jumping matters: in a platformer
    // a bot that only runs walks into the first gap and dies in two seconds,
    // which makes the whole check measure the game-over screen.
    /** @type {Buffer[]} */
    const frames = [];
    // Baseline at the START of play, before any input that could end the run.
    // Without it, a player who dies in the first 400ms leaves every later frame
    // showing the same (legitimately static) game-over screen, and a working
    // game is graded as dead.
    frames.push(await page.screenshot());

    await page.keyboard.down('ArrowRight');
    const ticks = Math.max(2, Math.round((seconds * 1000) / 400));
    for (let i = 0; i < ticks; i++) {
      await page.waitForTimeout(400);
      await page.keyboard.press('Space');
      // Sample DURING play at every tick, not only at the end. A run that
      // finishes on a static game-over screen is still a working game, and
      // comparing only the final frames graded it as dead. Sampling the whole
      // session means one static stretch cannot produce a false negative.
      frames.push(await page.screenshot());
    }
    await page.keyboard.up('ArrowRight');

    const stats = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      if (!c) return { canvas: false, width: 0, height: 0 };
      return { canvas: true, width: c.width, height: c.height };
    });

    // LIVENESS, not complexity. Counting distinct bytes in the PNG called a
    // sparse scene "blank" — scaffold-game draws a handful of bright sprites on
    // near-black and scored the same as a dead renderer.
    //
    // Frames captured across the session are the honest test: a running game
    // changes at some point, while a black or frozen canvas is byte-identical
    // throughout. That catches the failure `vite build` and `tsc` both pass.
    const frameB = await page.screenshot(shot ? { path: shot } : {});
    frames.push(frameB);
    const animated = frames.some((f) => !f.equals(frames[0]));

    const distinct = new Set();
    for (let i = 0; i < frameB.length - 3; i += 997) distinct.add(frameB.readUInt32BE(i));

    return { errors, ...stats, bytes: frameB.length, variety: distinct.size, animated };
  } finally {
    await browser.close();
    server.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: verify-game.mjs <scaffold-dir> [--shot f.png] [--seconds n]'); process.exit(2); }
  const shotIdx = process.argv.indexOf('--shot');
  const secIdx = process.argv.indexOf('--seconds');
  const r = await verifyGame(dir, {
    shot: shotIdx > -1 ? process.argv[shotIdx + 1] : null,
    seconds: secIdx > -1 ? Number(process.argv[secIdx + 1]) : 4,
  });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.errors.length === 0 && r.canvas ? 0 : 1);
}
