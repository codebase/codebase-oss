// @ts-check
/**
 * Starter game: LANE DASH — a 3-lane endless runner. Switch lanes, jump the
 * red blockers, grab gold, survive the ramp.
 *
 * Reference for how 3D runners are built on this scaffold:
 *   - engine.js owns the renderer/scene/loop; the game drives the chase camera
 *   - menu / play / gameover state machine with DOM-overlay screens
 *   - keyboard (arrows/WASD, edge-detected) AND touch (tap-third) — both always
 *   - zero binary assets: primitive geometry + synth SFX only
 *   - POOLED meshes (ground dashes, obstacles, coins) + pooled particles —
 *     never allocate in the loop; recycle by z-position
 *   - guaranteed-gap spawner: never fills all 3 lanes, so a run is always possible
 *   - juice: FOV punch at speed, camera shake, particle burst, emissive flash
 * Replace LANE DASH with the user's game — keep the structure and polish bar.
 */
import * as THREE from 'three';
import { createEngine } from './engine.js';
import { createInput } from './input.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

// ─── palette (role-locked: reward=gold, hazard=red, player=cyan) ─────
const GOLD = 0xfacc15;
const RED = 0xef4444;
const CYAN = 0x22d3ee;
const LANES = [-2.2, 0, 2.2]; // x of each lane
const GROUND_Y = 1;
const SPAWN_Z = -62; // where obstacles/coins appear
const RECYCLE_Z = 13; // past the camera → recycle

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app);
const input = createInput(engine.renderer.domElement);
const { scene, camera } = engine;

// ─── HUD + screens ───────────────────────────────────────────────────
const hud = document.createElement('div');
hud.className = 'hud';
const scoreEl = document.createElement('div');
scoreEl.className = 'score';
hud.appendChild(scoreEl);
const screen = document.createElement('div');
screen.className = 'screen';
hud.appendChild(screen);
document.body.appendChild(hud);
/** @param {string} t @param {string} s @param {string} p */
function showScreen(t, s, p) {
  screen.innerHTML = `<h1>${t}</h1><p>${s}</p><p class="prompt">${p}</p>`;
  screen.classList.remove('hidden');
}
const hideScreen = () => screen.classList.add('hidden');

// ─── static ground + scrolling dash markers (recycled) ───────────────
const ground = new THREE.Mesh(
  new THREE.BoxGeometry(8.5, 1, 240),
  new THREE.MeshStandardMaterial({ color: 0x161626, roughness: 0.95 }),
);
ground.position.set(0, 0, -100);
ground.receiveShadow = true;
scene.add(ground);

/** @param {() => any} make @param {number} n */
function pool(make, n) {
  /** @type {any[]} */
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = make();
    m.visible = false;
    scene.add(m);
    all.push(m);
  }
  return { all, get() { for (const m of all) if (!m.visible) { m.visible = true; return m; } return null; } };
}

const dashGeo = new THREE.BoxGeometry(0.12, 0.02, 2.4);
const dashMat = new THREE.MeshStandardMaterial({ color: 0x334155, emissive: 0x1e293b });
const dashes = pool(() => new THREE.Mesh(dashGeo, dashMat), 24);
// lay an initial ladder of dashes down both lane dividers
for (let i = 0; i < 12; i++) {
  for (const x of [-1.1, 1.1]) {
    const d = dashes.get();
    if (d) d.position.set(x, 0.51, -i * 6);
  }
}

const obGeo = new THREE.BoxGeometry(1.5, 1.5, 1.2);
const obMat = new THREE.MeshStandardMaterial({ color: RED, emissive: RED, emissiveIntensity: 0.5, roughness: 0.5 });
const obstacles = pool(() => { const m = new THREE.Mesh(obGeo, obMat); m.castShadow = true; return m; }, 12);

const coinGeo = new THREE.IcosahedronGeometry(0.55, 0);
const coinMat = new THREE.MeshStandardMaterial({ color: GOLD, emissive: GOLD, emissiveIntensity: 0.7, roughness: 0.3 });
const coins = pool(() => { const m = new THREE.Mesh(coinGeo, coinMat); m.castShadow = true; return m; }, 10);

