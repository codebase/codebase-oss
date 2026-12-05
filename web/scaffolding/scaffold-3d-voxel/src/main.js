// @ts-check
/**
 * BLOCKFALL — reference game for scaffold-3d-voxel.
 *
 * Walk a seeded block world, mine blocks, build with them. Everything here is a
 * DEFAULT you may replace (see RULES.md "Creative Latitude"). What you should
 * KEEP is the shape:
 *
 *   - world.js owns storage/generation/meshing; main.js owns the game
 *   - only DIRTY chunks re-mesh, and only near the player
 *   - collision is swept AABB against the block grid, NOT a physics engine
 *   - all motion `* dt`, one engine.onFrame loop
 */
import * as THREE from 'three';
import { createEngine } from './engine.js';
import { createWorld, BLOCKS, AIR, CHUNK_Y } from './world.js';
import { createAtlas } from './textures.js';
import { createInput } from './input.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

const RENDER_RADIUS = 4;      // chunks — 9x9 at radius 4
const MESH_BUDGET_PER_FRAME = 1; // chunks meshed per frame; >1 causes visible hitches
const REACH = 6;              // blocks the player can mine/place from
const EYE = 1.62;             // eye height above the player's feet
const WIDTH = 0.6;            // player AABB width
const HEIGHT = 1.8;
const WALK = 5.2;
const GRAVITY = -26;
const JUMP = 8.4;

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const engine = createEngine(app);
const input = createInput(app);
const world = createWorld({ seed: 20260728 });

engine.scene.background = new THREE.Color(0x8fc7ff);
engine.scene.fog = new THREE.Fog(0x8fc7ff, RENDER_RADIUS * 16 * 0.55, RENDER_RADIUS * 16);

const atlas = createAtlas();
const terrainMaterial = new THREE.MeshLambertMaterial({ map: atlas });

// ---------------------------------------------------------------- player
const player = {
  pos: new THREE.Vector3(8, 0, 8),
  vel: new THREE.Vector3(),
  yaw: 0,
  pitch: 0,
  onGround: false,
};
player.pos.y = world.heightAt(8, 8) + 3;

/**
 * Blocks the player can place — BLOCK IDS (indices into BLOCKS), not atlas
 * tile numbers. The two are easy to confuse because BLOCKS entries carry tile
 * indices that run higher than the id range.
 */
const HOTBAR = [1, 2, 3, 4, 5, 6, 7];
let hotbarIndex = 0;

// ---------------------------------------------------------------- collision
/**
 * Swept AABB against the block grid, resolved one axis at a time.
 *
 * Axis-at-a-time is what stops the player catching on the seam between two
 * flush blocks: moving X then testing, then Y, then Z means a corner never
 * produces a diagonal rejection.
 * @param {THREE.Vector3} delta
 */
function moveWithCollision(delta) {
  const half = WIDTH / 2;
  /** @param {number} x @param {number} y @param {number} z */
  const blocked = (x, y, z) => {
    const minX = Math.floor(x - half);
    const maxX = Math.floor(x + half);
    const minY = Math.floor(y);
    const maxY = Math.floor(y + HEIGHT - 0.001);
    const minZ = Math.floor(z - half);
    const maxZ = Math.floor(z + half);
    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        for (let bz = minZ; bz <= maxZ; bz++) {
          if (world.isSolid(bx, by, bz)) return true;
        }
      }
    }
    return false;
  };

  const p = player.pos;
  if (delta.x !== 0) {
    const nx = p.x + delta.x;
    if (!blocked(nx, p.y, p.z)) p.x = nx;
    else player.vel.x = 0;
  }
  if (delta.z !== 0) {
    const nz = p.z + delta.z;
    if (!blocked(p.x, p.y, nz)) p.z = nz;
    else player.vel.z = 0;
  }
  if (delta.y !== 0) {
    const ny = p.y + delta.y;
    if (!blocked(p.x, ny, p.z)) {
      p.y = ny;
      player.onGround = false;
    } else {
      // Landing and head-bonking both end vertical motion; only landing grounds.
      if (delta.y < 0) player.onGround = true;
      player.vel.y = 0;
    }
  }
}

