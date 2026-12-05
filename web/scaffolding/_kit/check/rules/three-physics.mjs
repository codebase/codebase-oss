// @ts-check
/**
 * three-physics — the cannon-es tier's correctness rules: src/physics.js owns
 * the fixed-timestep accumulator, game code never calls world.step(dt) with
 * a variable delta, something actually steps the world, and meshes added to
 * the scene get colliders (the bug these games actually ship with).
 */
import { stripComments } from '../lib.mjs';

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function threePhysics(ctx) {
  const srcFiles = ctx.walk('src').filter((f) => f.endsWith('.js'));
  const allSrc = srcFiles.map(ctx.read).join('\n');

  if (!ctx.exists('src/physics.js')) {
    ctx.error('missing-physics-module', 'src/physics.js is missing — it owns the fixed-timestep accumulator.', 'src/physics.js');
  }
  // The single most important correctness rule in this tier. Scoped to GAME
  // code: src/physics.js is the module that legitimately owns world.step(),
  // and its doc comment names the anti-pattern it exists to prevent.
  const gameSrc = stripComments(srcFiles.filter((f) => f !== 'src/physics.js').map(ctx.read).join('\n'));
  if (/world\.step\s*\(\s*dt\b/.test(gameSrc)) {
    ctx.error('variable-physics-step', 'world.step(dt) advances physics by a variable delta — non-deterministic, and it lets fast bodies tunnel through walls. Call physics.step(dt), which consumes time in fixed 1/60 slices.', 'src/main.js',
      'See src/physics.js: FIXED_STEP + accumulator.');
  }
  if (!/physics\.step\s*\(/.test(allSrc)) {
    ctx.warn('physics-never-stepped', 'Nothing calls physics.step(dt) — the physics world will never advance.');
  }

  // A mesh added to the scene with no collider: the player walks through
  // walls and falls through floors that look solid. Counting is a heuristic —
  // a raw scene.add() is fine for a decoration — so the soft case warns.
  const gameOnly = stripComments(
    srcFiles.filter((f) => !['src/physics.js', 'src/engine.js', 'src/input.js'].includes(f)).map(ctx.read).join('\n'),
  );
  const rawAdds = (gameOnly.match(/scene\.add\s*\(/g) || []).length;
  const safeSpawns = (gameOnly.match(/physics\.(spawnBox|spawnSphere|link|attachBoxCollider|decorate)\s*\(/g) || []).length;
  if (rawAdds > 0 && safeSpawns === 0) {
    ctx.error('meshes-without-colliders', 'Meshes are added to the scene but nothing creates a collider — the player will pass through every one of them.', 'src/main.js',
      'Use physics.spawnBox()/spawnSphere() to build mesh and collider together, or physics.decorate(mesh) for something deliberately non-solid.');
  } else if (rawAdds > safeSpawns) {
    ctx.warn('possible-missing-colliders', `scene.add() is called ${rawAdds}x but only ${safeSpawns} collider/decorate call(s) exist — anything solid without a collider is walk-through.`, 'src/main.js',
      'physics.auditUnlinked() logs the exact meshes at runtime; press ` in-game to wireframe every collider.');
  }
}
