# scaffold-3d-tps — DOX rail

This scaffold ships a DOX tree of AGENTS.md files. **Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.** They are binding local contracts — what is yours to build, what is guarded, and the exact conventions. They never lie; do not guess.

## Purpose
3D Third-Person Action: a browser 3D **third-person action** game — a character controller, a chase camera, and physics platforms. Installed from npm, bundled by Vite (`npm install` then `npm run build` → `dist/`). No binary assets — visuals are generated in code, audio is WebAudio synth. The scaffold boots a complete reference game (RELIC RUN); most build requests are satisfied by rewriting `src/main.js`.

## Ownership
- **Yours to build:** `src/main.js` (the game), `src/sfx.js`, `src/hiscore.js`, `styles/game.css`, new helper modules under `src/`, and `index.html`'s title/meta.
- **Stable infrastructure (edit only for real engine work):** `src/engine.js` (boot kernel), `src/physics.js` (fixed-step world), `src/input.js`.
- **Guarded (do not edit):** `vite.config.js`, `tsconfig.json`, `package.json`, everything under `.codebase/`, `dist/`. `RULES.md` is the invariant source of truth; `ART.md` is the art cookbook.

## Local Contracts (repo-wide)
- Dependencies come from `package.json` and are bundled — never a CDN, never an import map.
- Zero binary assets: generate textures and geometry in code; synthesize audio in `src/sfx.js`.
- **Fixed timestep is non-negotiable.** Call `physics.step(dt)` exactly once per frame; never `world.step(dt)`. `codebase:check` fails the build on this.
- **The character body sets `fixedRotation = true`** and calls `updateMassProperties()`. Without it the capsule topples and the camera rolls with it.
- **Ground detection is a raycast**, not `velocity.y === 0` — the latter is true at the top of a jump arc too.
- HUD controls and counters share one deliberate layout. If pause is fixed in the top-right, reserve its full width plus spacing in the stats row; never position a right-aligned counter underneath it.
- **Movement is camera-relative**: 'forward' must mean 'away from the camera', or the controls feel inverted on half the screen.
- Input: keyboard AND pointer/touch, both, always. No pointer lock.
- States: menu (tap = audio unlock) → play → gameover (score + best + instant retry, ~0.5s lockout).
- The reference game's theme, palette and props are DEFAULTS. Replacing them is expected — see RULES.md "Creative Latitude".

## Work Guidance
First moves: read `src/main.js`, then `RULES.md` and `ART.md`, then act. Heavy iteration on `src/main.js` alone is the normal shape of a game build. Don't narrate — act.

## Verification
`npm run codebase:check`, `npx tsc --noEmit` and `npm run build` must pass, and the game must complete a menu → play → game-over → retry cycle with zero console errors.
