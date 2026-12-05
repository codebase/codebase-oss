// @ts-check
/**
 * Terrain mesh: nested LOD rings displaced from `terrainHeight`.
 *
 * WHY RINGS AND NOT ONE BIG PLANE. A single plane fine enough to show
 * centimetre ripples at your feet would need millions of triangles to also
 * reach the horizon. Nested rings give near-camera detail and cheap distance:
 * the innermost tile is small and dense, each surrounding ring doubles its
 * extent while keeping the same vertex count, so triangle density falls off
 * with distance roughly the way screen-space detail does.
 *
 * The rings are built ONCE at the origin and then the whole group is moved to
 * follow the player, re-displacing vertices as it goes. Snapping that motion to
 * the ring's own grid spacing matters: move by half a cell and every vertex
 * lands on a different bit of noise each frame, which makes the ground appear
 * to crawl. Look for `snap` below.
 *
 * Vertex colours carry the surface state (snow / rock / wind-scoured) so the
 * material can blend without a texture lookup — see terrainMaterial.js.
 */
import * as THREE from 'three';
import { TERRAIN, terrainHeight, terrainNormal } from './noise.js';

/** Vertices per side of every ring tile. Higher = denser everywhere. */
const RING_SEGMENTS = 96;
/** Innermost tile half-extent, metres. */
const INNER_EXTENT = 24;
/** Ring count. Each doubles the extent, so reach is INNER_EXTENT * 2^(n-1). */
const RING_COUNT = 6;

/**
 * @typedef {Object} Ring
 * @property {THREE.Mesh} mesh
 * @property {number} extent   half-width in metres
 * @property {number} spacing  world metres between vertices
 * @property {number} inner    half-width of the hole cut for the next ring in
 */

/**
 * Build one ring as a grid with its centre removed (except the innermost,
 * which is solid). Removing the centre is what stops six rings stacking
 * z-fighting geometry on top of each other.
 * @param {number} extent @param {number} inner
 */
function ringGeometry(extent, inner) {
  const seg = RING_SEGMENTS;
  const step = (extent * 2) / seg;
  const positions = [];
  const indices = [];
  /** grid index -> vertex index, or -1 when the vertex was skipped */
  const map = new Int32Array((seg + 1) * (seg + 1)).fill(-1);

  for (let j = 0; j <= seg; j++) {
    for (let i = 0; i <= seg; i++) {
      const x = -extent + i * step;
      const z = -extent + j * step;
      // Keep a vertex if it is outside the hole, or on the hole's own edge so
      // the seam has something to stitch to.
      if (inner > 0 && Math.abs(x) < inner - step * 0.5 && Math.abs(z) < inner - step * 0.5) continue;
      map[j * (seg + 1) + i] = positions.length / 3;
      positions.push(x, 0, z);
    }
  }
  for (let j = 0; j < seg; j++) {
    for (let i = 0; i < seg; i++) {
      const a = map[j * (seg + 1) + i];
      const b = map[j * (seg + 1) + i + 1];
      const c = map[(j + 1) * (seg + 1) + i];
      const d = map[(j + 1) * (seg + 1) + i + 1];
      if (a < 0 || b < 0 || c < 0 || d < 0) continue;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
  geo.setIndex(indices);
  return { geo, spacing: step };
}

/**
 * @param {THREE.Material} material
 */
export function createTerrain(material) {
  const group = new THREE.Group();
  /** @type {Ring[]} */
  const rings = [];

  let extent = INNER_EXTENT;
  let inner = 0;
  for (let r = 0; r < RING_COUNT; r++) {
    const { geo, spacing } = ringGeometry(extent, inner);
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    // Only the inner rings cast — a 1.5 km ring casting into the shadow
    // cascade wastes the whole map on geometry nobody sees shadowed.
    mesh.castShadow = r < 2;
    mesh.frustumCulled = false; // it is always around the camera
    group.add(mesh);
    rings.push({ mesh, extent, spacing, inner });
    inner = extent;
    extent *= 2;
  }

  const colour = new THREE.Color();
  const snow = new THREE.Color(0xa8b8cc);
  const rock = new THREE.Color(0x33353d);
  const scoured = new THREE.Color(0x93a6bd);

  /**
   * Displace one ring's vertices for a given world centre.
   * @param {Ring} ring @param {number} cx @param {number} cz
   */
  function displace(ring, cx, cz) {
    const pos = /** @type {THREE.BufferAttribute} */ (ring.mesh.geometry.attributes.position);
    const nrm = /** @type {THREE.BufferAttribute} */ (ring.mesh.geometry.attributes.normal);
    const col = /** @type {THREE.BufferAttribute} */ (ring.mesh.geometry.attributes.color);
    // Normals sampled at the ring's own spacing: a distant ring asking for
    // centimetre detail just produces noise it cannot resolve.
    const eps = Math.max(0.25, ring.spacing * 0.5);
    for (let v = 0; v < pos.count; v++) {
      const wx = cx + pos.getX(v);
      const wz = cz + pos.getZ(v);
      pos.setY(v, terrainHeight(wx, wz));
      const n = terrainNormal(wx, wz, eps);
      nrm.setXYZ(v, n[0], n[1], n[2]);

      // Surface state from slope and exposure. Steep faces lose their snow;
      // crests get scoured by the wind and pack harder than the lee slopes.
      const slope = 1 - n[1];
      const rockAmt = THREE.MathUtils.smoothstep(slope, 0.32, 0.62);
      const exposure = THREE.MathUtils.smoothstep(n[1], 0.93, 1.0);
      colour.copy(snow).lerp(scoured, exposure * 0.55).lerp(rock, rockAmt);
      col.setXYZ(v, colour.r, colour.g, colour.b);
    }
    pos.needsUpdate = true;
    nrm.needsUpdate = true;
    col.needsUpdate = true;
    ring.mesh.geometry.computeBoundingSphere();
  }

  let lastX = Infinity;
  let lastZ = Infinity;

  return {
    group,
    rings,

    /**
     * Re-centre the terrain on a world position. Cheap when nothing moved far
     * enough to matter, so it is safe to call every frame.
     * @param {number} x @param {number} z @param {boolean} [force]
     */
    update(x, z, force = false) {
      for (const ring of rings) {
        // Snap to this ring's grid. Without it the noise sampled per vertex
        // shifts every frame and the whole surface appears to crawl.
        const snap = ring.spacing;
        const cx = Math.round(x / snap) * snap;
        const cz = Math.round(z / snap) * snap;
        if (!force && cx === ring.mesh.position.x && cz === ring.mesh.position.z) continue;
        ring.mesh.position.set(cx, 0, cz);
        displace(ring, cx, cz);
      }
      lastX = x;
      lastZ = z;
    },

    /** Rebuild everything — call after changing TERRAIN or the seed. */
    regenerate() {
      this.update(Number.isFinite(lastX) ? lastX : 0, Number.isFinite(lastZ) ? lastZ : 0, true);
    },

    /** Total triangles, for the overlay. */
    triangleCount() {
      return rings.reduce((n, r) => n + (r.mesh.geometry.index?.count || 0) / 3, 0);
    },

    dispose() {
      for (const r of rings) r.mesh.geometry.dispose();
    },
  };
}

/** Furthest distance the terrain reaches, for fog and camera far-plane setup. */
export const TERRAIN_REACH = INNER_EXTENT * 2 ** (RING_COUNT - 1);

export { TERRAIN };
