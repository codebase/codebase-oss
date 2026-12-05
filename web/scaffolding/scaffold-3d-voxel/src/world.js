// @ts-check
/**
 * Voxel world — chunked storage, seeded terrain, and meshing.
 *
 * This is the module that makes a Minecraft-like actually run in a browser tab,
 * and the three decisions inside it are the ones people get wrong:
 *
 * 1. CHUNKS, NOT ONE MESH. Blocks live in fixed-size chunks. Editing a block
 *    rebuilds only its chunk (and a neighbour if the block sat on a seam), not
 *    the world. Re-meshing everything on every click is the classic voxel
 *    stall.
 *
 * 2. FACE CULLING. A solid block has 6 faces but only the faces touching air
 *    are ever visible. A 16x64x16 chunk is 16384 blocks — 98304 faces if you
 *    draw them all, a few thousand if you cull. This is the difference between
 *    5fps and 60fps and is not an optimisation you can add later.
 *
 * 3. SEEDED GENERATION. Terrain comes from a hash of the coordinate, never
 *    Math.random(). Walk away and back and the world must be identical, or
 *    edits appear to vanish.
 *
 * Blocks are a flat Uint8Array per chunk: 0 = air, and every other id indexes
 * BLOCKS. Adding a block type means adding one entry there.
 */
import * as THREE from 'three';

export const CHUNK_X = 16;
export const CHUNK_Y = 64;
export const CHUNK_Z = 16;
export const AIR = 0;

/**
 * Block palette. `top`/`side`/`bottom` are indices into the texture atlas
 * built in textures.js — swap the colours there to restyle the whole world.
 * @type {Array<{name: string, top: number, side: number, bottom: number, solid: boolean}>}
 */
export const BLOCKS = [
  { name: 'air', top: 0, side: 0, bottom: 0, solid: false },
  { name: 'grass', top: 0, side: 1, bottom: 2, solid: true },
  { name: 'dirt', top: 2, side: 2, bottom: 2, solid: true },
  { name: 'stone', top: 3, side: 3, bottom: 3, solid: true },
  { name: 'sand', top: 4, side: 4, bottom: 4, solid: true },
  { name: 'wood', top: 6, side: 5, bottom: 6, solid: true },
  { name: 'leaves', top: 7, side: 7, bottom: 7, solid: true },
  { name: 'plank', top: 8, side: 8, bottom: 8, solid: true },
];

