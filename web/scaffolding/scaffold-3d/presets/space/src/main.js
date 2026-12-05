// @ts-check
/**
 * Starter game: STAR LANCE — pilot a ship through an asteroid field. Steer to
 * dodge, auto-blasters clear what's ahead, survive the ramp.
 *
 * Reference for how 3D space games are built on this scaffold:
 *   - engine.js owns the renderer/scene/loop; the game drives the chase camera
 *   - menu / play / gameover state machine with DOM-overlay screens
 *   - keyboard (arrows/WASD) AND pointer/touch (drag-to-steer) — both always
 *   - zero binary assets: primitive geometry + a THREE.Points starfield + synth SFX
 *   - POOLED asteroids + projectiles + particles — never allocate in the loop
 *   - auto-fire (no extra input needed); steer to aim and dodge
 *   - juice: laser SFX, explosion burst, camera shake, ship banking, star streak
 * Replace STAR LANCE with the user's game — keep the structure and polish bar.
 */
import * as THREE from 'three';
import { createEngine } from './engine.js';
import { createInput } from './input.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

// ─── palette (role-locked: player/laser=cyan, hazard=red, reward burst=gold) ─
const CYAN = 0x22d3ee;
const RED = 0xef4444;
const GOLD = 0xfacc15;
const BX = 6.5; // play-box half-width (x)
const BY = 4.0; // play-box half-height (y)

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app);
const input = createInput(engine.renderer.domElement);
const { scene, camera } = engine;
scene.fog = new THREE.Fog(0x05060f, 40, 90);
scene.background = new THREE.Color(0x05060f);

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

// ─── starfield (THREE.Points, recycled for a sense of speed) ─────────
const STARS = 400;
const starPos = new Float32Array(STARS * 3);
for (let i = 0; i < STARS; i++) {
  starPos[i * 3] = (Math.random() * 2 - 1) * 40;
  starPos[i * 3 + 1] = (Math.random() * 2 - 1) * 26;
  starPos[i * 3 + 2] = -Math.random() * 90;
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0x93c5fd, size: 0.35, sizeAttenuation: true })));

// ─── ship ────────────────────────────────────────────────────────────
const shipMat = new THREE.MeshStandardMaterial({ color: CYAN, emissive: CYAN, emissiveIntensity: 0.4, roughness: 0.4, metalness: 0.3 });
const ship = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.8, 12), shipMat);
ship.rotation.x = Math.PI / 2; // point the cone down -z
ship.castShadow = true;
scene.add(ship);

// ─── pools (visible-toggle; never allocate in the loop) ──────────────
/** @param {() => any} make @param {number} n */
function pool(make, n) {
  /** @type {any[]} */
  const all = [];
  for (let i = 0; i < n; i++) { const m = make(); m.visible = false; scene.add(m); all.push(m); }
  return { all, get() { for (const m of all) if (!m.visible) { m.visible = true; return m; } return null; } };
}
const rockGeo = new THREE.IcosahedronGeometry(1.1, 0);
const rockMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, emissive: RED, emissiveIntensity: 0.15, roughness: 0.9 });
const rocks = pool(() => { const m = new THREE.Mesh(rockGeo, rockMat); m.castShadow = true; return m; }, 16);
const boltGeo = new THREE.CylinderGeometry(0.09, 0.09, 1.1, 6);
const boltMat = new THREE.MeshStandardMaterial({ color: CYAN, emissive: CYAN, emissiveIntensity: 1.2 });
const bolts = pool(() => { const m = new THREE.Mesh(boltGeo, boltMat); m.rotation.x = Math.PI / 2; return m; }, 14);