// ---------------------------------------------------------------- raycast
/**
 * Step a ray through the grid to find the first solid block and the face hit.
 * Small fixed steps are accurate enough at REACH distance and are far simpler
 * to keep correct than a full DDA — clarity matters more here than nanoseconds.
 * @returns {{hit: [number,number,number], place: [number,number,number]} | null}
 */
function raycastBlock() {
  const dir = new THREE.Vector3(0, 0, -1).applyEuler(
    new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ'),
  );
  const origin = new THREE.Vector3(player.pos.x, player.pos.y + EYE, player.pos.z);
  const step = 0.05;
  let prev = /** @type {[number,number,number]} */ ([
    Math.floor(origin.x), Math.floor(origin.y), Math.floor(origin.z),
  ]);
  for (let t = 0; t < REACH; t += step) {
    const x = Math.floor(origin.x + dir.x * t);
    const y = Math.floor(origin.y + dir.y * t);
    const z = Math.floor(origin.z + dir.z * t);
    if (x === prev[0] && y === prev[1] && z === prev[2]) continue;
    if (world.isSolid(x, y, z)) return { hit: [x, y, z], place: prev };
    prev = [x, y, z];
  }
  return null;
}

// ---------------------------------------------------------------- highlight
const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
  new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55 }),
);
highlight.visible = false;
engine.scene.add(highlight);

// ---------------------------------------------------------------- chunks
/** Mesh at most MESH_BUDGET_PER_FRAME dirty chunks so frames stay smooth. */
function updateChunks() {
  const wanted = world.chunksAround(player.pos.x, player.pos.z, RENDER_RADIUS);
  let budget = MESH_BUDGET_PER_FRAME;
  const live = new Set();

  for (const [cx, cz] of wanted) {
    live.add(`${cx},${cz}`);
    const chunk = world.ensureChunk(cx, cz);
    if (chunk.dirty && budget > 0) {
      const mesh = world.meshChunk(chunk, terrainMaterial);
      if (mesh && !mesh.parent) engine.scene.add(mesh);
      budget--;
    }
  }

  // Drop chunks that fell outside the radius, freeing their GPU buffers.
  for (const [k, chunk] of world.chunks) {
    if (live.has(k)) continue;
    if (chunk.mesh) {
      engine.scene.remove(chunk.mesh);
      chunk.mesh.geometry.dispose();
      chunk.mesh = null;
    }
    world.chunks.delete(k);
  }
}

// ---------------------------------------------------------------- HUD
const hud = document.createElement('div');
hud.className = 'hud';
const scoreEl = document.createElement('div');
scoreEl.className = 'score';
hud.appendChild(scoreEl);
const crosshair = document.createElement('div');
crosshair.className = 'crosshair';
hud.appendChild(crosshair);
const hotbarEl = document.createElement('div');
hotbarEl.className = 'hotbar';
hud.appendChild(hotbarEl);
const screen = document.createElement('div');
screen.className = 'screen';
hud.appendChild(screen);
document.body.appendChild(hud);

function renderHotbar() {
  hotbarEl.innerHTML = HOTBAR
    .map((id, i) => `<span class="slot${i === hotbarIndex ? ' on' : ''}">${BLOCKS[id].name}</span>`)
    .join('');
}
renderHotbar();

/** @param {string} t @param {string} s @param {string} p */
const showScreen = (t, s, p) => {
  screen.innerHTML = `<h1>${t}</h1><p>${s}</p><p class="prompt">${p}</p>`;
  screen.classList.remove('hidden');
};
const hideScreen = () => screen.classList.add('hidden');

/** @type {'menu' | 'play'} */
let state = 'menu';
let mined = 0;
let best = loadBest();

