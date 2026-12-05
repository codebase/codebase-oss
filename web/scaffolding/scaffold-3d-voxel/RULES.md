# Project Rules

<!-- Hard constraints the agent must follow on every build turn. -->
<!-- How to write the game (why Vite, standards, verification) is .codebase/CONVENTIONS.md. -->

## Creative Latitude

The reference game in this scaffold shows working structure, not what to build. The
invariants below are sandbox and engine facts — `npm run codebase:check` verifies them;
break one and you get a black screen, a memory leak, a frame-rate collapse, or a
rejected build. Everything else (block palette, world size, theme, goal, HUD) is yours
to replace: a voxel engine is a *setting*, not a genre, and reproducing BLOCKFALL is a
failure — the user asked for **their** game. **Before deciding how it looks, read
`ART.md` and `src/textures.js`.**

## Scaffold Invariants

A browser **3D voxel sandbox** (Minecraft-like) on **Three.js**, bundled by Vite.

- `src/world.js` owns chunk storage, terrain generation and meshing. `src/main.js` is the
  game. `src/textures.js` is the block atlas.
- `vite.config.js` must keep `base: './'` — the preview serves `dist/` from a nested path.
- Every module starts with `// @ts-check`; `npx tsc --noEmit` must pass.
- Do not convert this scaffold back to an import map — the manifest, preview mode and
  validator all assume `dist/`.

## Game Invariants (strict)

- **ZERO binary assets.** Block textures are painted into a `CanvasTexture` atlas at boot.
  No .png/.mp3/.glb — none ship and none can be created.
- **No CDN.** Dependencies go in `package.json` and get bundled.
- **Terrain must be SEEDED.** Height and block type are pure functions of `(x, z, seed)`.
  Never `Math.random()` in generation — a chunk that regenerates differently loses player
  edits and makes the world flicker as you walk. `codebase:check` fails the build on this.
- **Mesh per CHUNK, and only DIRTY chunks.** Editing one block re-meshes its chunk (plus a
  neighbour if the block was on a seam) — never the world.
- **Cull hidden faces.** Only emit a face when the neighbouring block is not solid. Without
  this a single chunk emits ~20x the triangles it needs and the frame rate collapses.
- **Budget the meshing.** Build at most a chunk or two per frame (`MESH_BUDGET_PER_FRAME`).
  Meshing every pending chunk in one frame is a visible freeze.
- **Dispose old geometry** when re-meshing or unloading a chunk. Three.js does not free GPU
  buffers on `scene.remove` or on reassignment, and a voxel game re-meshes constantly.
- **Player edits live separately** from generated terrain, so regeneration never erases them.
- **Collision is AABB against the grid, resolved one axis at a time.** Resolving all three
  at once makes the player catch on the seam between two flush blocks.
- **No pointer lock** — the preview iframe may deny it. Look with drag.
- **Both input schemes, always.** Keyboard AND pointer/touch.
- **State structure.** menu → play; the menu tap is also the audio-unlock gesture.
- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.
- No physics engine — the grid is the collision system. No infinite render distance;
  `RENDER_RADIUS` exists to bound the work. No re-meshing inside the render loop beyond
  the per-frame budget.