/** Deterministic value noise. Seeded — never Math.random() (see note 3 above). */
/** @param {number} x @param {number} z @param {number} seed */
function hash2(x, z, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** @param {number} x @param {number} z @param {number} seed */
function smoothNoise(x, z, seed) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  // Smoothstep the interpolation or the terrain shows grid-aligned creases.
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi, seed);
  const b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed);
  const d = hash2(xi + 1, zi + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/** Fractal noise — a few octaves is what turns rolling hills into terrain. */
/** @param {number} x @param {number} z @param {number} seed */
function fbm(x, z, seed) {
  let total = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < 4; o++) {
    total += smoothNoise(x * freq, z * freq, seed + o) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return total / norm;
}

/** @param {number} cx @param {number} cz */
const key = (cx, cz) => `${cx},${cz}`;

/**
 * @typedef {Object} Chunk
 * @property {number} cx
 * @property {number} cz
 * @property {Uint8Array} blocks
 * @property {THREE.Mesh|null} mesh
 * @property {boolean} dirty
 */

export function createWorld({ seed = 1337, seaLevel = 20 } = {}) {
  /** @type {Map<string, Chunk>} */
  const chunks = new Map();
  /** Player edits, kept separate from generated terrain so regeneration is safe. */
  /** @type {Map<string, number>} */
  const edits = new Map();

  /** Surface height at a world column. Pure function of (x, z, seed). */
  /** @param {number} wx @param {number} wz */
  function heightAt(wx, wz) {
    const base = fbm(wx * 0.015, wz * 0.015, seed);
    const detail = fbm(wx * 0.06, wz * 0.06, seed + 99) * 0.3;
    return Math.floor(seaLevel + (base - 0.4) * 34 + detail * 8);
  }

  /** Generated (pre-edit) block at a world coordinate. */
  /** @param {number} wx @param {number} wy @param {number} wz */
  function generatedBlock(wx, wy, wz) {
    if (wy < 0 || wy >= CHUNK_Y) return AIR;
    const h = heightAt(wx, wz);
    if (wy > h) return AIR;
    if (wy === h) return h <= seaLevel - 2 ? 4 : 1;      // sand near water level, else grass
    if (wy > h - 4) return 2;                             // dirt
    return 3;                                             // stone
  }

  /** @param {number} wx @param {number} wy @param {number} wz */
  function getBlock(wx, wy, wz) {
    if (wy < 0 || wy >= CHUNK_Y) return AIR;
    const edit = edits.get(`${wx},${wy},${wz}`);
    if (edit !== undefined) return edit;
    return generatedBlock(wx, wy, wz);
  }

  /** @param {number} wx @param {number} wy @param {number} wz */
  function isSolid(wx, wy, wz) {
    return BLOCKS[getBlock(wx, wy, wz)]?.solid === true;
  }

  /** @param {number} cx @param {number} cz @returns {Chunk} */
  function ensureChunk(cx, cz) {
    const k = key(cx, cz);
    let chunk = chunks.get(k);
    if (chunk) return chunk;
    const blocks = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    for (let x = 0; x < CHUNK_X; x++) {
      for (let z = 0; z < CHUNK_Z; z++) {
        const wx = cx * CHUNK_X + x;
        const wz = cz * CHUNK_Z + z;
        for (let y = 0; y < CHUNK_Y; y++) {
          blocks[(y * CHUNK_Z + z) * CHUNK_X + x] = getBlock(wx, y, wz);
        }
      }
    }
    chunk = { cx, cz, blocks, mesh: null, dirty: true };
    chunks.set(k, chunk);
    return chunk;
  }

  /**
   * Set a block and mark exactly the chunks that need re-meshing: the owner,
   * plus any neighbour whose seam this block sits on.
   */
  /** @param {number} wx @param {number} wy @param {number} wz @param {number} id */
  function setBlock(wx, wy, wz, id) {
    if (wy < 0 || wy >= CHUNK_Y) return;
    edits.set(`${wx},${wy},${wz}`, id);
    const cx = Math.floor(wx / CHUNK_X);
    const cz = Math.floor(wz / CHUNK_Z);
    const lx = wx - cx * CHUNK_X;
    const lz = wz - cz * CHUNK_Z;

    /** @param {number} ccx @param {number} ccz */
    const touch = (ccx, ccz) => {
      const c = chunks.get(key(ccx, ccz));
      if (c) c.dirty = true;
    };
    const owner = chunks.get(key(cx, cz));
    if (owner) {
      owner.blocks[(wy * CHUNK_Z + lz) * CHUNK_X + lx] = id;
      owner.dirty = true;
    }
    if (lx === 0) touch(cx - 1, cz);
    if (lx === CHUNK_X - 1) touch(cx + 1, cz);
    if (lz === 0) touch(cx, cz - 1);
    if (lz === CHUNK_Z - 1) touch(cx, cz + 1);
  }

  // Face table: normal, the 4 corner offsets, and which atlas tile to use.
  const FACES = [
    { dir: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], tile: 'side' },
    { dir: [-1, 0, 0], corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], tile: 'side' },
    { dir: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], tile: 'top' },
    { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], tile: 'bottom' },
    { dir: [0, 0, 1], corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]], tile: 'side' },
    { dir: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], tile: 'side' },
  ];

  const ATLAS_COLS = 4;
  const ATLAS_ROWS = 4;

  /**
   * Build a chunk's geometry, emitting only faces that touch air.
   * @param {Chunk} chunk
   * @param {THREE.Material} material
   */
  function meshChunk(chunk, material) {
    /** @type {number[]} */ const positions = [];
    /** @type {number[]} */ const normals = [];
    /** @type {number[]} */ const uvs = [];
    /** @type {number[]} */ const indices = [];
    const ox = chunk.cx * CHUNK_X;
    const oz = chunk.cz * CHUNK_Z;

    for (let y = 0; y < CHUNK_Y; y++) {
      for (let z = 0; z < CHUNK_Z; z++) {
        for (let x = 0; x < CHUNK_X; x++) {
          const id = chunk.blocks[(y * CHUNK_Z + z) * CHUNK_X + x];
          if (id === AIR) continue;
          const block = BLOCKS[id];
          for (const face of FACES) {
            const [dx, dy, dz] = face.dir;
            // Cull: a face between two solid blocks is never visible.
            if (isSolid(ox + x + dx, y + dy, oz + z + dz)) continue;

            const tile = block[/** @type {'top'|'side'|'bottom'} */ (face.tile)];
            const tu = (tile % ATLAS_COLS) / ATLAS_COLS;
            const tv = Math.floor(tile / ATLAS_COLS) / ATLAS_ROWS;
            const su = 1 / ATLAS_COLS;
            const sv = 1 / ATLAS_ROWS;
            const start = positions.length / 3;

            const cornerUv = [[0, 0], [0, 1], [1, 1], [1, 0]];
            face.corners.forEach((corner, i) => {
              positions.push(ox + x + corner[0], y + corner[1], oz + z + corner[2]);
              normals.push(dx, dy, dz);
              // Inset by a texel to stop neighbouring atlas tiles bleeding in.
              const eps = 0.001;
              uvs.push(
                tu + (cornerUv[i][0] ? su - eps : eps),
                1 - (tv + (cornerUv[i][1] ? sv - eps : eps)),
              );
            });
            indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();

    if (chunk.mesh) {
      // Dispose the OLD geometry — three.js does not free GPU buffers on
      // reassignment, and a voxel game re-meshes constantly.
      chunk.mesh.geometry.dispose();
      chunk.mesh.geometry = geo;
    } else {
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      chunk.mesh = mesh;
    }
    chunk.dirty = false;
    return chunk.mesh;
  }

  return {
    chunks,
    heightAt,
    getBlock,
    setBlock,
    isSolid,
    ensureChunk,
    meshChunk,
    /** Chunk coords covering a radius (in chunks) around a world position. */
    /** @param {number} wx @param {number} wz @param {number} radius @returns {Array<[number,number]>} */
    chunksAround(wx, wz, radius) {
      const cx = Math.floor(wx / CHUNK_X);
      const cz = Math.floor(wz / CHUNK_Z);
      /** @type {Array<[number,number]>} */
      const out = [];
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) out.push([cx + dx, cz + dz]);
      }
      // Nearest-first so the world fills in around the player, not in a corner.
      return out.sort((a, b) =>
        (Math.abs(a[0] - cx) + Math.abs(a[1] - cz)) - (Math.abs(b[0] - cx) + Math.abs(b[1] - cz)));
    },
  };
}
