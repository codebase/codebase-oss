// @ts-check
/**
 * RIDGELINE — reference game for scaffold-3d-terrain.
 *
 * Cross a wind-carved snow field and reach the beacons before the light goes.
 * Everything here is a DEFAULT you may replace (see RULES.md "Creative
 * Latitude"). What you should KEEP is the shape:
 *
 *   - `terrainHeight()` in noise.js is the ONE authority on where the ground is;
 *     the mesh, the player and every spawn read from it
 *   - `terrain.update(x, z)` each frame so the LOD rings follow the player
 *   - one `engine.onFrame(dt => ...)` loop, all motion `* dt`
 *   - the overlay stays: tuning by looking is how this stops looking procedural
 */
import * as THREE from 'three';
import { createEngine } from './engine.js';
import { createTerrain, TERRAIN_REACH } from './terrain.js';
import { createTerrainMaterial, SHADING } from './terrainMaterial.js';
import { createSky, SKYSET } from './sky.js';
import { TERRAIN, terrainHeight, terrainNormal } from './noise.js';
import { createOverlay } from './overlay.js';
import { createInput } from './input.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

const WALK = 7.2;
const SPRINT = 13.5;
const EYE = 1.7;
const BEACON_COUNT = 6;
const BEACON_RADIUS = 3.2;
const TIME_LIMIT = 90;

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app);

// Far plane has to clear the outermost LOD ring or the horizon gets clipped.
engine.camera.far = TERRAIN_REACH * 2.2;
engine.camera.fov = 62;
engine.camera.updateProjectionMatrix();

const sky = createSky(engine.scene, engine.renderer, TERRAIN_REACH);
const terrainMat = createTerrainMaterial({ fogColor: sky.fogColor });
const terrain = createTerrain(terrainMat.material);
engine.scene.add(terrain.group);

const input = createInput(app);

// ---------------------------------------------------------------- beacons
/** A beacon is a lathed cairn plus an emissive core — see ART.md §1/§2. */
function makeBeacon() {
  const g = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 0.9, metalness: 0.05 });
  const cairn = new THREE.Mesh(
    new THREE.LatheGeometry([
      new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.62, 0.1),
      new THREE.Vector2(0.44, 0.9), new THREE.Vector2(0.5, 1.15),
      new THREE.Vector2(0.18, 1.8), new THREE.Vector2(0.0, 2.0),
    ], 9),
    stone,
  );
  cairn.castShadow = true;
  g.add(cairn);
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.34, 1),
    new THREE.MeshStandardMaterial({
      color: 0xffcf7a, emissive: 0xff9a2e, emissiveIntensity: 3.2, roughness: 0.3,
    }),
  );
  core.position.y = 2.25;
  g.add(core);
  const glow = new THREE.PointLight(0xffb457, 14, 22, 2);
  glow.position.y = 2.25;
  g.add(glow);
  return { group: g, core };
}

/** @type {Array<{ group: THREE.Group, core: THREE.Mesh, taken: boolean }>} */
const beacons = [];
for (let i = 0; i < BEACON_COUNT; i++) {
  const b = makeBeacon();
  engine.scene.add(b.group);
  beacons.push({ ...b, taken: false });
}

