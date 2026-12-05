// @ts-check
/**
 * Starter game: NULL SECTOR — a vertical arcade shooter. Fly at the bottom,
 * auto-blasters fire up, clear waves of intruders, kill the boss every 4th wave.
 *
 * Distilled from the Codebase Arcade "Debug Protocol" shooter — its proven
 * skeleton (dt-clamped loop, data-driven enemy table + behavior dispatch,
 * spawn-timer waves, boss entry + HP→phase ladder, circle collisions, synth
 * SFX, screenshake) — but with the one thing it lacked: OBJECT POOLING for
 * bullets/enemies/particles (see pool.js). Replace NULL SECTOR with the user's
 * game — keep the structure and polish bar.
 */
import { createEngine, dist, ang, clamp, rnd } from './engine.js';
import { Pool } from './pool.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app, 800, 600);
const { W, H, keys, pointer } = engine;

// ─── palette (role-locked: player/shot=cyan, enemy=red, reward=gold) ─
const CYAN = '#22d3ee';
const RED = '#ef4444';
const GOLD = '#facc15';
const DIM = '#94a3b8';

// ─── data-driven enemy table (symbol + stats + behavior string) ──────
const ENEMY_DEFS = {
  grunt: { hp: 1, spd: 70, sz: 13, col: '#f87171', pts: 10, beh: 'chase' },
  weaver: { hp: 2, spd: 95, sz: 12, col: '#fb923c', pts: 20, beh: 'zigzag' },
  spitter: { hp: 3, spd: 45, sz: 15, col: '#f472b6', pts: 35, beh: 'shooter' },
};
/** @type {Array<Array<{type: keyof typeof ENEMY_DEFS, n: number}>>} normal-wave spawn lists (cycled) */
const WAVES = [
  [{ type: 'grunt', n: 7 }],
  [{ type: 'grunt', n: 5 }, { type: 'weaver', n: 4 }],
  [{ type: 'weaver', n: 5 }, { type: 'spitter', n: 3 }],
];

// ─── pools ───────────────────────────────────────────────────────────
const pBul = new Pool(() => ({ x: 0, y: 0, vy: 0, dead: true }), 200);
const eBul = new Pool(() => ({ x: 0, y: 0, vx: 0, vy: 0, dead: true }), 300);
const parts = new Pool(() => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 0, col: CYAN, dead: true }), 400);
const foes = new Pool(() => ({
  x: 0, y: 0, hp: 1, sz: 12, spd: 70, col: RED, pts: 10, beh: 'chase',
  t: 0, x0: 0, fireT: 0, dead: true,
}), 80);

/** @param {number} x @param {number} y @param {string} col @param {number} [n] */
function burst(x, y, col, n = 12) {
  for (let i = 0; i < n; i++) {
    const a = rnd(0, Math.PI * 2);
    const sp = rnd(60, 240);
    parts.spawn((o) => {
      o.x = x; o.y = y; o.vx = Math.cos(a) * sp; o.vy = Math.sin(a) * sp;
      o.life = o.max = rnd(0.3, 0.6); o.col = col;
    });
  }
}

// ─── player ──────────────────────────────────────────────────────────
const player = { x: W / 2, y: H - 60, sz: 12, spd: 300, rate: 0.11, cd: 0, lives: 3, inv: 0, blink: 0 };

// ─── boss ────────────────────────────────────────────────────────────
/** @type {null | { x:number, y:number, sz:number, hp:number, max:number, entered:boolean, entryY:number, phase:number, fireT:number, dir:number, flash:number }} */
let boss = null;

// ─── game state ──────────────────────────────────────────────────────
/** @type {'menu' | 'playing' | 'gameover'} */
let state = 'menu';
let score = 0;
let wave = 0;
let lockout = 0;
/** @type {Array<{ t: number, type: keyof typeof ENEMY_DEFS }>} */
let spawnQ = [];
let waveClear = 0; // gap timer between waves

function reset() {
  score = 0; wave = 0; lockout = 0; waveClear = 0;
  pBul.clear(); eBul.clear(); parts.clear(); foes.clear();
  boss = null; spawnQ = [];
  player.x = W / 2; player.y = H - 60; player.lives = 3; player.inv = 2; player.cd = 0;
}
function startGame() { reset(); state = 'playing'; sfx.start(); startWave(1); }

