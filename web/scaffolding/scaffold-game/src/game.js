// @ts-check
/**
 * Starter game: ORB RUNNER — collect orbs, dodge glitches, survive the ramp.
 *
 * This file is the reference for how games are built on this scaffold:
 *   - one kaplay() init, scenes for menu / game / gameover
 *   - keyboard AND pointer/touch input (touch maps to mouse automatically)
 *   - zero binary assets: shapes + text + synth SFX only
 *   - juice on every interaction: SFX, shake, particles, tweens
 * Replace this game with the user's requested game — keep the structure.
 */
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

const k = window.kaplay({
  background: [15, 15, 26],
  touchToMouse: true,
  maxFPS: 60,
});

// ─── palette (keep HUD readable on the dark bg) ─────────────────────
const GOLD = k.rgb(250, 204, 21);
const RED = k.rgb(239, 68, 68);
const CYAN = k.rgb(34, 211, 238);
const DIM = k.rgb(148, 163, 184);

/**
 * Small particle burst — our stand-in for sprite effects.
 * @param {any} pos @param {any} color @param {number} [n]
 */
function burst(pos, color, n = 10) {
  for (let i = 0; i < n; i++) {
    const dir = k.rand(0, 360);
    k.add([
      k.circle(k.rand(2, 4)),
      k.pos(pos),
      k.color(color),
      k.opacity(1),
      k.move(dir, k.rand(80, 240)),
      k.lifespan(0.4, { fade: 0.3 }),
    ]);
  }
}

// ─── menu ───────────────────────────────────────────────────────────
k.scene('menu', () => {
  k.add([k.text('ORB RUNNER', { size: 48 }), k.pos(k.center().sub(0, 80)), k.anchor('center'), k.color(CYAN)]);
  k.add([k.text('collect gold · dodge red', { size: 18 }), k.pos(k.center()), k.anchor('center'), k.color(DIM)]);
  const hint = k.add([
    k.text('tap / click / press SPACE', { size: 20 }),
    k.pos(k.center().add(0, 80)),
    k.anchor('center'),
    k.color(GOLD),
    k.opacity(1),
  ]);
  hint.onUpdate(() => { hint.opacity = 0.5 + Math.abs(Math.sin(k.time() * 3)) * 0.5; });
  const best = loadBest();
  if (best > 0) {
    k.add([k.text(`best ${best}`, { size: 16 }), k.pos(k.center().add(0, 130)), k.anchor('center'), k.color(DIM)]);
  }
  const start = () => { sfx.start(); k.go('game'); };
  k.onKeyPress('space', start);
  k.onMousePress(start);
});

// ─── game ───────────────────────────────────────────────────────────
k.scene('game', () => {
  let score = 0;
  let elapsed = 0;

  const player = k.add([
    k.circle(14),
    k.pos(k.center()),
    k.area(),
    k.color(CYAN),
    k.anchor('center'),
    'player',
  ]);
  // soft trail so motion feels alive
  k.loop(0.05, () => {
    k.add([k.circle(10), k.pos(player.pos), k.color(CYAN), k.opacity(0.25), k.lifespan(0.25, { fade: 0.2 })]);
  });

  const scoreLabel = k.add([k.text('0', { size: 28 }), k.pos(16, 12), k.color(GOLD)]);

  // input: pointer/touch steers directly; arrows/WASD as fallback
  const SPEED = 340;
  k.onUpdate(() => {
    elapsed += k.dt();
    const m = k.mousePos();
    if (m.dist(player.pos) > 4 && k.isMouseDown()) {
      player.pos = player.pos.lerp(m, Math.min(1, k.dt() * 10));
    }
    const dir = k.vec2(
      (k.isKeyDown('right') || k.isKeyDown('d') ? 1 : 0) - (k.isKeyDown('left') || k.isKeyDown('a') ? 1 : 0),
      (k.isKeyDown('down') || k.isKeyDown('s') ? 1 : 0) - (k.isKeyDown('up') || k.isKeyDown('w') ? 1 : 0),
    );
    if (dir.len() > 0) player.pos = player.pos.add(dir.unit().scale(SPEED * k.dt()));
    player.pos.x = k.clamp(player.pos.x, 14, k.width() - 14);
    player.pos.y = k.clamp(player.pos.y, 14, k.height() - 14);
  });

  /** Difficulty ramp: spawns speed up as time passes. */
  const rampInterval = () => Math.max(0.35, 1.1 - elapsed * 0.02);

  function spawnOrb() {
    k.add([
      k.circle(9),
      k.pos(k.rand(20, k.width() - 20), k.rand(20, k.height() - 20)),
      k.area(),
      k.color(GOLD),
      k.anchor('center'),
      k.opacity(1),
      k.lifespan(4, { fade: 0.6 }),
      'orb',
    ]);
    k.wait(rampInterval() * 2, spawnOrb);
  }
  spawnOrb();

  function spawnGlitch() {
    const fromLeft = k.rand(0, 1) > 0.5;
    const y = k.rand(20, k.height() - 20);
    const glitch = k.add([
      k.rect(18, 18),
      k.pos(fromLeft ? -20 : k.width() + 20, y),
      k.area(),
      k.color(RED),
      k.anchor('center'),
      k.rotate(0),
      k.move(fromLeft ? 0 : 180, k.rand(120, 200 + elapsed * 6)),
      k.offscreen({ destroy: true, distance: 60 }),
      'glitch',
    ]);
    glitch.onUpdate(() => { glitch.angle += k.dt() * 180; });
    k.wait(rampInterval(), spawnGlitch);
  }
  spawnGlitch();

  player.onCollide('orb', (/** @type {any} */ orb) => {
    k.destroy(orb);
    score += 1;
    scoreLabel.text = String(score);
    burst(orb.pos, GOLD, 8);
    sfx.pickup();
  });

  player.onCollide('glitch', () => {
    k.shake(14);
    burst(player.pos, RED, 16);
    sfx.hit();
    k.go('gameover', score);
  });
});

// ─── game over ──────────────────────────────────────────────────────
k.scene('gameover', (/** @type {number} */ score) => {
  const best = Math.max(score, loadBest());
  saveBest(best);
  k.add([k.text('GAME OVER', { size: 44 }), k.pos(k.center().sub(0, 70)), k.anchor('center'), k.color(RED)]);
  k.add([k.text(`score ${score} · best ${best}`, { size: 22 }), k.pos(k.center()), k.anchor('center'), k.color(GOLD)]);
  k.add([k.text('tap or SPACE to retry', { size: 18 }), k.pos(k.center().add(0, 70)), k.anchor('center'), k.color(DIM)]);
  // brief input lockout so the death-tap doesn't instantly restart
  let ready = false;
  k.wait(0.5, () => { ready = true; });
  const retry = () => { if (ready) { sfx.start(); k.go('game'); } };
  k.onKeyPress('space', retry);
  k.onMousePress(retry);
});

k.go('menu');
