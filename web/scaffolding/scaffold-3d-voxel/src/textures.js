// @ts-check
/**
 * Procedural block-texture atlas.
 *
 * Every block face samples one tile of a single 4x4 atlas drawn on a canvas at
 * boot. One texture for the whole world means one material, which means chunks
 * can share a material and the renderer batches them.
 *
 * Restyling the world is entirely this file — change the tile painters and
 * nothing else needs to know. Tile indices are referenced by BLOCKS in world.js.
 */
import * as THREE from 'three';

const TILE = 32;
const COLS = 4;
const ROWS = 4;

/**
 * Speckle a tile so flat colours read as material rather than plastic.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y
 * @param {string} base @param {number} amount @param {number} strength
 */
function speckle(ctx, x, y, base, amount = 220, strength = 0.16) {
  ctx.fillStyle = base;
  ctx.fillRect(x, y, TILE, TILE);
  for (let i = 0; i < amount; i++) {
    const a = (Math.random() - 0.5) * 2 * strength;
    ctx.fillStyle = a > 0 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${-a})`;
    ctx.fillRect(x + Math.random() * TILE, y + Math.random() * TILE, 2, 2);
  }
}

/** @param {number} i @returns {[number, number]} */
const tileOrigin = (i) => [(i % COLS) * TILE, Math.floor(i / COLS) * TILE];

/**
 * Build the atlas. Tile order must match the indices in world.js BLOCKS.
 *   0 grass-top  1 grass-side  2 dirt   3 stone
 *   4 sand       5 wood-side   6 wood-top  7 leaves
 *   8 plank
 * @returns {THREE.Texture}
 */
export function createAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * TILE;
  canvas.height = ROWS * TILE;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));

  // 0 — grass top
  let [x, y] = tileOrigin(0);
  speckle(ctx, x, y, '#5aa54a', 260, 0.2);

  // 1 — grass side: dirt with a grass lip, the detail that makes voxel terrain
  // read correctly from ground level.
  [x, y] = tileOrigin(1);
  speckle(ctx, x, y, '#8a6a44', 200, 0.14);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, TILE, TILE * 0.34);
  ctx.clip();
  speckle(ctx, x, y, '#5aa54a', 90, 0.2);
  ctx.restore();
  // Ragged boundary so the lip is not a ruler-straight line.
  ctx.fillStyle = '#5aa54a';
  for (let i = 0; i < TILE; i += 2) {
    ctx.fillRect(x + i, y + TILE * 0.34, 2, Math.random() * 4);
  }

  // 2 — dirt
  [x, y] = tileOrigin(2);
  speckle(ctx, x, y, '#8a6a44', 240, 0.16);

  // 3 — stone
  [x, y] = tileOrigin(3);
  speckle(ctx, x, y, '#8b8b90', 240, 0.13);
  ctx.strokeStyle = 'rgba(0,0,0,0.16)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(x + Math.random() * TILE, y + Math.random() * TILE);
    ctx.lineTo(x + Math.random() * TILE, y + Math.random() * TILE);
    ctx.stroke();
  }

  // 4 — sand
  [x, y] = tileOrigin(4);
  speckle(ctx, x, y, '#ddc98a', 260, 0.12);

  // 5 — wood side (vertical bark grain)
  [x, y] = tileOrigin(5);
  speckle(ctx, x, y, '#6b4a2c', 120, 0.12);
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  for (let i = 3; i < TILE; i += 5) {
    ctx.beginPath();
    ctx.moveTo(x + i, y);
    ctx.lineTo(x + i + (Math.random() - 0.5) * 3, y + TILE);
    ctx.stroke();
  }

  // 6 — wood top (rings)
  [x, y] = tileOrigin(6);
  speckle(ctx, x, y, '#9a7448', 120, 0.1);
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  for (let r = 3; r < TILE / 2; r += 4) {
    ctx.beginPath();
    ctx.arc(x + TILE / 2, y + TILE / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 7 — leaves (holes are what stop a canopy looking like a solid green cube)
  [x, y] = tileOrigin(7);
  speckle(ctx, x, y, '#3f7f36', 200, 0.24);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  for (let i = 0; i < 26; i++) {
    ctx.fillRect(x + Math.random() * TILE, y + Math.random() * TILE, 3, 3);
  }

  // 8 — plank
  [x, y] = tileOrigin(8);
  speckle(ctx, x, y, '#b08850', 140, 0.12);
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  for (let i = 8; i < TILE; i += 8) {
    ctx.beginPath();
    ctx.moveTo(x, y + i);
    ctx.lineTo(x + TILE, y + i);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  // NearestFilter is the whole voxel look — linear filtering blurs the blocks
  // into mush at distance. Mipmaps still on, so far chunks don't shimmer.
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.generateMipmaps = true;
  return tex;
}
