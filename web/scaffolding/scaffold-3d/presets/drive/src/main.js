// @ts-check
/**
 * Starter game: HIGHWAY RUSH — an arcade driving game. Steer down the highway,
 * dodge traffic, survive the ramping speed. No physics engine — kinematic
 * steering + a scrolling world (the arcade-driving approach).
 *
 * Reference for how 3D driving games are built on this scaffold:
 *   - the shared 3D kernel owns the loop; the game drives the chase camera
 *   - menu / play / gameover state machine with DOM-overlay screens
 *   - keyboard (steer) AND pointer/touch (steer toward finger) — both always
 *   - zero binary assets: primitive geometry + synth SFX only
 *   - POOLED traffic + road dashes + particles — never allocate in the loop
 *   - juice: FOV punch at speed, camera shake on crash, particle burst, car bank
 * Replace HIGHWAY RUSH with the user's game — keep the structure and polish bar.
 */
import * as THREE from 'three';
import { createEngine } from './engine.js';
import { createInput } from './input.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

// ─── palette (role-locked: player=cyan, hazard=red, reward=gold) ─────
const CYAN = 0x22d3ee;
const RED = 0xef4444;
const ROADW = 5.2; // half-width the car may steer within
const SPAWN_Z = -75;
const RECYCLE_Z = 14;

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
function showScreen(t, s, p) { screen.innerHTML = `<h1>${t}</h1><p>${s}</p><p class="prompt">${p}</p>`; screen.classList.remove('hidden'); }
const hideScreen = () => screen.classList.add('hidden');

// ─── road (static) + scrolling centre dashes (recycled) ──────────────
const road = new THREE.Mesh(new THREE.BoxGeometry(ROADW * 2 + 3, 1, 260), new THREE.MeshStandardMaterial({ color: 0x1a1a26, roughness: 0.95 }));
road.position.set(0, 0, -110);
road.receiveShadow = true;
scene.add(road);
for (const sx of [-ROADW - 1.5, ROADW + 1.5]) {
  const curb = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 260), new THREE.MeshStandardMaterial({ color: 0x334155 }));
  curb.position.set(sx, 0.3, -110);
  scene.add(curb);
}

/** @param {() => any} make @param {number} n */
function pool(make, n) {
  /** @type {any[]} */
  const all = [];
  for (let i = 0; i < n; i++) { const m = make(); m.visible = false; scene.add(m); all.push(m); }
  return { all, get() { for (const m of all) if (!m.visible) { m.visible = true; return m; } return null; } };
}
const dashGeo = new THREE.BoxGeometry(0.18, 0.02, 3);
const dashMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0x8a6d0e });
const dashes = pool(() => new THREE.Mesh(dashGeo, dashMat), 16);
for (let i = 0; i < 16; i++) { const d = dashes.get(); if (d) d.position.set(0, 0.51, -i * 7); }

const carGeo = new THREE.BoxGeometry(1.6, 1.1, 3);
const trafficMat = new THREE.MeshStandardMaterial({ color: RED, emissive: RED, emissiveIntensity: 0.4, roughness: 0.5 });
const traffic = pool(() => { const m = new THREE.Mesh(carGeo, trafficMat); m.castShadow = true; return m; }, 12);

// ─── pooled particle burst ───────────────────────────────────────────
const PMAX = 200;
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
function burst(pos, hex, n = 18) {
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

// ─── player car ──────────────────────────────────────────────────────
const carMat = new THREE.MeshStandardMaterial({ color: CYAN, emissive: CYAN, emissiveIntensity: 0.35, roughness: 0.4, metalness: 0.3 });
const car = new THREE.Mesh(carGeo, carMat);
car.castShadow = true;
scene.add(car);

// ─── game state ──────────────────────────────────────────────────────
/** @type {'menu' | 'play' | 'gameover'} */
let state = 'menu';
let score = 0;
let elapsed = 0;
let spawnTimer = 0;
let lockout = 0;
let flash = 0;

function spawnTraffic() {
  const t = traffic.get();
  if (t) t.position.set((Math.random() * 2 - 1) * ROADW, 0.7, SPAWN_Z);
}
function start() {
  score = 0; elapsed = 0; spawnTimer = 0; flash = 0;
  for (const t of traffic.all) t.visible = false;
  car.position.set(0, 0.7, 0); car.visible = true;
  scoreEl.textContent = '0';
  hideScreen(); state = 'play'; sfx.start();
}
function gameOver() {
  state = 'gameover'; lockout = 0.5;
  const best = Math.max(score, loadBest()); saveBest(best);
  sfx.hit(); engine.shake(1.2); burst(car.position, RED, 28); car.visible = false;
  showScreen('CRASHED', `score ${score} · best ${best}`, 'press / tap to retry');
}

engine.onFrame((dt) => {
  updateParticles(dt);
  if (flash > 0) { flash = Math.max(0, flash - dt * 4); carMat.emissiveIntensity = 0.35 + flash; }
  if (lockout > 0) lockout = Math.max(0, lockout - dt);

  // chase camera (drives engine.camera) — behind + above the car, FOV punch with speed
  const speed = state === 'play' ? 34 + elapsed * 1.1 : 30;
  const boost = Math.min(speed - 34, 30);
  camera.position.x += (car.position.x * 0.5 - camera.position.x) * (1 - Math.exp(-6 * dt));
  camera.position.y += (5 - camera.position.y) * (1 - Math.exp(-6 * dt));
  camera.position.z += (12 - camera.position.z) * (1 - Math.exp(-6 * dt));
  camera.fov += (62 + boost * 0.35 - camera.fov) * (1 - Math.exp(-4 * dt));
  camera.updateProjectionMatrix();
  camera.lookAt(car.position.x * 0.35, 1, -16);

  // scroll dashes at road speed
  for (const d of dashes.all) { if (!d.visible) continue; d.position.z += speed * dt; if (d.position.z > RECYCLE_Z) d.position.z -= 112; }

  if (state !== 'play') return;
  elapsed += dt;
  score = Math.floor(elapsed * 10);
  scoreEl.textContent = String(score);

  // steer: keyboard axis or pointer toward finger x
  let sx = input.axis().x;
  const pt = input.pointer();
  if (sx === 0 && pt) sx = Math.max(-1, Math.min(1, ((pt.x / window.innerWidth) * 2 - 1) * 2));
  car.position.x = Math.max(-ROADW, Math.min(ROADW, car.position.x + sx * 11 * dt));
  car.rotation.z = -sx * 0.25; car.rotation.y = sx * 0.12;

  // spawn traffic on a ramping cadence
  spawnTimer -= dt;
  if (spawnTimer <= 0) { spawnTraffic(); spawnTimer = Math.max(0.35, 1.0 - elapsed * 0.02); }

  // traffic scrolls toward the player (a touch faster than the road), recycle, collide
  for (const t of traffic.all) {
    if (!t.visible) continue;
    t.position.z += (speed + 6) * dt;
    if (t.position.z > RECYCLE_Z) { t.visible = false; continue; }
    if (Math.abs(t.position.z) < 1.7 && Math.abs(t.position.x - car.position.x) < 1.5) { gameOver(); return; }
  }
});

input.onPress(() => {
  if (state === 'menu') start();
  else if (state === 'gameover' && lockout <= 0) start();
});

showScreen('HIGHWAY RUSH', 'steer · dodge traffic · survive', 'press / tap to start');
engine.start();