/** @param {number} n */
function startWave(n) {
  wave = n;
  const cycle = Math.floor((n - 1) / 4);
  if (n % 4 === 0) { // boss wave
    const hp = 60 + cycle * 40 + (n / 4) * 30;
    boss = { x: W / 2, y: -60, sz: 40, hp, max: hp, entered: false, entryY: 90, phase: 0, fireT: 1, dir: 1, flash: 0 };
    sfx.blip();
    return;
  }
  const def = WAVES[(n - 1 - cycle) % WAVES.length];
  const gap = Math.max(0.28, 0.7 - n * 0.03);
  let i = 0;
  spawnQ = [];
  for (const grp of def) {
    for (let k = 0; k < grp.n + cycle; k++) { spawnQ.push({ t: i * gap, type: grp.type }); i++; }
  }
}

/** @param {keyof typeof ENEMY_DEFS} type */
function spawnFoe(type) {
  const d = ENEMY_DEFS[type];
  const cycle = Math.floor((wave - 1) / 4);
  const x = rnd(40, W - 40);
  foes.spawn((o) => {
    o.x = x; o.x0 = x; o.y = -20; o.hp = d.hp + cycle; o.sz = d.sz;
    o.spd = d.spd + wave * 4; o.col = d.col; o.pts = d.pts; o.beh = d.beh; o.t = 0; o.fireT = rnd(0.8, 1.6);
  });
}

function hurtPlayer() {
  if (player.inv > 0) return;
  player.lives -= 1;
  player.inv = 2;
  engine.shake(10);
  burst(player.x, player.y, CYAN, 20);
  sfx.hit();
  if (player.lives <= 0) gameOver();
}
function gameOver() {
  state = 'gameover';
  lockout = 0.6;
  const best = Math.max(score, loadBest());
  saveBest(best);
  sfx.hit();
}

// ─── boss fire patterns by phase ─────────────────────────────────────
function bossFire() {
  if (!boss) return;
  const b = boss;
  if (b.phase === 0) { // aimed single
    const a = ang(b, player);
    eBul.spawn((o) => { o.x = b.x; o.y = b.y; o.vx = Math.cos(a) * 220; o.vy = Math.sin(a) * 220; });
  } else if (b.phase === 1) { // 3-fan
    const base = ang(b, player);
    for (let i = -1; i <= 1; i++) {
      const a = base + i * 0.25;
      eBul.spawn((o) => { o.x = b.x; o.y = b.y; o.vx = Math.cos(a) * 240; o.vy = Math.sin(a) * 240; });
    }
  } else { // radial 10
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI * 2 / 10) * i;
      eBul.spawn((o) => { o.x = b.x; o.y = b.y; o.vx = Math.cos(a) * 200; o.vy = Math.sin(a) * 200; });
    }
  }
  sfx.blip();
}