// ─── player ──────────────────────────────────────────────────────────
const playerMat = new THREE.MeshStandardMaterial({ color: CYAN, emissive: CYAN, emissiveIntensity: 0.4, roughness: 0.4 });
const player = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, 0.7, 8, 16), playerMat);
player.castShadow = true;
scene.add(player);

// ─── pooled additive particle burst (THREE.Points) ───────────────────
const PMAX = 220;
const pPos = new Float32Array(PMAX * 3);
const pCol = new Float32Array(PMAX * 3);
const pVel = new Float32Array(PMAX * 3);
const pLife = new Float32Array(PMAX);
const pMaxL = new Float32Array(PMAX);
const pBase = new Float32Array(PMAX * 3);
let pCur = 0;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
scene.add(new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.4, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
const _c = new THREE.Color();
/** @param {any} pos @param {number} hex @param {number} n */
function burst(pos, hex, n = 14) {
  _c.setHex(hex);
  for (let i = 0; i < n; i++) {
    const idx = pCur; pCur = (pCur + 1) % PMAX;
    pPos[idx * 3] = pos.x; pPos[idx * 3 + 1] = pos.y; pPos[idx * 3 + 2] = pos.z;
    const sp = 3 + Math.random() * 5;
    pVel[idx * 3] = (Math.random() * 2 - 1) * sp;
    pVel[idx * 3 + 1] = Math.random() * sp;
    pVel[idx * 3 + 2] = (Math.random() * 2 - 1) * sp;
    pBase[idx * 3] = _c.r; pBase[idx * 3 + 1] = _c.g; pBase[idx * 3 + 2] = _c.b;
    pLife[idx] = pMaxL[idx] = 0.5 + Math.random() * 0.2;
  }
}
/** @param {number} dt */
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    if (pLife[i] <= 0) { pCol[i * 3] = pCol[i * 3 + 1] = pCol[i * 3 + 2] = 0; continue; }
    pLife[i] -= dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += (pVel[i * 3 + 1] - 6 * (pMaxL[i] - pLife[i])) * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    const f = Math.max(0, pLife[i] / pMaxL[i]);
    pCol[i * 3] = pBase[i * 3] * f; pCol[i * 3 + 1] = pBase[i * 3 + 1] * f; pCol[i * 3 + 2] = pBase[i * 3 + 2] * f;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}

// ─── game state ──────────────────────────────────────────────────────
/** @type {'menu' | 'play' | 'gameover'} */
let state = 'menu';
let score = 0;
let elapsed = 0;
let lane = 1;
let vy = 0;
let py = GROUND_Y;
let spawnTimer = 0;
let lockout = 0;
let flash = 0;
let prevAxX = 0;
let prevAxY = 0;
let wasDown = false;

function moveLane(/** @type {number} */ dir) {
  lane = Math.max(0, Math.min(2, lane + dir));
  sfx.blip();
}
function jump() {
  if (py <= GROUND_Y + 0.01) { vy = 9; sfx.blip(); }
}

/** Guaranteed-gap spawn: 1–2 obstacle lanes (never all 3), a coin often in a free lane. */
function spawnRow() {
  const lanesIdx = [0, 1, 2];
  const blockCount = 1 + (Math.random() < 0.5 ? 1 : 0);
  /** @type {number[]} */
  const blocked = [];
  while (blocked.length < blockCount) {
    const l = lanesIdx[Math.floor(Math.random() * 3)];
    if (!blocked.includes(l)) blocked.push(l);
  }
  for (const l of blocked) {
    const o = obstacles.get();
    if (o) o.position.set(LANES[l], GROUND_Y, SPAWN_Z);
  }
  const free = lanesIdx.filter((l) => !blocked.includes(l));
  if (free.length && Math.random() < 0.7) {
    const c = coins.get();
    if (c) c.position.set(LANES[free[Math.floor(Math.random() * free.length)]], GROUND_Y + 0.3, SPAWN_Z);
  }
}

