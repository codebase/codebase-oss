// @ts-check
/**
 * Starter game: ORB ARENA — roam a bounded arena, grab gold orbs, dodge the
 * drifting red glitches, survive the ramp.
 *
 * This file is the reference for how 3D games are built on this scaffold:
 *   - engine.js owns the renderer/scene/camera/loop; game logic lives here
 *   - menu / play / gameover state machine with DOM-overlay screens
 *   - keyboard AND pointer/touch input (both always)
 *   - zero binary assets: primitive geometry + synth SFX only
 *   - pooled meshes + pooled particles (never allocate in the loop)
 *   - juice on every interaction: SFX, camera shake, particle burst, flash
 * Replace ORB ARENA with the user's game — keep the structure and polish bar.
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
const ARENA = 22; // half-extent of the play area (player clamped to ±ARENA)

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app);
const input = createInput(engine.renderer.domElement);
const { scene, camera } = engine;

// ─── HUD + screen overlays (DOM, layered above the canvas) ───────────
const hud = document.createElement('div');
hud.className = 'hud';
const scoreEl = document.createElement('div');
scoreEl.className = 'score';
hud.appendChild(scoreEl);
const screen = document.createElement('div');
screen.className = 'screen';
hud.appendChild(screen);
document.body.appendChild(hud);

/** @param {string} title @param {string} sub @param {string} prompt */
function showScreen(title, sub, prompt) {
  screen.innerHTML = `<h1>${title}</h1><p>${sub}</p><p class="prompt">${prompt}</p>`;
  screen.classList.remove('hidden');
}
function hideScreen() {
  screen.classList.add('hidden');
}

// ─── arena (ground + grid + subtle walls) ────────────────────────────
const ground = new THREE.Mesh(
  new THREE.BoxGeometry(ARENA * 2, 1, ARENA * 2),
  new THREE.MeshStandardMaterial({ color: 0x1a1a2e, roughness: 0.95 }),
);
ground.position.y = -0.5;
ground.receiveShadow = true;
scene.add(ground);
const grid = new THREE.GridHelper(ARENA * 2, 22, 0x334155, 0x1e293b);
scene.add(grid);