// ─── pooled additive particle burst ──────────────────────────────────
const PMAX = 260;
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
scene.add(new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.5, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
const _c = new THREE.Color();
/** @param {any} pos @param {number} hex @param {number} n */
function burst(pos, hex, n = 16) {
  _c.setHex(hex);
  for (let i = 0; i < n; i++) {
    const idx = pCur; pCur = (pCur + 1) % PMAX;
    pPos[idx * 3] = pos.x; pPos[idx * 3 + 1] = pos.y; pPos[idx * 3 + 2] = pos.z;
    const sp = 4 + Math.random() * 6;
    pVel[idx * 3] = (Math.random() * 2 - 1) * sp;
    pVel[idx * 3 + 1] = (Math.random() * 2 - 1) * sp;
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
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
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
let rockTimer = 0;
let fireTimer = 0;
let lockout = 0;
let flash = 0;
const vel = new THREE.Vector3();

function spawnRock() {
  const r = rocks.get();
  if (!r) return;
  r.position.set((Math.random() * 2 - 1) * BX, (Math.random() * 2 - 1) * BY, -78);
  r.scale.setScalar(0.6 + Math.random() * 0.8);
  r.rotation.set(Math.random() * 3, Math.random() * 3, 0);
}
function fire() {
  const b = bolts.get();
  if (!b) return;
  b.position.copy(ship.position);
  b.position.z -= 1;
  sfx.blip();
}
function start() {
  score = 0; elapsed = 0; rockTimer = 0; fireTimer = 0; flash = 0;
  for (const r of rocks.all) r.visible = false;
  for (const b of bolts.all) b.visible = false;
  ship.position.set(0, 0, 0);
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
  engine.shake(1.0);
  burst(ship.position, RED, 26);
  ship.visible = false;
  showScreen('SHIP DOWN', `score ${score} · best ${best}`, 'press / tap to retry');
}

engine.onFrame((dt) => {
  updateParticles(dt);
  // scroll starfield toward the camera
  for (let i = 0; i < STARS; i++) {
    starPos[i * 3 + 2] += (18 + elapsed * 0.4) * dt;
    if (starPos[i * 3 + 2] > 14) {
      starPos[i * 3] = (Math.random() * 2 - 1) * 40;
      starPos[i * 3 + 1] = (Math.random() * 2 - 1) * 26;
      starPos[i * 3 + 2] = -90;
    }
  }
  starGeo.attributes.position.needsUpdate = true;

  if (flash > 0) { flash = Math.max(0, flash - dt * 4); shipMat.emissiveIntensity = 0.4 + flash; }
  if (lockout > 0) lockout = Math.max(0, lockout - dt);

  if (state !== 'play') return;
  elapsed += dt;

  // steer: keyboard axis, or drag pointer toward a target in the play box
  const ax = input.axis();
  vel.set(ax.x, -ax.y, 0);
  const pt = input.pointer();
  if (pt && vel.lengthSq() === 0) {
    const tx = (pt.x / window.innerWidth * 2 - 1) * BX;
    const ty = -(pt.y / window.innerHeight * 2 - 1) * BY;
    vel.set(tx - ship.position.x, ty - ship.position.y, 0);
    if (vel.lengthSq() > 0.04) vel.normalize(); else vel.set(0, 0, 0);
  }
  const SPEED = 14;
  ship.position.x = Math.max(-BX, Math.min(BX, ship.position.x + vel.x * SPEED * dt));
  ship.position.y = Math.max(-BY, Math.min(BY, ship.position.y + vel.y * SPEED * dt));
  ship.rotation.z = -vel.x * 0.5; // bank into turns
  ship.rotation.y = vel.x * 0.2;

  // chase camera behind + above the ship
  const cx = ship.position.x * 0.4;
  const cy = ship.position.y * 0.4 + 2.5;
  camera.position.x += (cx - camera.position.x) * (1 - Math.exp(-6 * dt));
  camera.position.y += (cy - camera.position.y) * (1 - Math.exp(-6 * dt));
  camera.position.z = 10;
  camera.lookAt(ship.position.x * 0.3, ship.position.y * 0.3, -18);

  // auto-fire
  fireTimer -= dt;
  if (fireTimer <= 0) { fire(); fireTimer = 0.2; }

  // spawn asteroids on a ramping cadence
  rockTimer -= dt;
  if (rockTimer <= 0) { spawnRock(); rockTimer = Math.max(0.35, 1.0 - elapsed * 0.02); }

  const rockSpeed = 22 + elapsed * 0.6;

  // bolts: fly forward, hit asteroids
  for (const b of bolts.all) {
    if (!b.visible) continue;
    b.position.z -= 60 * dt;
    if (b.position.z < -80) { b.visible = false; continue; }
    for (const r of rocks.all) {
      if (!r.visible) continue;
      if (b.position.distanceTo(r.position) < 1.3 * r.scale.x) {
        b.visible = false; r.visible = false;
        score += 1; scoreEl.textContent = String(score);
        burst(r.position, GOLD, 16);
        sfx.pickup();
        break;
      }
    }
  }

  // asteroids: drift toward the ship, recycle, collide
  for (const r of rocks.all) {
    if (!r.visible) continue;
    r.position.z += rockSpeed * dt;
    r.rotation.x += dt; r.rotation.y += dt * 0.7;
    if (r.position.z > 13) { r.visible = false; continue; }
    if (r.position.distanceTo(ship.position) < 1.1 + 1.1 * r.scale.x) { gameOver(); return; }
  }
});

input.onPress(() => {
  if (state === 'menu') { ship.visible = true; start(); }
  else if (state === 'gameover' && lockout <= 0) { ship.visible = true; start(); }
});

showScreen('STAR LANCE', 'steer to dodge · auto-blasters fire', 'press / tap to start');
engine.start();
