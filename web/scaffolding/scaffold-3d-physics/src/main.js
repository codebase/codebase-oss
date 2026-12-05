// @ts-check
/**
 * MARBLE RUSH — reference game for scaffold-3d-physics.
 *
 * Roll a marble around a floating arena, collect gems, shove crates, don't fall
 * off. Everything here is a DEFAULT you may replace (see RULES.md "Creative
 * Latitude"); what you should KEEP is the shape of it:
 *
 *   - one `engine.onFrame(dt => ...)` loop, all motion `* dt`
 *   - `physics.step(dt)` once per frame — the fixed-step accumulator lives in
 *     physics.js, never call `world.step()` yourself
 *   - pooled/reused meshes, nothing allocated in the loop
 *   - menu → play → gameover, dual input, synth SFX, persisted best score
 */
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { createEngine } from './engine.js';
import { createPhysics, groundBody, sphereBody } from './physics.js';
import { createInput } from './input.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

const ARENA = 22;          // half-extent of the square platform
const FALL_Y = -14;        // below this the run is over
const MOVE_FORCE = 34;     // impulse strength applied to the marble
const GEM_COUNT = 7;
const START_LIVES = 3;
const CRATE_COUNT = 14;

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app);
// Passing the scene lets physics.spawn*() add the mesh AND its collider in one
// call, which is what stops the two drifting apart.
const physics = createPhysics({ gravity: -26, scene: engine.scene });
const input = createInput(app);

engine.setBloom(0.75, 0.5, 0.7);
engine.scene.background = new THREE.Color(0x070c18);
engine.scene.fog = new THREE.Fog(0x070c18, 34, 96);

// ---------------------------------------------------------------- procedural art
/**
 * Paint a texture on a 2D canvas. Zero bytes on disk — see ART.md §4.
 * @param {number} size
 * @param {(ctx: CanvasRenderingContext2D, s: number) => void} draw
 */
function paintTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(/** @type {CanvasRenderingContext2D} */ (c.getContext('2d')), size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

const floorTex = paintTexture(256, (ctx, s) => {
  ctx.fillStyle = '#16233a';
  ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = 'rgba(120,190,255,0.30)';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, s, s);
  ctx.strokeStyle = 'rgba(120,190,255,0.10)';
  ctx.lineWidth = 1;
  for (let i = 32; i < s; i += 32) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, s);
    ctx.moveTo(0, i); ctx.lineTo(s, i); ctx.stroke();
  }
});
floorTex.repeat.set(ARENA / 2, ARENA / 2);

