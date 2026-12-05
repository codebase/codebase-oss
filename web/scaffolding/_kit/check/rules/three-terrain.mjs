// @ts-check
/**
 * three-terrain — the heightfield tier: src/noise.js is the single authority
 * on ground height, it is a pure function of (x, z, seed), no GLSL copy of it
 * exists to drift from the JavaScript one, and the LOD rings follow the player.
 */
import { stripComments } from '../lib.mjs';

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function threeTerrain(ctx) {
  const srcFiles = ctx.walk('src').filter((f) => f.endsWith('.js'));
  const allSrc = srcFiles.map(ctx.read).join('\n');

  if (!ctx.exists('src/noise.js')) {
    ctx.error('missing-noise-module', 'src/noise.js is missing — it owns terrainHeight(), the single authority on ground height.', 'src/noise.js');
  }
  if (/Math\.random\s*\(\)/.test(stripComments(ctx.read('src/noise.js')))) {
    ctx.error('unseeded-terrain', 'src/noise.js uses Math.random() — height must be a pure function of (x, z, seed) or the landform changes shape as the player walks and regenerates.', 'src/noise.js',
      'Use the hash2/fbm helpers already in the file.');
  }

  // Two height functions — one in JS for collision, one in GLSL for the mesh —
  // drift, and then the visible ground and the walkable ground differ.
  const gameOnly = srcFiles.filter((f) => f !== 'src/noise.js').map(ctx.read).join('\n');
  if (/terrainHeight\s*\(\s*vec2|float\s+terrainHeight/.test(gameOnly)) {
    ctx.error('duplicate-height-function', 'A GLSL terrainHeight() exists alongside the JavaScript one. Two copies drift, and then the ground the player sees is not the ground they walk on. Displace the mesh on the CPU from src/noise.js instead.', 'src/terrain.js');
  }
  if (!/terrain\.update\s*\(/.test(allSrc)) {
    ctx.warn('terrain-never-follows', 'Nothing calls terrain.update(x, z) — the LOD rings will not follow the player and the world ends at the starting tile.');
  }
}
