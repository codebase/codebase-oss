// @ts-check
/**
 * Starter game: BREACH — a first-person wave-survival shooter. Look around,
 * shoot the intruders before they reach you, survive the escalating waves.
 *
 * This is the FIRST-PERSON reference on this scaffold — the camera IS the
 * player's eye. It uses drag-to-look + tap-to-shoot, NOT pointer lock (the
 * preview iframe may deny pointer lock, so we never depend on it).
 *
 * Reference for how 3D FPS games are built on this scaffold:
 *   - the shared 3D kernel owns the loop; the game drives engine.camera as a
 *     first-person eye (yaw/pitch), proving the kernel is camera-agnostic
 *   - keyboard (WASD move, look-relative) AND pointer (drag look, tap fire)
 *   - zero binary assets: primitive geometry + synth SFX only
 *   - POOLED enemies + particles; raycast hit detection from screen centre
 *   - juice: muzzle flash, hit burst, camera shake, hit-flash vignette
 * Replace BREACH with the user's game — keep the structure and polish bar.
 */
import * as THREE from 'three';
import { createEngine } from './engine.js';
import { createInput } from './input.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

const RED = 0xef4444;
const GOLD = 0xfacc15;
const ARENA = 24; // half-extent of the walled arena
const EYE = 1.7; // eye height
const SENS = 0.0025; // look sensitivity (drag)

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app);
const input = createInput(engine.renderer.domElement);
const { scene, camera } = engine;
camera.rotation.order = 'YXZ'; // yaw before pitch — no roll

// ─── HUD + crosshair + screens ───────────────────────────────────────
const hud = document.createElement('div');
hud.className = 'hud';
const scoreEl = document.createElement('div');
scoreEl.className = 'score';
hud.appendChild(scoreEl);
const cross = document.createElement('div');
cross.textContent = '+';
cross.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);color:#22d3ee;font:24px system-ui;opacity:0.7;';
hud.appendChild(cross);
const screen = document.createElement('div');
screen.className = 'screen';
hud.appendChild(screen);
document.body.appendChild(hud);
/** @param {string} t @param {string} s @param {string} p */
function showScreen(t, s, p) { screen.innerHTML = `<h1>${t}</h1><p>${s}</p><p class="prompt">${p}</p>`; screen.classList.remove('hidden'); cross.style.display = 'none'; }
function hideScreen() { screen.classList.add('hidden'); cross.style.display = 'block'; }

// ─── arena: ground + boundary walls + a few cover pillars ────────────
const ground = new THREE.Mesh(new THREE.BoxGeometry(ARENA * 2, 1, ARENA * 2), new THREE.MeshStandardMaterial({ color: 0x181826, roughness: 0.95 }));
ground.position.y = -0.5; ground.receiveShadow = true; scene.add(ground);
const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a2a3a, roughness: 0.9 });
for (const [x, z, w, d] of [[0, -ARENA, ARENA * 2, 1], [0, ARENA, ARENA * 2, 1], [-ARENA, 0, 1, ARENA * 2], [ARENA, 0, 1, ARENA * 2]]) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 4, d), wallMat); wall.position.set(x, 2, z); scene.add(wall);
}
for (const [x, z] of [[-8, -8], [9, -6], [-6, 9], [7, 8]]) {
  const p = new THREE.Mesh(new THREE.BoxGeometry(2, 5, 2), wallMat); p.position.set(x, 2.5, z); p.castShadow = true; scene.add(p);
}

// ─── pools ───────────────────────────────────────────────────────────
/** @param {() => any} make @param {number} n */
function pool(make, n) {
  /** @type {any[]} */
  const all = [];
  for (let i = 0; i < n; i++) { const m = make(); m.visible = false; scene.add(m); all.push(m); }
  return { all, get() { for (const m of all) if (!m.visible) { m.visible = true; return m; } return null; } };
}
const foeGeo = new THREE.CapsuleGeometry(0.6, 1.2, 6, 12);
const foeMat = new THREE.MeshStandardMaterial({ color: RED, emissive: RED, emissiveIntensity: 0.4, roughness: 0.6 });
const foes = pool(() => { const m = new THREE.Mesh(foeGeo, foeMat); m.castShadow = true; return m; }, 20);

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
scene.add(new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.5, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
const _c = new THREE.Color();
/** @param {any} pos @param {number} hex @param {number} n */
function burst(pos, hex, n = 16) {
  _c.setHex(hex);
  for (let i = 0; i < n; i++) {
    const idx = pCur; pCur = (pCur + 1) % PMAX;
    pPos[idx * 3] = pos.x; pPos[idx * 3 + 1] = pos.y; pPos[idx * 3 + 2] = pos.z;
    const sp = 3 + Math.random() * 6;
    pVel[idx * 3] = (Math.random() * 2 - 1) * sp; pVel[idx * 3 + 1] = Math.random() * sp; pVel[idx * 3 + 2] = (Math.random() * 2 - 1) * sp;
    pBase[idx * 3] = _c.r; pBase[idx * 3 + 1] = _c.g; pBase[idx * 3 + 2] = _c.b;
    pLife[idx] = pMaxL[idx] = 0.5 + Math.random() * 0.2;
  }
}
/** @param {number} dt */
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    if (pLife[i] <= 0) { pCol[i * 3] = pCol[i * 3 + 1] = pCol[i * 3 + 2] = 0; continue; }
    pLife[i] -= dt;
    pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] += (pVel[i * 3 + 1] - 6 * (pMaxL[i] - pLife[i])) * dt; pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    const f = Math.max(0, pLife[i] / pMaxL[i]);
    pCol[i * 3] = pBase[i * 3] * f; pCol[i * 3 + 1] = pBase[i * 3 + 1] * f; pCol[i * 3 + 2] = pBase[i * 3 + 2] * f;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}

