# Project Context

**What this is:** a 3D voxel sandbox — a Minecraft-like block world you can walk through,
mine and build in.

**Current state:** a complete, playable reference game (BLOCKFALL) that builds and runs out
of the box: seeded infinite-feeling terrain, chunk streaming, block place/break, a hotbar,
and a first-person controller with grid collision. It exists to be *replaced* — it
demonstrates the engine wiring any voxel game needs.

**Tier:** Vite (npm install + `vite build` → `dist/`). Three.js only; there is deliberately
no physics engine, because voxel collision is a grid test.

**Constraints that shape every decision:** the preview sandbox cannot fetch remote URLs and
no binary assets ship, so the block atlas is generated in code (`src/textures.js`).

**A voxel engine is a setting, not a genre** — mining, building, tower defence on
destructible terrain, parkour, dungeon crawling and puzzle games all fit on this skeleton.
