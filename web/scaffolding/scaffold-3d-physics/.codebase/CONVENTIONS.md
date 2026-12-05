# Conventions — scaffold-3d-physics

<!-- How to write the game in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Creative Latitude — read this before anything else

This scaffold ships a **complete reference game**. It is there to show you working
structure, not to tell you what to build. Two very different kinds of rule live in the
rulebook and you must not confuse them:

- **Invariants** (the strict sections of RULES.md) are sandbox and engine facts. Break one
  and you get a black screen, a memory leak, or a build the validator rejects. They are
  checked by `npm run codebase:check`. Never break them.
- **Everything else is the reference game's taste** — its theme, title, palette, props,
  enemies, camera framing and difficulty curve. All of it is yours to replace.
  Reproducing the reference game's *look* is not the goal and is usually a failure: the
  user asked for **their** game, not this one.

**Before deciding how the game looks, read `ART.md`.** "Zero binary assets" is a rule
about *files*, not about *fidelity*: composed multi-part meshes, lathed and extruded
forms, procedural `CanvasTexture` materials, emissive accents, rim lighting and
instanced crowds are all available and all zero-byte. A game built from untextured
boxes and spheres has under-used this scaffold, not respected it.

## Why this scaffold has a build step

This is the **Vite tier**. Unlike `scaffold-3d-arena` and its siblings (which vendor
Three.js and use an import map with no bundler), this scaffold installs from npm and
builds with Vite. That buys three things the zero-build tier cannot have:

- npm packages — `three + cannon-es`
- `three/addons/**` (postprocessing, controls, loaders) without hand-vendoring each file
- real bundling, so imports resolve the way every tutorial and every model expects

The cost is an `npm install` and a `vite build` before preview.

## Colliders — declaring size and position once

A physics game keeps TWO worlds: what you SEE (three.js meshes) and what you
COLLIDE with (cannon bodies). Nothing keeps them in sync for you, and every
common bug in a generated physics game comes from them disagreeing:

| Symptom | Cause |
|---|---|
| Player walks through a wall / crate | mesh added with `scene.add()`, no body ever created |
| Player clips into geometry | collider smaller than the mesh, or offset from it |
| Ground looks solid but is void; player falls out of the world | the visual floor was widened or moved and the collider was not |

**So: never declare size and position twice.**

```js
// RIGHT — one declaration, mesh and collider derived from the same numbers
physics.spawnBox({ size: [4, 1, 4], pos: [0, 0, 0], mass: 0, color: 0x556677 });
physics.spawnSphere({ radius: 0.8, pos: [0, 3, 0], mass: 2 });

// RIGHT — composed Group: measure the collider FROM the mesh
engine.scene.add(group);
physics.attachBoxCollider(group, { mass: 0 });

// RIGHT — deliberately non-solid (pickups, particles, HUD props)
physics.decorate(sparkle);

// WRONG — the two can drift, and nothing will tell you
engine.scene.add(platform);
physics.link(platform, boxBody({ size: [4, 1, 4], pos: [0, 0, 0] })); // typed twice
```

- **Press `` ` `` in game to wireframe every collider** (`physics.setDebug`). A
  missing or misaligned collider is invisible until you fall through it — this
  makes it a one-glance check.

## Coding Standards

- Keep gameplay in `src/main.js`; split a module out only when a system grows.
- **Role-locked colour.** Player, hazard and reward must never share a hue — a player
  who cannot tell a pickup from a threat at a glance loses unfairly, and that reads as a
  bug. *Which* hues is your choice; pick a palette that fits this game's theme.
- **Value contrast survives the renderer.** A bright or pastel theme is allowed, but
  never pair a near-white scene background with near-white floor, walls, and gameplay
  objects. Lighting, fog, and bloom wash those values together. Use a midtone
  environment or dark silhouettes, and reserve the brightest values for focal objects.
- Difficulty must ramp — a game with a flat curve stops being interesting in 20 seconds.

## Verification

- `npm run codebase:check`, `npx tsc --noEmit` and `npm run build` must all pass.
- The game reaches the menu with zero console errors and completes a
  menu → play → game-over → retry cycle.

## Things to Avoid

- No CSS framework.
- No backend/auth/payments unless the prompt clearly requires them.