// ─── player ──────────────────────────────────────────────────────────
const playerMat = new THREE.MeshStandardMaterial({ color: CYAN, emissive: CYAN, emissiveIntensity: 0.4, roughness: 0.4 });
const player = new THREE.Mesh(new THREE.SphereGeometry(0.9, 24, 24), playerMat);
player.castShadow = true;
scene.add(player);
// camera: elevated orbit-follow, driven HERE (the kernel is camera-agnostic —
// this is what gives a game full freedom to pick any camera it wants).
camera.position.set(0, 15, 17);
const camLook = new THREE.Vector3(0, 0, 0);
const camDesired = new THREE.Vector3();
camera.lookAt(camLook);
// pointer → ground-plane raycast (tap-to-move steering)
const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
/** @param {number} cx @param {number} cy @param {number} [planeY] @returns {any} */
function pointerToGround(cx, cy, planeY = 0) {
  _ndc.set((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
  _ground.constant = -planeY;
  _ray.setFromCamera(_ndc, camera);
  const hit = new THREE.Vector3();
  return _ray.ray.intersectPlane(_ground, hit) ? hit : null;
}

// ─── pooled additive particle burst (THREE.Points, vertex colors) ────
const PMAX = 240;
const pPos = new Float32Array(PMAX * 3);
const pCol = new Float32Array(PMAX * 3);
const pVel = new Float32Array(PMAX * 3);
const pLife = new Float32Array(PMAX);
const pMax = new Float32Array(PMAX);
const pBase = new Float32Array(PMAX * 3);
let pCursor = 0;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const particles = new THREE.Points(
  pGeo,
  new THREE.PointsMaterial({ size: 0.55, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
);
scene.add(particles);
const _c = new THREE.Color();

/** Emit a burst of `n` particles at `pos` in `hex` colour. @param {any} pos @param {number} hex @param {number} n */
function burst(pos, hex, n = 14) {
  _c.setHex(hex);
  for (let i = 0; i < n; i++) {
    const idx = pCursor;
    pCursor = (pCursor + 1) % PMAX;
    pPos[idx * 3] = pos.x;
    pPos[idx * 3 + 1] = pos.y;
    pPos[idx * 3 + 2] = pos.z;
    const sp = 3 + Math.random() * 5;
    pVel[idx * 3] = (Math.random() * 2 - 1) * sp;
    pVel[idx * 3 + 1] = Math.random() * sp;
    pVel[idx * 3 + 2] = (Math.random() * 2 - 1) * sp;
    pBase[idx * 3] = _c.r; pBase[idx * 3 + 1] = _c.g; pBase[idx * 3 + 2] = _c.b;
    pLife[idx] = pMax[idx] = 0.5 + Math.random() * 0.2;
  }
}
/** @param {number} dt */
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    if (pLife[i] <= 0) { pCol[i * 3] = pCol[i * 3 + 1] = pCol[i * 3 + 2] = 0; continue; }
    pLife[i] -= dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += (pVel[i * 3 + 1] - 6 * (pMax[i] - pLife[i])) * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    const f = Math.max(0, pLife[i] / pMax[i]);
    pCol[i * 3] = pBase[i * 3] * f; pCol[i * 3 + 1] = pBase[i * 3 + 1] * f; pCol[i * 3 + 2] = pBase[i * 3 + 2] * f;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}

// ─── generic visible-toggle mesh pool (never allocate in the loop) ───
/** @param {() => any} make @param {number} size */
function createPool(make, size) {
  /** @type {any[]} */
  const all = [];
  for (let i = 0; i < size; i++) {
    const m = make();
    m.visible = false;
    scene.add(m);
    all.push(m);
  }
  return {
    all,
    spawn() {
      for (const m of all) {
        if (!m.visible) { m.visible = true; return m; }
      }
      return null; // pool exhausted → natural cap
    },
  };
}

const orbGeo = new THREE.IcosahedronGeometry(0.7, 0);
const orbMat = new THREE.MeshStandardMaterial({ color: GOLD, emissive: GOLD, emissiveIntensity: 0.7, roughness: 0.3 });
const orbs = createPool(() => new THREE.Mesh(orbGeo, orbMat), 14);

const hazGeo = new THREE.BoxGeometry(1.3, 1.3, 1.3);
const hazMat = new THREE.MeshStandardMaterial({ color: RED, emissive: RED, emissiveIntensity: 0.5, roughness: 0.5 });
const hazards = createPool(() => {
  const m = new THREE.Mesh(hazGeo, hazMat);
  m.castShadow = true;
  return m;
}, 18);
/** @type {Map<any, any>} per-hazard drift velocity */
const hazVel = new Map();

// ─── game state ──────────────────────────────────────────────────────
/** @type {'menu' | 'play' | 'gameover'} */
let state = 'menu';
let score = 0;
let elapsed = 0;
let orbTimer = 0;
let hazTimer = 0;
let lockout = 0;
let flash = 0;
const move = new THREE.Vector3();

function randArenaXZ() {
  return new THREE.Vector3((Math.random() * 2 - 1) * ARENA * 0.9, 0.7, (Math.random() * 2 - 1) * ARENA * 0.9);
}

function spawnOrb() {
  const o = orbs.spawn();
  if (o) o.position.copy(randArenaXZ());
}
function spawnHazard() {
  const h = hazards.spawn();
  if (!h) return;
  // enter from a random edge, drift across
  const edge = Math.floor(Math.random() * 4);
  const t = (Math.random() * 2 - 1) * ARENA;
  const p = [[t, -ARENA], [t, ARENA], [-ARENA, t], [ARENA, t]][edge];
  h.position.set(p[0], 0.7, p[1]);
  const speed = 3 + elapsed * 0.15;
  const dir = new THREE.Vector3(-p[0], 0, -p[1]).normalize();
  hazVel.set(h, dir.multiplyScalar(speed));
}

function startGame() {
  score = 0;
  elapsed = 0;
  orbTimer = 0;
  hazTimer = 0;
  flash = 0;
  player.position.set(0, 0.9, 0);
  for (const o of orbs.all) o.visible = false;
  for (const h of hazards.all) h.visible = false;
  hazVel.clear();
  scoreEl.textContent = '0';
  hideScreen();
  state = 'play';
  sfx.start();
  spawnOrb();
  spawnOrb();
}

function gameOver() {
  state = 'gameover';
  lockout = 0.5;
  const best = Math.max(score, loadBest());
  saveBest(best);
  sfx.hit();
  engine.shake(1.0);
  burst(player.position, RED, 22);
  showScreen('GAME OVER', `score ${score} · best ${best}`, 'press / tap to retry');
}

// ─── the one update callback (engine owns the loop) ──────────────────
engine.onFrame((dt) => {
  updateParticles(dt);

  // player emissive flash decays every state
  if (flash > 0) {
    flash = Math.max(0, flash - dt * 4);
    playerMat.emissiveIntensity = 0.4 + flash;
  }
  if (lockout > 0) lockout = Math.max(0, lockout - dt);

  // camera follow (framerate-independent) — runs every state so menus frame well
  const camK = 1 - Math.exp(-6 * dt);
  camDesired.set(player.position.x, 15, player.position.z + 17);
  camera.position.lerp(camDesired, camK);
  camLook.lerp(player.position, camK);
  camera.lookAt(camLook);

  if (state !== 'play') return;
  elapsed += dt;

  // ── input → movement (keyboard, or pointer raycast to ground) ──
  const ax = input.axis();
  move.set(ax.x, 0, ax.y);
  const pt = input.pointer();
  if (pt && move.lengthSq() === 0) {
    const g = pointerToGround(pt.x, pt.y, 0.9);
    if (g) {
      g.sub(player.position); g.y = 0;
      if (g.lengthSq() > 0.04) move.copy(g).normalize();
    }
  }
  const SPEED = 12;
  player.position.x += move.x * SPEED * dt;
  player.position.z += move.z * SPEED * dt;
  player.position.x = Math.max(-ARENA, Math.min(ARENA, player.position.x));
  player.position.z = Math.max(-ARENA, Math.min(ARENA, player.position.z));
  player.rotation.y += dt * 1.5;

  // ── spawns with a difficulty ramp ──
  orbTimer -= dt;
  if (orbTimer <= 0) { spawnOrb(); orbTimer = 1.6; }
  hazTimer -= dt;
  if (hazTimer <= 0) { spawnHazard(); hazTimer = Math.max(0.5, 1.8 - elapsed * 0.03); }

  // ── orbs: spin, collect by proximity ──
  for (const o of orbs.all) {
    if (!o.visible) continue;
    o.rotation.y += dt * 2;
    o.position.y = 0.7 + Math.sin((elapsed + o.position.x) * 3) * 0.15;
    if (o.position.distanceTo(player.position) < 1.5) {
      o.visible = false;
      score += 1;
      scoreEl.textContent = String(score);
      burst(o.position, GOLD, 12);
      flash = 0.6;
      sfx.pickup();
    }
  }

  // ── hazards: drift, recycle offscreen, kill on contact ──
  for (const h of hazards.all) {
    if (!h.visible) continue;
    const v = hazVel.get(h);
    if (v) { h.position.x += v.x * dt; h.position.z += v.z * dt; }
    h.rotation.x += dt * 2; h.rotation.y += dt * 1.3;
    if (Math.abs(h.position.x) > ARENA + 3 || Math.abs(h.position.z) > ARENA + 3) {
      h.visible = false; hazVel.delete(h); continue;
    }
    if (h.position.distanceTo(player.position) < 1.4) { gameOver(); return; }
  }
});

// ── first gesture starts / retries (also unlocks audio) ──
input.onPress(() => {
  if (state === 'menu') startGame();
  else if (state === 'gameover' && lockout <= 0) startGame();
});

showScreen('ORB ARENA', 'grab gold · dodge red', 'press / tap to start');
engine.start();
