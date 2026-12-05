# Conventions — scaffold-3d-terrain

<!-- How to write the game in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Creative Latitude — read this before anything else

This scaffold ships a **complete reference game**. It shows working structure, not the game
to build. Two very different kinds of rule live in the rulebook:

- **Invariants** (the strict sections of RULES.md) are sandbox and engine facts. Break one and
  you get a black screen, ground the player falls through, or a build the validator rejects.
  They are checked by `npm run codebase:check`. Never break them.
- **Everything else is the reference game's taste** — snow, beacons, the 90-second timer,
  the palette. All of it is yours to replace. This is a TERRAIN scaffold, not a snow
  scaffold: the same code makes desert dunes, volcanic ash, alien regolith, moorland or a
  golf course. Change the palette and the noise parameters, not the engine.

**Before deciding how it looks, read `ART.md` and the header of `terrainMaterial.js`.**
That header names the four techniques carrying the image and what happens if you drop one.

## Why this scaffold has a build step

**Vite tier**: `three` comes from npm and is bundled. The zero-build tier
(`scaffold-3d-arena` and friends) vendors three.js and uses an import map; this scaffold
trades that for custom shader injection, which is what the terrain material needs.

## Coding Standards

- Keep gameplay in `src/main.js`. Terrain, material and sky are stable infrastructure —
  extend them, do not rewrite them.
- **Role-locked colour.** Whatever palette you pick, hazards and rewards must never share a
  hue with the ground.

## Verification

- `npm run codebase:check`, `npx tsc --noEmit` and `npm run build` must pass.
- The game reaches the menu with zero console errors, and the player walks the terrain
  without sinking or hovering.