function start() {
  score = 0; elapsed = 0; lane = 1; vy = 0; py = GROUND_Y; spawnTimer = 0; flash = 0;
  for (const o of obstacles.all) o.visible = false;
  for (const c of coins.all) c.visible = false;
  player.position.set(0, GROUND_Y, 0);
  scoreEl.textContent = '0';
  hideScreen();
  state = 'play';
  sfx.start();
}
function gameOver() {
  state = 'gameover';
  lockout = 0.5;
  const best = Math.max(score, loadBest());
  saveBest(best);
  sfx.hit();
  engine.shake(0.9);
  burst(player.position, RED, 22);
  showScreen('GAME OVER', `score ${score} · best ${best}`, 'press / tap to retry');
}

// ── discrete input via edge detection (keeps input.js shared/unchanged) ──
function readActions() {
  const ax = input.axis();
  if (ax.x > 0.5 && prevAxX <= 0.5) moveLane(1);
  else if (ax.x < -0.5 && prevAxX >= -0.5) moveLane(-1);
  if (ax.y < -0.5 && prevAxY >= -0.5) jump(); // up / W
  prevAxX = ax.x; prevAxY = ax.y;
  const down = input.pointerDown();
  const pt = input.pointer();
  if (down && !wasDown && pt) {
    const third = window.innerWidth / 3;
    if (pt.x < third) moveLane(-1);
    else if (pt.x > third * 2) moveLane(1);
    else jump();
  }
  wasDown = down;
}

engine.onFrame((dt) => {
  updateParticles(dt);
  if (flash > 0) { flash = Math.max(0, flash - dt * 4); playerMat.emissiveIntensity = 0.4 + flash; }
  if (lockout > 0) lockout = Math.max(0, lockout - dt);

  if (state !== 'play') return;
  elapsed += dt;
  readActions();

  // player: ease toward lane x, apply jump gravity
  const targetX = LANES[lane];
  player.position.x += (targetX - player.position.x) * (1 - Math.exp(-12 * dt));
  vy -= 26 * dt; py += vy * dt;
  if (py < GROUND_Y) { py = GROUND_Y; vy = 0; }
  player.position.y = py;
  player.rotation.x = -vy * 0.03;

  // world speed ramps; drive the chase camera + FOV punch
  const speed = 16 + elapsed * 0.5;
  const boost = Math.min(speed - 16, 22);
  camera.position.x += (player.position.x * 0.35 - camera.position.x) * (1 - Math.exp(-6 * dt));
  camera.fov += (65 + boost * 0.5 - camera.fov) * (1 - Math.exp(-4 * dt));
  camera.updateProjectionMatrix();
  camera.lookAt(player.position.x * 0.35, 1, -12);

  // scroll dashes
  for (const d of dashes.all) {
    if (!d.visible) continue;
    d.position.z += speed * dt;
    if (d.position.z > RECYCLE_Z) d.position.z -= 72;
  }

  // spawn rows on a ramping cadence
  spawnTimer -= dt;
  if (spawnTimer <= 0) { spawnRow(); spawnTimer = Math.max(0.45, 1.1 - elapsed * 0.02); }

  // obstacles: scroll, recycle, collide (jump clears them)
  for (const o of obstacles.all) {
    if (!o.visible) continue;
    o.position.z += speed * dt;
    if (o.position.z > RECYCLE_Z) { o.visible = false; continue; }
    if (Math.abs(o.position.z) < 0.9 && Math.abs(o.position.x - player.position.x) < 1.0 && py < 1.9) { gameOver(); return; }
  }
  // coins: scroll, spin, collect
  for (const c of coins.all) {
    if (!c.visible) continue;
    c.position.z += speed * dt;
    c.rotation.y += dt * 3;
    if (c.position.z > RECYCLE_Z) { c.visible = false; continue; }
    if (Math.abs(c.position.z) < 1.0 && Math.abs(c.position.x - player.position.x) < 1.1 && Math.abs(py + 0.3 - c.position.y) < 1.3) {
      c.visible = false;
      score += 1;
      scoreEl.textContent = String(score);
      burst(c.position, GOLD, 12);
      flash = 0.6;
      sfx.pickup();
    }
  }
});

input.onPress(() => {
  if (state === 'menu') start();
  else if (state === 'gameover' && lockout <= 0) start();
});

showScreen('LANE DASH', 'switch lanes · jump red · grab gold', 'press / tap to start');
engine.start();
