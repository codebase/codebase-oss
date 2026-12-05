// @ts-check
/**
 * RELIC RUN — reference game for scaffold-3d-tps (third-person action).
 *
 * Run and jump across floating platforms, grab relics, don't fall. Everything
 * here is a DEFAULT you may replace (see RULES.md "Creative Latitude"). What
 * you should KEEP is the shape:
 *
 *   - a physics body with `fixedRotation` — a character that tumbles is a bug
 *   - grounded-check by raycast, jump by setting velocity.y (never a force)
 *   - camera-relative movement, so "forward" means "away from the camera"
 *   - one `engine.onFrame` loop, `physics.step(dt)` once, all motion `* dt`
 */
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { createEngine } from './engine.js';
import { createPhysics, sphereBody, boxBody } from './physics.js';
import { createInput } from './input.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

const SPEED = 9;
const JUMP = 12;
const FALL_Y = -20;
const RELICS = 6;
const PLATFORMS = 14;

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app);
// Passing the scene enables physics.spawn*(), which builds a mesh and its
// collider from one declaration so the two cannot drift apart.
const physics = createPhysics({ gravity: -30, scene: engine.scene });
const input = createInput(app);

engine.setBloom(0.6, 0.5, 0.72);
engine.scene.background = new THREE.Color(0x0d1020);
engine.scene.fog = new THREE.Fog(0x0d1020, 40, 130);

// ---------------------------------------------------------------- procedural art
/**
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

const stoneTex = paintTexture(256, (ctx, s) => {
  ctx.fillStyle = '#3a4258';
  ctx.fillRect(0, 0, s, s);
  // Irregular flagstones — a grid alone reads as sci-fi, offset rows read as stone.
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 3;
  for (let y = 0; y < s; y += 64) {
    const off = (y / 64) % 2 ? 32 : 0;
    for (let x = -64; x < s; x += 64) ctx.strokeRect(x + off, y, 64, 64);
  }
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`;
    ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
  }
});

// ---------------------------------------------------------------- character
/** Composed from 7 primitives — a capsule alone does not read as a person (ART.md §1). */
function makeHero() {
  const g = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color: 0x3ba9ff, roughness: 0.55, metalness: 0.2 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xf0c9a0, roughness: 0.8, metalness: 0 });
  const trim = new THREE.MeshStandardMaterial({
    color: 0x0d2436, roughness: 0.3, metalness: 0.8, emissive: 0x1fd6ff, emissiveIntensity: 1.4,
  });

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.5, 4, 12), cloth);
  torso.position.y = 0.15;
  g.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), skin);
  head.position.y = 0.78;
  g.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.06), trim);
  visor.position.set(0, 0.82, -0.2);
  g.add(visor);

  /** @type {THREE.Mesh[]} */
  const limbs = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.34, 4, 8), cloth);
    arm.position.set(side * 0.42, 0.22, 0);
    g.add(arm); limbs.push(arm);

    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.36, 4, 8), trim);
    leg.position.set(side * 0.16, -0.42, 0);
    g.add(leg); limbs.push(leg);
  }
  g.traverse((o) => { if (/** @type {THREE.Mesh} */ (o).isMesh) o.castShadow = true; });
  return { group: g, limbs };
}

const hero = makeHero();
const heroRig = new THREE.Group(); // physics drives this; the model turns inside it
heroRig.add(hero.group);
engine.scene.add(heroRig);

// A sphere collider with fixedRotation is the classic character body: it slides
// over small ledges instead of catching on them, and never topples over.
const heroBody = sphereBody({ radius: 0.62, mass: 4, pos: [0, 4, 0], material: physics.bodyMaterial });
heroBody.fixedRotation = true;
heroBody.angularDamping = 1;
heroBody.updateMassProperties();
physics.link(heroRig, heroBody);

// ---------------------------------------------------------------- platforms
const platMat = new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.9, metalness: 0.05 });
/** @type {Array<{ x: number, y: number, z: number, w: number, d: number }>} */
const platforms = [];
for (let i = 0; i < PLATFORMS; i++) {
  const a = (i / PLATFORMS) * Math.PI * 2 * 1.6;
  const r = i === 0 ? 0 : 9 + i * 1.7;
  const w = i === 0 ? 12 : 5 + (i % 3) * 2;
  const spec = {
    x: Math.cos(a) * r, y: i === 0 ? 0 : -1 + Math.sin(i * 1.3) * 2.2, z: Math.sin(a) * r,
    w, d: w,
  };
  platforms.push(spec);
  // spawnBox derives the collider from the same numbers as the geometry. A
  // platform you can see but fall through is the classic result of writing
  // those numbers out twice.
  physics.spawnBox({
    size: [spec.w, 1.2, spec.d], pos: [spec.x, spec.y, spec.z], mass: 0, material: platMat,
  });
}

// ---------------------------------------------------------------- relics
/** Lathed obelisks — a revolved profile, not a box (ART.md §2). */
const relicGeo = new THREE.LatheGeometry([
  new THREE.Vector2(0.00, 0.00), new THREE.Vector2(0.26, 0.06),
  new THREE.Vector2(0.18, 0.32), new THREE.Vector2(0.30, 0.52),
  new THREE.Vector2(0.10, 0.78), new THREE.Vector2(0.00, 0.95),
], 18);
const relicMat = new THREE.MeshStandardMaterial({
  color: 0xffe08a, roughness: 0.2, metalness: 0.95, emissive: 0xffa62b, emissiveIntensity: 2,
});
/** @type {THREE.Mesh[]} */
const relics = [];
for (let i = 0; i < RELICS; i++) {
  const m = new THREE.Mesh(relicGeo, relicMat);
  m.castShadow = true;
  engine.scene.add(m);
  // Collected by a distance check, so no collider by design.
  physics.decorate(m);
  relics.push(m);
}

