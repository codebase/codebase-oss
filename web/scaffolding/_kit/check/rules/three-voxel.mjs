// @ts-check
/**
 * three-voxel — the block-grid tier: src/world.js owns chunk storage,
 * generation and meshing; terrain is a pure function of (x, z, seed) so a
 * reloaded chunk matches the one the player edited; and meshing culls faces
 * against neighbours so a chunk does not emit ~20x the triangles it needs.
 */
import { stripComments } from '../lib.mjs';

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function threeVoxel(ctx) {
  if (!ctx.exists('src/world.js')) {
    ctx.error('missing-world-module', 'src/world.js is missing — it owns chunk storage, generation and meshing.', 'src/world.js');
  }
  // Comments are stripped first: world.js documents the Math.random() trap it
  // exists to avoid, and prose about a rule must not trip the rule.
  const worldCode = stripComments(ctx.read('src/world.js'));
  if (/Math\.random\s*\(\)/.test(worldCode)) {
    ctx.error('unseeded-terrain', 'src/world.js uses Math.random() — terrain must be a pure function of (x, z, seed) or the world changes every time a chunk reloads and player edits appear to vanish.', 'src/world.js',
      'Use the hash2/fbm helpers already in the file.');
  }
  if (!/isSolid\s*\(/.test(worldCode)) {
    ctx.warn('no-face-culling', 'Chunk meshing does not appear to test neighbours — without face culling a chunk emits ~20x the triangles it needs.');
  }
}