// ─── update ──────────────────────────────────────────────────────────
/** @param {number} dt */
function update(dt) {
  if (lockout > 0) lockout = Math.max(0, lockout - dt);
  // particles run in every state
  for (const p of parts.alive()) {
    p.life -= dt;
    if (p.life <= 0) { p.dead = true; continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94;
  }
  if (state !== 'playing') return;

  // ── player: move (keys or pointer drag), auto-fire up ──
  let mx = (keys['ArrowRight'] || keys['KeyD'] ? 1 : 0) - (keys['ArrowLeft'] || keys['KeyA'] ? 1 : 0);
  let my = (keys['ArrowDown'] || keys['KeyS'] ? 1 : 0) - (keys['ArrowUp'] || keys['KeyW'] ? 1 : 0);
  if (mx === 0 && my === 0 && pointer.down) {
    const dx = pointer.x - player.x, dy = pointer.y - player.y;
    const l = Math.hypot(dx, dy);
    if (l > 4) { mx = dx / l; my = dy / l; }
  } else if (mx !== 0 && my !== 0) { mx *= 0.707; my *= 0.707; }
  player.x = clamp(player.x + mx * player.spd * dt, player.sz, W - player.sz);
  player.y = clamp(player.y + my * player.spd * dt, player.sz, H - player.sz);
  if (player.inv > 0) { player.inv -= dt; player.blink += dt; }
  player.cd -= dt;
  if (player.cd <= 0) {
    pBul.spawn((o) => { o.x = player.x; o.y = player.y - player.sz; o.vy = -620; });
    player.cd = player.rate;
    sfx.pickup();
  }

  // ── drain spawn queue ──
  if (spawnQ.length) {
    spawnQ[0].t -= dt;
    while (spawnQ.length && spawnQ[0].t <= 0) { const s = spawnQ.shift(); if (s) spawnFoe(s.type); }
  }

  // ── enemies: behavior dispatch ──
  for (const e of foes.alive()) {
    e.t += dt;
    e.y += e.spd * dt;
    if (e.beh === 'chase') e.x += Math.sign(player.x - e.x) * e.spd * 0.4 * dt;
    else if (e.beh === 'zigzag') e.x = e.x0 + Math.sin(e.t * 3) * 60;
    else if (e.beh === 'shooter') {
      e.fireT -= dt;
      if (e.fireT <= 0 && e.y > 0 && e.y < H * 0.6) {
        const a = ang(e, player);
        eBul.spawn((o) => { o.x = e.x; o.y = e.y; o.vx = Math.cos(a) * 180; o.vy = Math.sin(a) * 180; });
        e.fireT = 1.6;
      }
    }
    if (e.y > H + 30) { e.dead = true; continue; }
    if (player.inv <= 0 && dist(e, player) < e.sz + player.sz) { e.dead = true; burst(e.x, e.y, RED, 10); hurtPlayer(); }
  }

  // ── boss ──
  if (boss) {
    const b = boss;
    if (b.flash > 0) b.flash -= dt;
    if (!b.entered) { b.y += (b.entryY - b.y) * (1 - Math.exp(-4 * dt)); if (Math.abs(b.y - b.entryY) < 2) b.entered = true; }
    else {
      b.x += b.dir * 90 * dt;
      if (b.x < 80 || b.x > W - 80) b.dir *= -1;
      b.phase = b.hp / b.max < 0.33 ? 2 : b.hp / b.max < 0.66 ? 1 : 0;
      b.fireT -= dt;
      if (b.fireT <= 0) { bossFire(); b.fireT = [1.1, 0.75, 0.5][b.phase]; }
      if (player.inv <= 0 && dist(b, player) < b.sz + player.sz) hurtPlayer();
    }
  }

  // ── player bullets vs enemies/boss ──
  for (const bl of pBul.alive()) {
    bl.y += bl.vy * dt;
    if (bl.y < -10) { bl.dead = true; continue; }
    let hit = false;
    for (const e of foes.alive()) {
      if (dist(bl, e) < e.sz + 4) {
        e.hp -= 1; bl.dead = true; hit = true;
        burst(bl.x, bl.y, e.col, 4);
        if (e.hp <= 0) { e.dead = true; score += e.pts; burst(e.x, e.y, GOLD, 12); engine.shake(3); sfx.blip(); }
        break;
      }
    }
    if (!hit && boss && boss.entered && dist(bl, boss) < boss.sz + 4) {
      boss.hp -= 1; boss.flash = 0.08; bl.dead = true; burst(bl.x, bl.y, GOLD, 4);
      if (boss.hp <= 0) { burst(boss.x, boss.y, GOLD, 40); engine.shake(16); sfx.win(); score += 500; boss = null; waveClear = 1.2; }
    }
  }

  // ── enemy bullets vs player ──
  for (const o of eBul.alive()) {
    o.x += o.vx * dt; o.y += o.vy * dt;
    if (o.x < -10 || o.x > W + 10 || o.y < -10 || o.y > H + 10) { o.dead = true; continue; }
    if (player.inv <= 0 && dist(o, player) < 5 + player.sz) { o.dead = true; hurtPlayer(); }
  }

  // ── advance waves ──
  if (!boss && spawnQ.length === 0 && foes.count === 0) {
    waveClear -= dt;
    if (waveClear <= 0) { waveClear = 1.4; startWave(wave + 1); }
  }
}

// ─── render ──────────────────────────────────────────────────────────
/** @param {CanvasRenderingContext2D} c */
function render(c) {
  c.fillStyle = '#0b0b12';
  c.fillRect(0, 0, W, H);
  // starfield-ish backdrop dots (cheap, static)
  c.fillStyle = 'rgba(148,163,184,0.15)';
  for (let i = 0; i < 40; i++) c.fillRect((i * 97) % W, (i * 53) % H, 2, 2);

  for (const p of parts.alive()) { c.globalAlpha = Math.max(0, p.life / p.max); c.fillStyle = p.col; c.fillRect(p.x - 2, p.y - 2, 4, 4); }
  c.globalAlpha = 1;

  if (state === 'menu') { screen(c, 'NULL SECTOR', 'clear the sector · kill the boss', 'press / tap to start'); return; }

  for (const bl of pBul.alive()) { c.fillStyle = CYAN; c.fillRect(bl.x - 2, bl.y - 7, 4, 11); }
  for (const o of eBul.alive()) { c.fillStyle = RED; c.beginPath(); c.arc(o.x, o.y, 4, 0, Math.PI * 2); c.fill(); }
  for (const e of foes.alive()) { c.fillStyle = e.col; c.beginPath(); c.arc(e.x, e.y, e.sz, 0, Math.PI * 2); c.fill(); }

  if (boss) {
    c.fillStyle = boss.flash > 0 ? '#fff' : '#a855f7';
    c.beginPath(); c.arc(boss.x, boss.y, boss.sz, 0, Math.PI * 2); c.fill();
    // HP bar
    c.fillStyle = '#334155'; c.fillRect(W / 2 - 150, 18, 300, 8);
    c.fillStyle = RED; c.fillRect(W / 2 - 150, 18, 300 * Math.max(0, boss.hp / boss.max), 8);
  }

  // player (blink while invulnerable)
  if (!(player.inv > 0 && Math.floor(player.blink * 12) % 2)) {
    c.fillStyle = CYAN;
    c.beginPath();
    c.moveTo(player.x, player.y - player.sz);
    c.lineTo(player.x - player.sz, player.y + player.sz);
    c.lineTo(player.x + player.sz, player.y + player.sz);
    c.closePath(); c.fill();
  }

  // HUD
  c.fillStyle = GOLD; c.font = 'bold 24px system-ui, sans-serif'; c.textAlign = 'left';
  c.fillText(String(score), 16, 34);
  c.fillStyle = CYAN; c.textAlign = 'right'; c.fillText('♥'.repeat(Math.max(0, player.lives)), W - 16, 34);
  c.fillStyle = DIM; c.textAlign = 'center'; c.font = '14px system-ui, sans-serif';
  c.fillText(`WAVE ${wave}`, W / 2, 30);

  if (state === 'gameover') {
    const best = Math.max(score, loadBest());
    screen(c, 'SECTOR LOST', `score ${score} · best ${best}`, 'press / tap to retry');
  }
}

/** @param {CanvasRenderingContext2D} c @param {string} t @param {string} s @param {string} p */
function screen(c, t, s, p) {
  c.fillStyle = 'rgba(11,11,18,0.6)'; c.fillRect(0, 0, W, H);
  c.textAlign = 'center';
  c.fillStyle = CYAN; c.font = 'bold 52px system-ui, sans-serif'; c.fillText(t, W / 2, H / 2 - 30);
  c.fillStyle = DIM; c.font = '18px system-ui, sans-serif'; c.fillText(s, W / 2, H / 2 + 8);
  c.fillStyle = GOLD; c.font = '20px system-ui, sans-serif';
  c.globalAlpha = 0.6 + Math.abs(Math.sin(Date.now() / 400)) * 0.4;
  c.fillText(p, W / 2, H / 2 + 48);
  c.globalAlpha = 1;
}

// ── start / retry on any key or tap ──
function press() {
  if (state === 'menu') startGame();
  else if (state === 'gameover' && lockout <= 0) startGame();
}
window.addEventListener('keydown', press);
window.addEventListener('pointerdown', press);

engine.run(update, render);
