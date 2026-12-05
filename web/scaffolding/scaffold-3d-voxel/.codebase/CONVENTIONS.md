# Conventions — scaffold-3d-voxel

<!-- How to write the game in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Creative Latitude — read this before anything else

This scaffold ships a **complete reference game**. It shows you working structure, not the
game to build. Two very different kinds of rule live in the rulebook:

- **Invariants** (the strict sections of RULES.md) are sandbox and engine facts. Break one and
  you get a black screen, a memory leak, a frame-rate collapse, or a build the validator
  rejects. They are checked by `npm run codebase:check`. Never break them.
- **Everything else is the reference game's taste** — its block palette, world size, theme,
  goal and HUD. All of it is yours to replace. Reproducing BLOCKFALL is a failure, not
  compliance: the user asked for **their** game.

A voxel engine is a *setting*, not a genre. The same world code supports mining/crafting,
tower defence on destructible terrain, a parkour course, a dungeon crawler, a farming sim,
a puzzle game about digging. Change the goal, not the engine.

**Before deciding how it looks, read `ART.md` and `src/textures.js`.** Every block face is
painted into one canvas atlas at boot — retexturing the entire world is that one file.

## Why this scaffold has a build step

This is the **Vite tier**: `three` is installed from npm and bundled. The zero-build tier
(`scaffold-3d-arena` and friends) vendors three.js and uses an import map with no bundler;
this scaffold trades that for the npm ecosystem.

Note there is **no physics engine here** and that is deliberate: voxel collision is a cheap
AABB test against the block grid, and a rigid-body engine would be both slower and wrong
for a world made of axis-aligned cubes.

## Coding Standards

- Keep gameplay in `src/main.js`; the world engine in `src/world.js` is stable infrastructure.
- Add a block type by appending to `BLOCKS` in `world.js` and painting its tile in
  `textures.js`. Nothing else needs to change.
- **Role-locked colour.** Whatever palette you choose, hazards and rewards must never share
  a hue with ordinary terrain.

## Verification

- `npm run codebase:check`, `npx tsc --noEmit` and `npm run build` must pass.
- You can walk, look, mine and place with zero console errors, and the frame rate holds
  while moving (chunks stream in without a stall).
