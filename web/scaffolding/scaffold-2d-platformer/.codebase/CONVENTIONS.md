# Conventions — scaffold-2d-platformer

<!-- How to write the game in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Creative Latitude — read this before anything else

This scaffold ships a **complete reference game**. It is there to show you working
structure, not to tell you what to build. Two very different kinds of rule live in the
rulebook and you must not confuse them:

- **Invariants** (the strict sections of RULES.md) are sandbox and engine facts. Break one
  and you get a blank canvas or a build the validator rejects. They are checked by
  `npm run codebase:check`. Never break them.
- **Everything else is the reference game's taste** — its theme, title, palette, props,
  enemies and difficulty curve. All of it is yours to replace. Reproducing the reference
  game's *look* is not the goal and is usually a failure: the user asked for **their**
  game, not this one.

Phaser's `Graphics.generateTexture()` (see `src/textures.js`) is the whole art pipeline:
you can draw shading, outlines, gradients and detail into a texture at boot without a
single image file. Flat coloured rectangles are a choice, not a constraint.

## Why this scaffold has a build step

This is the **Vite tier**. Unlike `scaffold-3d-arena` and its siblings (which vendor
Three.js and use an import map with no bundler), this scaffold installs from npm and
builds with Vite. That buys three things the zero-build tier cannot have:

- npm packages — `phaser`
- `three/addons/**` (postprocessing, controls, loaders) without hand-vendoring each file
- real bundling, so imports resolve the way every tutorial and every model expects

The cost is an `npm install` and a `vite build` before preview.

## Coding Standards

- Keep gameplay in `src/main.js`; split a module out only when a system grows.
- **Role-locked colour.** Player, hazard and reward must never share a hue — a player
  who cannot tell a pickup from a threat at a glance loses unfairly, and that reads as a
  bug. *Which* hues is your choice; pick a palette that fits this game's theme.
- Difficulty must ramp — a game with a flat curve stops being interesting in 20 seconds.

## Verification

- `npm run codebase:check`, `npx tsc --noEmit` and `npm run build` must all pass.
- The game reaches the menu with zero console errors and completes a
  menu → play → game-over → retry cycle.

## Things to Avoid

- No CSS framework.
- No backend/auth/payments unless the prompt clearly requires them.
