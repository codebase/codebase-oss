# scaffold-3d-voxel — DOX rail

**Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.**

## Purpose
A **3D voxel sandbox** (Minecraft-like) on Three.js, bundled by Vite. Chunked, greedy-culled,
seeded terrain with block place/break and a first-person controller. No binary assets — the
block atlas is painted on a canvas at boot. Boots a complete reference game (BLOCKFALL).

## Ownership
- **Yours to build:** `src/main.js` (the game), `src/textures.js` (block look), `styles/game.css`, new modules under `src/`.
- **Stable infrastructure:** `src/world.js` (chunks/generation/meshing), `src/engine.js`, `src/input.js`. Extend rather than rewrite.
- **Guarded:** `vite.config.js`, `tsconfig.json`, `package.json`, `.codebase/**`, `dist/`.

## Local Contracts
- Terrain generation is a pure function of `(x, z, seed)` — never `Math.random()`.
- Only DIRTY chunks re-mesh; cull faces against solid neighbours; dispose replaced geometry.
- Collision is AABB vs the block grid, one axis at a time. No physics engine.
- No pointer lock; drag to look. Keyboard AND touch, always.
- The reference game's blocks, palette and goal are DEFAULTS — see RULES.md "Creative Latitude".

## Work Guidance
First moves: read `src/main.js`, then `RULES.md`, then `src/world.js` only if you need to
change how the world itself works. A new block type is `BLOCKS` + a tile painter, nothing more.

## Verification
`npm run codebase:check`, `npx tsc --noEmit`, `npm run build`, and a walk/mine/place cycle
with zero console errors.