/** Place beacons on reachable ground — never on a slope you cannot climb. */
function placeBeacons() {
  for (let i = 0; i < beacons.length; i++) {
    const b = beacons[i];
    let x = 0; let z = 0;
    for (let tries = 0; tries < 40; tries++) {
      const a = (i / beacons.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.8;
      const r = 40 + Math.random() * 120;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
      if (1 - terrainNormal(x, z, 1.2)[1] < 0.28) break;
    }
    b.group.position.set(x, terrainHeight(x, z), z);
    b.group.visible = true;
    b.taken = false;
  }
}

// ---------------------------------------------------------------- player
const player = { x: 0, z: 0, yaw: 0, pitch: -0.06, bob: 0 };

// ---------------------------------------------------------------- HUD
const hud = document.createElement('div');
hud.className = 'hud';
const scoreEl = document.createElement('div');
scoreEl.className = 'score';
hud.appendChild(scoreEl);
const timeEl = document.createElement('div');
timeEl.className = 'lives';
hud.appendChild(timeEl);
const screen = document.createElement('div');
screen.className = 'screen';
hud.appendChild(screen);
document.body.appendChild(hud);

/** @param {string} t @param {string} s @param {string} p */
const showScreen = (t, s, p) => {
  screen.innerHTML = `<h1>${t}</h1><p>${s}</p><p class="prompt">${p}</p>`;
  screen.classList.remove('hidden');
};
const hideScreen = () => screen.classList.add('hidden');

/** @type {'menu' | 'play' | 'over'} */
let state = 'menu';
let found = 0;
let best = loadBest();
let timeLeft = TIME_LIMIT;
let overAt = 0;

function resetRun() {
  player.x = 0;
  player.z = 0;
  player.yaw = 0;
  found = 0;
  timeLeft = TIME_LIMIT;
  placeBeacons();
  terrain.update(0, 0, true);
  scoreEl.textContent = `0 / ${BEACON_COUNT}`;
}

function startGame() {
  resetRun();
  state = 'play';
  hideScreen();
  sfx.start();
}

/** @param {boolean} won */
function endGame(won) {
  state = 'over';
  overAt = performance.now();
  best = Math.max(best, found);
  saveBest(found);
  showScreen(
    won ? 'RIDGELINE CLEARED' : 'LIGHT GONE',
    `${found} of ${BEACON_COUNT} beacons · best ${best}`,
    'press / tap to run again',
  );
  won ? sfx.win() : sfx.hit();
}

input.onPress(() => {
  if (state === 'menu') startGame();
  else if (state === 'over' && performance.now() - overAt > 500) startGame();
});

showScreen(
  'RIDGELINE',
  'WASD to move · shift to sprint · drag to look · ` to tune the look',
  'press / tap to start',
);

// ---------------------------------------------------------------- overlay
const overlay = createOverlay({
  onRebuild: () => terrain.regenerate(),
  stats: () => `${Math.round(engine.renderer.info.render.calls)} draws · `
    + `${(terrain.triangleCount() / 1000).toFixed(0)}k tris`,
  rows: [
    { label: 'sun elevation', min: 0.02, max: 0.9, step: 0.005, get: () => SKYSET.sunElevation, set: (v) => { SKYSET.sunElevation = v; } },
    { label: 'sun bearing', min: 0, max: 6.28, step: 0.01, get: () => SKYSET.sunAzimuth, set: (v) => { SKYSET.sunAzimuth = v; } },
    { label: 'exposure', min: 0.4, max: 2.0, step: 0.01, get: () => SKYSET.exposure, set: (v) => { SKYSET.exposure = v; } },
    { label: 'fog density', min: 0.0002, max: 0.008, step: 0.0001, get: () => SKYSET.fogDensity, set: (v) => { SKYSET.fogDensity = v; SHADING.aerialDensity = v; } },
    { label: 'subsurface', min: 0, max: 1.5, step: 0.01, get: () => SHADING.sssStrength, set: (v) => { SHADING.sssStrength = v; } },
    { label: 'glint', min: 0, max: 1.5, step: 0.01, get: () => SHADING.glint, set: (v) => { SHADING.glint = v; } },
    { label: 'detail (fine)', min: 0, max: 1.5, step: 0.01, get: () => SHADING.detailStrength.z, set: (v) => { SHADING.detailStrength.z = v; } },
    { label: 'wind bearing', min: 0, max: 3.14, step: 0.01, get: () => TERRAIN.windAngle, set: (v) => { TERRAIN.windAngle = v; }, rebuild: true },
    { label: 'wind stretch', min: 1, max: 8, step: 0.05, get: () => TERRAIN.windStretch, set: (v) => { TERRAIN.windStretch = v; }, rebuild: true },
    { label: 'dune height', min: 2, max: 60, step: 0.5, get: () => TERRAIN.macroAmp, set: (v) => { TERRAIN.macroAmp = v; }, rebuild: true },
    { label: 'ripple depth', min: 0, max: 1.5, step: 0.01, get: () => TERRAIN.rippleAmp, set: (v) => { TERRAIN.rippleAmp = v; }, rebuild: true },
    { label: 'seed', min: 1, max: 9999, step: 1, get: () => TERRAIN.seed, set: (v) => { TERRAIN.seed = v; }, rebuild: true },
  ],
});

// ---------------------------------------------------------------- frame
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const move = new THREE.Vector3();

terrain.update(0, 0, true);
placeBeacons();

engine.onFrame((dt) => {
  if (state === 'play') {
    const look = input.lookDelta();
    if (look && !overlay.isOpen()) {
      player.yaw -= look.x * 0.0028;
      player.pitch = THREE.MathUtils.clamp(player.pitch - look.y * 0.0028, -1.2, 0.9);
    }

    const axis = input.axis();
    const speed = input.keyDown('ShiftLeft') ? SPRINT : WALK;
    forward.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    move.set(0, 0, 0).addScaledVector(forward, -axis.y).addScaledVector(right, axis.x);
    if (move.lengthSq() > 0) {
      move.normalize();
      // Uphill costs speed. Cheap, and it makes the landform something you feel
      // rather than just look at.
      const n = terrainNormal(player.x, player.z, 1.0);
      const uphill = Math.max(0, -(n[0] * move.x + n[2] * move.z));
      const factor = 1 - uphill * 1.15;
      player.x += move.x * speed * Math.max(0.25, factor) * dt;
      player.z += move.z * speed * Math.max(0.25, factor) * dt;
      player.bob += dt * speed * 1.15;
    }

    timeLeft -= dt;
    timeEl.textContent = `${Math.max(0, Math.ceil(timeLeft))}s`;
    if (timeLeft <= 0) endGame(false);

    for (const b of beacons) {
      if (b.taken) continue;
      b.core.rotation.y += dt * 1.4;
      const dx = b.group.position.x - player.x;
      const dz = b.group.position.z - player.z;
      if (dx * dx + dz * dz < BEACON_RADIUS * BEACON_RADIUS) {
        b.taken = true;
        b.group.visible = false;
        found += 1;
        scoreEl.textContent = `${found} / ${BEACON_COUNT}`;
        sfx.pickup();
        engine.shake(0.12);
        timeLeft = Math.min(TIME_LIMIT, timeLeft + 12);
        if (found >= BEACON_COUNT) endGame(true);
      }
    }
  } else {
    // Slow drift on the menu, so the first thing anyone sees is in motion.
    player.yaw += dt * 0.045;
    for (const b of beacons) b.core.rotation.y += dt * 0.9;
  }

  // Terrain follows the player; height comes from the same function the mesh used.
  terrain.update(player.x, player.z);
  const groundY = terrainHeight(player.x, player.z);
  const bobY = Math.sin(player.bob * 2.0) * 0.045;

  engine.camera.position.set(player.x, groundY + EYE + bobY, player.z);
  engine.camera.rotation.order = 'YXZ';
  engine.camera.rotation.set(player.pitch, player.yaw, 0);

  sky.update(engine.camera);
  terrainMat.sync(sky.sunDir, sky.sunColor);
  overlay.update(dt);
});

engine.start();