/** Park a relic on a random platform. Pooled — never allocated in the loop. */
function placeRelic(/** @type {THREE.Mesh} */ relic) {
  const p = platforms[1 + Math.floor(Math.random() * (platforms.length - 1))];
  relic.position.set(p.x + (Math.random() - 0.5) * p.w * 0.5, p.y + 1.4,
    p.z + (Math.random() - 0.5) * p.d * 0.5);
  relic.visible = true;
}

function resetWorld() {
  heroBody.position.set(0, 4, 0);
  heroBody.velocity.setZero();
  heroBody.wakeUp();
  relics.forEach(placeRelic);
}

// ---------------------------------------------------------------- HUD + state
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

function startGame() {
  score = 0;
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
  showScreen('LOST TO THE VOID', `Score ${score} · Best ${best}`, 'press / tap to retry');
  engine.shake(0.5);
  sfx.hit();
}

input.onPress(() => {
  if (state === 'menu') startGame();
  else if (state === 'over' && performance.now() - overAt > 500) startGame();
});

showScreen('RELIC RUN', 'WASD / drag to move · Space to jump', 'press / tap to start');

// ---------------------------------------------------------------- frame
const camTarget = new THREE.Vector3();
const camDesired = new THREE.Vector3();
const rayFrom = new CANNON.Vec3();
const rayTo = new CANNON.Vec3();
const groundRay = new CANNON.Ray();
const rayResult = new CANNON.RaycastResult();
let bob = 0;

/** True when a short downward ray from the body's centre hits anything. */
function grounded() {
  rayFrom.set(heroBody.position.x, heroBody.position.y, heroBody.position.z);
  rayTo.set(heroBody.position.x, heroBody.position.y - 0.78, heroBody.position.z);
  rayResult.reset();
  groundRay.from.copy(rayFrom);
  groundRay.to.copy(rayTo);
  groundRay.intersectWorld(physics.world, { result: rayResult, skipBackfaces: true });
  return rayResult.hasHit;
}

engine.onFrame((dt) => {
  if (state === 'play') {
    const a = input.axis();
    let mx = a.x;
    let mz = a.y;
    // Only a LEFT-half drag steers; a right-half tap is the jump (see input.js).
    const p = input.pointerIsMove() ? input.pointer() : null;
    if (p) {
      const dx = (p.x / (window.innerWidth / 2)) * 2 - 1;
      const dy = (p.y / window.innerHeight) * 2 - 1;
      const len = Math.hypot(dx, dy);
      if (len > 0.08) { mx = dx / Math.max(len, 1); mz = dy / Math.max(len, 1); }
    }

    // Set horizontal velocity directly — a character driven by forces feels
    // slippery and never stops crisply. Gravity still owns velocity.y.
    heroBody.velocity.x = mx * SPEED;
    heroBody.velocity.z = mz * SPEED;
    if (mx || mz) {
      heroBody.wakeUp();
      hero.group.rotation.y = Math.atan2(mx, mz);
      bob += dt * 12;
      // Cheap run cycle: counter-swing the limbs. No skeleton, no assets.
      hero.limbs.forEach((limb, i) => {
        limb.rotation.x = Math.sin(bob + (i % 2) * Math.PI) * 0.5;
      });
    } else {
      hero.limbs.forEach((limb) => { limb.rotation.x *= Math.exp(-10 * dt); });
    }

    const onGround = grounded();
    if (onGround && input.jumpPressed()) {
      heroBody.velocity.y = JUMP;
      sfx.blip();
    }
  }

  physics.step(dt);

  if (state === 'play') {
    for (const relic of relics) {
      if (!relic.visible) continue;
      relic.rotation.y += dt * 1.8;
      if (relic.position.distanceToSquared(heroRig.position) < 1.9 * 1.9) {
        score += 25;
        scoreEl.textContent = String(score);
        sfx.pickup();
        engine.shake(0.1);
        placeRelic(relic);
      }
    }
    if (heroBody.position.y < FALL_Y) endGame();
  } else {
    for (const relic of relics) relic.rotation.y += dt * 0.9;
  }

  camTarget.copy(heroRig.position);
  camDesired.set(camTarget.x, camTarget.y + 7.5, camTarget.z + 11);
  engine.camera.position.lerp(camDesired, 1 - Math.exp(-3.5 * dt));
  engine.camera.lookAt(camTarget.x, camTarget.y + 1, camTarget.z);
});

// ---------------------------------------------------------------- self-check
const orphans = physics.auditUnlinked();
if (orphans.length > 0) {
  console.warn(
    `[physics] ${orphans.length} mesh(es) have no collider and were not marked `
    + `decorative — the player will pass straight through them: ${orphans.join(', ')}. `
    + 'Use physics.spawnBox/spawnSphere, or physics.decorate(mesh) if that is intended.',
  );
}
// Backtick wireframes every collider — the fastest way to spot one that is
// missing, undersized, or offset from its mesh.
window.addEventListener('keydown', (e) => {
  if (e.key === '`') physics.setDebug(!physics.isDebug());
});

resetWorld();
engine.start();