function startGame() {
  state = 'play';
  hideScreen();
  sfx.start();
}

input.onPress(() => {
  if (state === 'menu') startGame();
});

showScreen(
  'BLOCKFALL',
  'WASD to move · Space to jump · drag to look · tap to mine · 1-7 to pick a block',
  'press / tap to start',
);
scoreEl.textContent = `Mined 0 · Best ${best}`;

// Number keys select a hotbar slot.
window.addEventListener('keydown', (e) => {
  const n = Number(e.key);
  if (n >= 1 && n <= HOTBAR.length) {
    hotbarIndex = n - 1;
    renderHotbar();
  }
});

// ---------------------------------------------------------------- interaction
let lastAction = 0;
/** @param {boolean} place */
function actOnBlock(place) {
  const now = performance.now();
  if (now - lastAction < 180) return; // debounce so a drag doesn't dig a trench
  const target = raycastBlock();
  if (!target) return;
  lastAction = now;

  if (place) {
    const [x, y, z] = target.place;
    if (y < 0 || y >= CHUNK_Y) return;
    // Never place a block inside the player.
    const feet = Math.floor(player.pos.y);
    const withinPlayer = Math.floor(player.pos.x) === x
      && Math.floor(player.pos.z) === z
      && (y === feet || y === feet + 1);
    if (withinPlayer) return;
    world.setBlock(x, y, z, HOTBAR[hotbarIndex]);
    sfx.blip();
  } else {
    const [x, y, z] = target.hit;
    world.setBlock(x, y, z, AIR);
    mined++;
    best = Math.max(best, mined);
    saveBest(mined);
    scoreEl.textContent = `Mined ${mined} · Best ${best}`;
    sfx.pickup();
    engine.shake(0.06);
  }
}

// Right-click places; the context menu would otherwise eat the event.
app.addEventListener('contextmenu', (e) => e.preventDefault());
app.addEventListener('pointerdown', (e) => {
  if (state !== 'play') return;
  actOnBlock(e.button === 2);
});

// ---------------------------------------------------------------- frame
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const delta = new THREE.Vector3();

engine.onFrame((dt) => {
  if (state === 'play') {
    // Look: drag anywhere (no pointer lock — the preview iframe may deny it).
    const look = input.lookDelta();
    if (look) {
      player.yaw -= look.x * 0.0032;
      player.pitch -= look.y * 0.0032;
      // Clamping pitch is what stops the camera flipping over at the poles.
      player.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, player.pitch));
    }

    const axis = input.axis();
    forward.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    delta.set(0, 0, 0)
      .addScaledVector(forward, -axis.y)
      .addScaledVector(right, axis.x);
    if (delta.lengthSq() > 0) delta.normalize();

    player.vel.x = delta.x * WALK;
    player.vel.z = delta.z * WALK;
    player.vel.y += GRAVITY * dt;
    if (player.onGround && input.jumpPressed()) {
      player.vel.y = JUMP;
      player.onGround = false;
    }

    moveWithCollision(new THREE.Vector3(
      player.vel.x * dt, player.vel.y * dt, player.vel.z * dt,
    ));

    // Fell out of the world — put them back on the surface rather than falling forever.
    if (player.pos.y < -10) {
      player.pos.set(8, world.heightAt(8, 8) + 3, 8);
      player.vel.set(0, 0, 0);
    }

    const target = raycastBlock();
    if (target) {
      highlight.position.set(target.hit[0] + 0.5, target.hit[1] + 0.5, target.hit[2] + 0.5);
      highlight.visible = true;
    } else {
      highlight.visible = false;
    }
  }

  engine.camera.position.set(player.pos.x, player.pos.y + EYE, player.pos.z);
  engine.camera.rotation.order = 'YXZ';
  engine.camera.rotation.set(player.pitch, player.yaw, 0);

  updateChunks();
});

engine.start();
