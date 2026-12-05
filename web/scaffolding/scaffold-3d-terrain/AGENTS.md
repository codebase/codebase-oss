# scaffold-3d-terrain — DOX rail

**Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.**

## Purpose
A **3D open-terrain** game on Three.js, bundled by Vite. Procedurally generated,
wind-sheared landform with multi-scale detail shading, fake subsurface scattering and
aerial perspective — built to look like *material*, not like coloured polygons. No binary
assets. Boots a complete reference game (RIDGELINE).

## Ownership
- **Yours to build:** `src/main.js` (the game), `styles/game.css`, new modules under `src/`.
- **Stable infrastructure (extend, don't rewrite):** `src/noise.js` (the height authority),
  `src/terrain.js` (LOD rings), `src/terrainMaterial.js` (the shading), `src/sky.js`,
  `src/overlay.js`, `src/engine.js`, `src/input.js`.
- **Guarded:** `vite.config.js`, `tsconfig.json`, `package.json`, `.codebase/**`, `dist/`.

## Local Contracts
- `terrainHeight()` in `noise.js` is the only authority on ground height. No second copy,
  and no vertex-shader displacement.
- Generation is seeded — a pure function of `(x, z, seed)`.
- `terrain.update(x, z)` every frame; keep the grid snapping.
- Warm sun, cool ambient, fog matched to the sky horizon, terrain material's own fog off.
- Zero binary assets; detail maps are painted on a canvas at boot.
- The reference game's snow theme is a DEFAULT — this scaffold is terrain, not snow.

## Work Guidance
First moves: read `src/main.js`, then `RULES.md`, then `terrainMaterial.js`'s header if you
are changing the look. Tune by opening the overlay and LOOKING, not by reasoning.

## Verification
`npm run codebase:check`, `npx tsc --noEmit`, `npm run build`, and a walk across the terrain
with zero console errors.
