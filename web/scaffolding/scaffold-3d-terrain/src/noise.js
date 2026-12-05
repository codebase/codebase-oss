// @ts-check
/**
 * Seeded noise and the terrain height function.
 *
 * ONE SOURCE OF TRUTH, ON PURPOSE. The height function lives here in JavaScript
 * ONLY, and the mesh is displaced on the CPU from it (see terrain.js). The
 * tempting alternative — displace in a vertex shader for free LOD morphing —
 * needs the same noise written twice, once in JS for collision and once in GLSL
 * for the mesh. Those two copies drift the moment anyone edits one, and the
 * failure mode is brutal: the ground you SEE and the ground you WALK ON become
 * different surfaces, so the player sinks into hills or hovers above valleys.
 * Building the mesh from the one function makes that impossible.
 *
 * Cost of the choice: regenerating terrain is a one-off CPU pass (~100 ms for
 * the default rings) instead of free. Worth it.
 *
 * WHY IT LOOKS LIKE TERRAIN AND NOT LUMPS. A plain stack of fBm octaves has no
 * direction, so it reads as blobs. Real dune fields are cut by a prevailing
 * wind, so every layer here is SHEARED along a wind bearing: coordinates rotate
 * into wind space and stretch along it, which makes ridges run crosswind and
 * troughs run downwind. That single transform is most of the difference between
 * "procedural hills" and "somewhere".
 *
 * Three scales, so detail is legible at three distances at once:
 *   macro  ~120 m   the landform you navigate by
 *   drift   ~18 m   wind lobes and dune faces
 *   ripple   ~2 m   sastrugi — the detail at your feet
 */

/** Deterministic hash. Never Math.random(): the world must be identical on reload. */
/** @param {number} ix @param {number} iy @param {number} seed */
function hash2(ix, iy, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * Smooth value noise in [0,1]. Quintic fade, so the first derivative is
 * continuous and normals computed from this do not show grid creases.
 * @param {number} x @param {number} y @param {number} [seed]
 */
export function noise2(x, y, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/**
 * Fractal sum, roughly [-1,1].
 * @param {number} x @param {number} y @param {number} octaves @param {number} [seed]
 */
export function fbm(x, y, octaves, seed = 0) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o++) {
    sum += (noise2(fx, fy, seed + o * 17) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    // Deliberately not exactly 2.0 — octaves at exact powers of two align into
    // a visible square grid.
    fx *= 2.03;
    fy *= 1.97;
  }
  return sum / norm;
}

/**
 * Terrain parameters. Every field is a live slider in the overlay — these are
 * numbers you tune by LOOKING, not by reasoning about them.
 */
export const TERRAIN = {
  seed: 1337,
  /** Wind bearing, radians. Rotates the shear applied to every layer. */
  windAngle: 0.7,
  /** Peak-to-trough of the macro landform, metres. */
  macroAmp: 26,
  /** Wavelength of the macro landform, metres. */
  macroScale: 120,
  driftAmp: 4.2,
  driftScale: 18,
  rippleAmp: 0.42,
  rippleScale: 2.0,
  /** How hard layers stretch along the wind. 1 = isotropic, and looks generic. */
  windStretch: 3.4,
};

/**
 * Ground height at a world XZ position, in metres.
 *
 * THE authority on where the ground is — the mesh, the player and everything
 * else derive from this one function.
 * @param {number} x @param {number} z
 * @returns {number}
 */
export function terrainHeight(x, z) {
  const t = TERRAIN;
  const c = Math.cos(t.windAngle);
  const s = Math.sin(t.windAngle);
  // Rotate into wind space, then stretch along it, so ridges run crosswind.
  const wx = (x * c - z * s) / t.windStretch;
  const wz = x * s + z * c;

  const macro = fbm(x / t.macroScale, z / t.macroScale, 4, t.seed) * t.macroAmp;
  const drift = fbm(wx / t.driftScale, wz / t.driftScale, 3, t.seed + 101) * t.driftAmp;
  // Ridged (abs-folded) so ripples read as sharp wind-cut crests rather than
  // soft bumps. The fold is what makes them look carved.
  const rRaw = fbm(wx / t.rippleScale, wz / t.rippleScale, 2, t.seed + 211);
  const ripple = (1 - Math.abs(rRaw)) * t.rippleAmp;

  return macro + drift + ripple;
}

/**
 * Surface normal by central difference. `eps` trades detail for smoothness —
 * small values pick up ripples, large values give the broad slope.
 * @param {number} x @param {number} z @param {number} [eps]
 * @returns {[number, number, number]}
 */
export function terrainNormal(x, z, eps = 0.35) {
  const hL = terrainHeight(x - eps, z);
  const hR = terrainHeight(x + eps, z);
  const hD = terrainHeight(x, z - eps);
  const hU = terrainHeight(x, z + eps);
  const nx = hL - hR;
  const nz = hD - hU;
  const ny = 2 * eps;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/** Slope in [0,1]: 0 flat, 1 vertical. Drives rock-vs-snow blending. */
/** @param {number} x @param {number} z @param {number} [eps] */
export function terrainSlope(x, z, eps = 0.6) {
  return 1 - terrainNormal(x, z, eps)[1];
}