// ─── first-person state ──────────────────────────────────────────────
const pos = new THREE.Vector3(0, 0, 0);
let yaw = 0;
let pitch = 0;
const fwd = new THREE.Vector3();
const right = new THREE.Vector3();
const move = new THREE.Vector3();
const _yawE = new THREE.Euler(0, 0, 0, 'YXZ');
// look-drag tracking
let lastPX = 0;
let lastPY = 0;
let wasDown = false;
let dragDist = 0;
// fire raycast
const _rc = new THREE.Raycaster();
const _centre = new THREE.Vector2(0, 0);

// ─── game state ──────────────────────────────────────────────────────
/** @type {'menu' | 'play' | 'gameover'} */
let state = 'menu';
let score = 0;
let elapsed = 0;
let spawnTimer = 0;
let lives = 3;
let inv = 0;
let lockout = 0;

function spawnFoe() {
  const f = foes.get();
  if (!f) return;
  const a = Math.random() * Math.PI * 2;
  const r = ARENA - 3;
  f.position.set(Math.cos(a) * r, 1.1, Math.sin(a) * r);
}
function fire() {
  cross.style.color = '#fff';
  setTimeout(() => { cross.style.color = '#22d3ee'; }, 60);
  sfx.blip();
  _rc.setFromCamera(_centre, camera);
  const targets = foes.all.filter((f) => f.visible);
  const hits = _rc.intersectObjects(targets, false);
  if (hits.length) {
    const e = hits[0].object;
    e.visible = false;
    score += 1; scoreEl.textContent = String(score);
    burst(e.position, GOLD, 16);
    engine.shake(0.35);
    sfx.pickup();
  }
}
function hurt() {
  if (inv > 0) return;
  lives -= 1; inv = 1.5;
  engine.shake(1.0);
  document.body.style.boxShadow = 'inset 0 0 200px rgba(239,68,68,0.6)';
  setTimeout(() => { document.body.style.boxShadow = ''; }, 150);
  sfx.hit();
  if (lives <= 0) gameOver();
}
function start() {
  score = 0; elapsed = 0; spawnTimer = 0; lives = 3; inv = 1; pos.set(0, 0, 0); yaw = 0; pitch = 0;
  for (const f of foes.all) f.visible = false;
  scoreEl.textContent = '0 · ♥♥♥';
  hideScreen(); state = 'play'; sfx.start();
}
function gameOver() {
  state = 'gameover'; lockout = 0.5;
  const best = Math.max(score, loadBest()); saveBest(best);
  sfx.hit();
  showScreen('YOU DIED', `score ${score} · best ${best}`, 'press / tap to retry');
}

engine.onFrame((dt) => {
  updateParticles(dt);
  if (inv > 0) inv -= dt;
  if (lockout > 0) lockout = Math.max(0, lockout - dt);

  // ── look: drag the pointer to turn (no pointer lock) ──
  const pt = input.pointer();
  const down = input.pointerDown();
  if (down && pt) {
    if (!wasDown) { lastPX = pt.x; lastPY = pt.y; dragDist = 0; }
    const dx = pt.x - lastPX, dy = pt.y - lastPY;
    yaw -= dx * SENS; pitch -= dy * SENS;
    pitch = Math.max(-1.2, Math.min(1.2, pitch));
    dragDist += Math.abs(dx) + Math.abs(dy);
    lastPX = pt.x; lastPY = pt.y;
  } else if (wasDown && dragDist < 8 && state === 'play') {
    fire(); // a tap (no real drag) = shoot
  }
  wasDown = down;
  camera.rotation.set(pitch, yaw, 0);
  camera.position.set(pos.x, EYE, pos.z);

  if (state !== 'play') return;
  elapsed += dt;

  // ── move: WASD relative to look yaw ──
  _yawE.set(0, yaw, 0);
  fwd.set(0, 0, -1).applyEuler(_yawE);
  right.set(1, 0, 0).applyEuler(_yawE);
  const ax = input.axis();
  move.copy(fwd).multiplyScalar(-ax.y).addScaledVector(right, ax.x);
  if (move.lengthSq() > 0) {
    move.normalize().multiplyScalar(7 * dt);
    pos.x = Math.max(-ARENA + 1.5, Math.min(ARENA - 1.5, pos.x + move.x));
    pos.z = Math.max(-ARENA + 1.5, Math.min(ARENA - 1.5, pos.z + move.z));
  }

  // ── spawn + advance enemies toward the player ──
  spawnTimer -= dt;
  if (spawnTimer <= 0) { spawnFoe(); spawnTimer = Math.max(0.5, 1.8 - elapsed * 0.03); }
  for (const f of foes.all) {
    if (!f.visible) continue;
    const dx = pos.x - f.position.x, dz = pos.z - f.position.z;
    const d = Math.hypot(dx, dz) || 1;
    const spd = 2.4 + elapsed * 0.05;
    f.position.x += (dx / d) * spd * dt; f.position.z += (dz / d) * spd * dt;
    f.rotation.y = Math.atan2(dx, dz);
    if (d < 1.6) { f.visible = false; burst(f.position, RED, 10); hurt(); }
  }
});

input.onPress(() => {
  if (state === 'menu') start();
  else if (state === 'gameover' && lockout <= 0) start();
});

showScreen('BREACH', 'drag to look · tap to shoot · WASD to move', 'press / tap to start');
engine.start();