const crateTex = paintTexture(128, (ctx, s) => {
  ctx.fillStyle = '#7c5a33';
  ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, s - 8, s - 8);
  ctx.beginPath(); ctx.moveTo(4, 4); ctx.lineTo(s - 4, s - 4);
  ctx.moveTo(s - 4, 4); ctx.lineTo(4, s - 4); ctx.stroke();
  for (let i = 0; i < 300; i++) {
    ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`;
    ctx.fillRect(Math.random() * s, Math.random() * s, 3, 3);
  }
});

// ---------------------------------------------------------------- static world
// spawnBox builds the mesh and the collider from the SAME numbers. Writing the
// size twice — once for the geometry, once for the body — is how a floor ends
// up looking solid while part of it is void.
physics.spawnBox({
  size: [ARENA * 2, 1, ARENA * 2],
  pos: [0, -0.5, 0],
  mass: 0,
  material: new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85, metalness: 0.1 }),
});

// Low lips so the marble can still be knocked off, but not trivially.
const lipMat = new THREE.MeshStandardMaterial({
  color: 0x2a3f66, roughness: 0.6, metalness: 0.4, emissive: 0x0d1c33, emissiveIntensity: 0.8,
});
for (const [x, z, w, d] of /** @type {Array<[number,number,number,number]>} */ ([
  [0, -ARENA, ARENA * 2, 0.8], [0, ARENA, ARENA * 2, 0.8],
  [-ARENA, 0, 0.8, ARENA * 2], [ARENA, 0, 0.8, ARENA * 2],
])) {
  physics.spawnBox({ size: [w, 0.7, d], pos: [x, 0.35, z], mass: 0, material: lipMat });
}

// Safety net far below the arena. Without one, anything that slips past a
// collider falls forever and reads as a crash rather than a mistake.
physics.link(new THREE.Object3D(), groundBody({ y: FALL_Y - 4, material: physics.groundMaterial }));

// ---------------------------------------------------------------- the marble
/** A marble is a shell + an emissive core, not a bare sphere (ART.md §1). */
const marble = new THREE.Group();
const shell = new THREE.Mesh(
  new THREE.IcosahedronGeometry(0.8, 2),
  new THREE.MeshStandardMaterial({ color: 0x6fe3ff, roughness: 0.15, metalness: 0.85, flatShading: true }),
);
shell.castShadow = true;
marble.add(shell);
marble.add(new THREE.Mesh(
  new THREE.IcosahedronGeometry(0.55, 1),
  new THREE.MeshStandardMaterial({ color: 0x0a2030, emissive: 0x36d0ff, emissiveIntensity: 2.4 }),
));
engine.scene.add(marble);
// A composed Group needs its collider attached explicitly. sphereBody here
// because a ball should roll; attachBoxCollider() is the generic alternative
// and measures the box from the mesh itself.
const marbleBody = sphereBody({ radius: 0.8, mass: 2.2, pos: [0, 3, 6], material: physics.bodyMaterial });
physics.link(marble, marbleBody);

// ---------------------------------------------------------------- crates (dynamic)
const crateMat = new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.9, metalness: 0.05 });
/** @type {Array<{ mesh: THREE.Mesh, body: CANNON.Body }>} */
const crates = [];
for (let i = 0; i < CRATE_COUNT; i++) {
  crates.push(physics.spawnBox({ size: [1.4, 1.4, 1.4], mass: 0.9, material: crateMat }));
}

// ---------------------------------------------------------------- gems (pooled)
/** Gems are extruded, beveled crystals — see ART.md §2. */
function gemGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.55); shape.lineTo(0.32, 0.1);
  shape.lineTo(0.14, -0.5); shape.lineTo(-0.14, -0.5);
  shape.lineTo(-0.32, 0.1); shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth: 0.2, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 2,
  });
}
const gemMat = new THREE.MeshStandardMaterial({
  color: 0xffd166, roughness: 0.15, metalness: 0.9, emissive: 0xff9d00, emissiveIntensity: 1.8,
});
/** @type {THREE.Mesh[]} */
const gems = [];
const gemGeo = gemGeometry();
for (let i = 0; i < GEM_COUNT; i++) {
  const gem = new THREE.Mesh(gemGeo, gemMat);
  gem.castShadow = true;
  engine.scene.add(gem);
  // Collected by a distance check, so it deliberately has NO collider.
  // decorate() records that intent; without it the audit below would report
  // every gem as a missing-collider bug and the real ones would be lost in noise.
  physics.decorate(gem);
  gems.push(gem);
}

const rand = (/** @type {number} */ n) => (Math.random() * 2 - 1) * n;

/** Reposition a gem somewhere reachable. Pooled — never allocated in the loop. */
function placeGem(/** @type {THREE.Mesh} */ gem) {
  gem.position.set(rand(ARENA - 3), 1.2, rand(ARENA - 3));
  gem.visible = true;
}

function resetWorld() {
  marbleBody.position.set(0, 3, 6);
  marbleBody.velocity.setZero();
  marbleBody.angularVelocity.setZero();
  marbleBody.quaternion.set(0, 0, 0, 1);
  marbleBody.wakeUp();
  crates.forEach(({ body }, i) => {
    const ring = 5 + (i % 3) * 5;
    const a = (i / CRATE_COUNT) * Math.PI * 2;
    body.position.set(Math.cos(a) * ring, 1 + (i % 2) * 1.5, Math.sin(a) * ring);
    body.velocity.setZero();
    body.angularVelocity.setZero();
    body.quaternion.set(0, 0, 0, 1);
    body.wakeUp();
  });
  gems.forEach(placeGem);
}

// ---------------------------------------------------------------- HUD + state
const hud = document.createElement('div');
hud.className = 'hud';
const scoreEl = document.createElement('div');
scoreEl.className = 'score';
hud.appendChild(scoreEl);
const livesEl = document.createElement('div');
livesEl.className = 'lives';
hud.appendChild(livesEl);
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
let score = 0;
let best = loadBest();
let overAt = 0;
let lives = START_LIVES;

/** Put the marble back on the platform without disturbing the rest of the run. */
function respawnMarble() {
  marbleBody.position.set(0, 4, 6);
  marbleBody.velocity.setZero();
  marbleBody.angularVelocity.setZero();
  marbleBody.wakeUp();
}

function startGame() {
  score = 0;
  lives = START_LIVES;
  livesEl.textContent = '♥'.repeat(lives);
  scoreEl.textContent = '0';
  resetWorld();
  state = 'play';
  hideScreen();
  sfx.start();
}

function endGame() {
  state = 'over';
  overAt = performance.now();
  best = Math.max(best, score);
  saveBest(best);
  showScreen('WIPED OUT', `Score ${score} · Best ${best}`, 'press / tap to retry');
  engine.shake(0.6);
  sfx.hit();
}

// The first press is also the browser's audio-unlock gesture — never auto-start.
input.onPress(() => {
  if (state === 'menu') startGame();
  // ~0.5s lockout so the death keypress doesn't instantly restart.
  else if (state === 'over' && performance.now() - overAt > 500) startGame();
});

showScreen('MARBLE RUSH', 'roll · collect gems · stay on the platform', 'press / tap to start');

// ---------------------------------------------------------------- frame
const camTarget = new THREE.Vector3();
const camDesired = new THREE.Vector3();
const force = new CANNON.Vec3();

engine.onFrame((dt) => {
  if (state === 'play') {
    // Steering is camera-relative so "up" always means "away from the camera".
    const a = input.axis();
    let mx = a.x;
    let mz = a.y;
    const p = input.pointer();
    if (p) {
      // Drag anywhere: offset from screen centre is the steer vector.
      const dx = (p.x / window.innerWidth) * 2 - 1;
      const dy = (p.y / window.innerHeight) * 2 - 1;
      const len = Math.hypot(dx, dy) || 1;
      mx = dx / Math.max(len, 1);
      mz = dy / Math.max(len, 1);
    }
    if (mx || mz) {
      force.set(mx * MOVE_FORCE, 0, mz * MOVE_FORCE);
      marbleBody.applyForce(force, marbleBody.position);
      marbleBody.wakeUp();
    }
  }

  physics.step(dt);

  if (state === 'play') {
    for (const gem of gems) {
      if (!gem.visible) continue;
      gem.rotation.y += dt * 2.4;
      const dx = gem.position.x - marble.position.x;
      const dz = gem.position.z - marble.position.z;
      const dy = gem.position.y - marble.position.y;
      if (dx * dx + dy * dy + dz * dz < 2.4 * 2.4) {
        score += 10;
        scoreEl.textContent = String(score);
        sfx.pickup();
        engine.shake(0.12);
        placeGem(gem);
      }
    }
    // Falling out of the world is far more often a missing collider than a
    // player mistake, so it costs a life instead of ending the run outright.
    // An unrecoverable death from a level bug reads as "the game is broken";
    // a respawn keeps it playable and makes the gap obvious.
    if (marbleBody.position.y < FALL_Y) {
      lives -= 1;
      livesEl.textContent = '♥'.repeat(Math.max(0, lives));
      engine.shake(0.4);
      sfx.hit();
      if (lives <= 0) endGame();
      else respawnMarble();
    }
  } else {
    for (const gem of gems) gem.rotation.y += dt * 1.2;
  }

  // Chase camera — framerate-independent smoothing, never a snap.
  camTarget.set(marble.position.x, marble.position.y, marble.position.z);
  camDesired.set(camTarget.x, camTarget.y + 11, camTarget.z + 16);
  engine.camera.position.lerp(camDesired, 1 - Math.exp(-4 * dt));
  engine.camera.lookAt(camTarget);
});

// ---------------------------------------------------------------- self-check
// Report anything visible that has no collider. Walking through a wall and
// falling through a floor both look like engine bugs and are almost always
// this: a mesh that was added to the scene and never given a body.
const orphans = physics.auditUnlinked();
if (orphans.length > 0) {
  console.warn(
    `[physics] ${orphans.length} mesh(es) have no collider and were not marked `
    + `decorative — the player will pass straight through them: ${orphans.join(', ')}. `
    + 'Use physics.spawnBox/spawnSphere, or physics.decorate(mesh) if that is intended.',
  );
}

// Backtick draws a wireframe over every collider. The fastest way to see a
// collider that is missing, undersized, or offset from its mesh.
window.addEventListener('keydown', (e) => {
  if (e.key === '`') physics.setDebug(!physics.isDebug());
});

resetWorld();
engine.start();
