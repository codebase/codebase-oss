# scaffold-3d-physics — DOX rail

This scaffold ships a DOX tree of AGENTS.md files. **Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.** They are binding local contracts — what is yours to build, what is guarded, and the exact conventions. They never lie; do not guess.

## Purpose
3D Physics Playground: a browser 3D game with **real rigid-body physics** (cannon-es): rolling, stacking, collisions, and forces. Installed from npm, bundled by Vite (`npm install` then `npm run build` → `dist/`). No binary assets — visuals are generated in code, audio is WebAudio synth. The scaffold boots a complete reference game (MARBLE RUSH); most build requests are satisfied by rewriting `src/main.js`.

## Ownership
- **Yours to build:** `src/main.js` (the game), `src/sfx.js`, `src/hiscore.js`, `styles/game.css`, new helper modules under `src/`, and `index.html`'s title/meta.
- **Stable infrastructure (edit only for real engine work):** `src/engine.js` (boot kernel), `src/physics.js` (fixed-step world), `src/input.js`.
- **Guarded (do not edit):** `vite.config.js`, `tsconfig.json`, `package.json`, everything under `.codebase/`, `dist/`. `RULES.md` is the invariant source of truth; `ART.md` is the art cookbook.

## Local Contracts (repo-wide)
- Dependencies come from `package.json` and are bundled — never a CDN, never an import map.
- Zero binary assets: generate textures and geometry in code; synthesize audio in `src/sfx.js`.
- **Fixed timestep is non-negotiable.** Call `physics.step(dt)` exactly once per frame. NEVER call `world.step(dt)` with the frame delta — variable steps are non-deterministic and let fast bodies tunnel through thin walls. `codebase:check` fails the build on this.
- **Bodies and meshes are linked, not synced by hand.** `physics.link(mesh, body)` copies the transform for you every step.
- **No physics in the render loop.** Apply forces before `physics.step(dt)`, read positions after it.
- **Character bodies use `fixedRotation`** — a capsule that topples over is the single most common physics-character bug.
- Input: keyboard AND pointer/touch, both, always. No pointer lock.
- States: menu (tap = audio unlock) → play → gameover (score + best + instant retry, ~0.5s lockout).
- The reference game's theme, palette and props are DEFAULTS. Replacing them is expected — see RULES.md "Creative Latitude".
- Bright or pastel themes still need strong value contrast. Never combine a near-white scene background with near-white floor, walls, and props; use a midtone environment or dark silhouettes so gameplay remains legible after lighting, fog, and bloom.

## Work Guidance
First moves: read `src/main.js`, then `RULES.md` and `ART.md`, then act. Heavy iteration on `src/main.js` alone is the normal shape of a game build. Don't narrate — act.

## Verification
`npm run codebase:check`, `npx tsc --noEmit` and `npm run build` must pass, and the game must complete a menu → play → game-over → retry cycle with zero console errors.
