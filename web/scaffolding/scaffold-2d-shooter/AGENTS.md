# scaffold-2d-shooter — DOX rail

This scaffold ships a DOX tree of AGENTS.md files. **Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.** They are binding local contracts — what is yours to build, what is guarded, and the exact conventions. They never lie; do not guess.

## Purpose
A **browser 2D arcade shooter** on a **hand-rolled Canvas 2D** engine — no library, no bundler, no build step, no binary assets. Distilled from the Codebase Arcade "Debug Protocol" shooter. The scaffold boots a complete reference game (NULL SECTOR); most build requests are satisfied by rewriting `src/main.js`.

## Ownership
- **Yours to build:** `src/main.js` (the game), `src/sfx.js` (add named sounds), `src/hiscore.js`, `index.html` (title/meta only), `styles/game.css`, new helper modules under `src/`.
- **Stable infrastructure (edit only for real engine work):** `src/engine.js` (boot kernel), `src/pool.js` (object pool).
- **Guarded (do not edit):** `tsconfig.json`, `package.json`, everything under `.codebase/`. `RULES.md` is the invariant source of truth. (There is no `vendor/` — the engine is hand-rolled.)

## Local Contracts (repo-wide)
- Hand-rolled Canvas 2D — no library, no CDN, no import map. All imports are relative (`./engine.js`).
- `src/engine.js` owns the single render loop; call `engine.run(update, render)` once. Draw in logical units (`engine.W × engine.H`). All motion is `value * dt` (delta clamped in the kernel).
- **POOL all spawners** (bullets/enemies/particles) via `src/pool.js` — never `new` entities in the update loop.
- Zero binary assets: Canvas 2D shapes/text + synth SFX only.
- Enemies are data-driven (`ENEMY_DEFS` + behavior dispatch); waves are the `WAVES` table + a boss every 4th wave (entry + HP→phase ladder).
- States: menu (tap = audio unlock) → playing → gameover (score + best + instant retry, ~0.6s lockout).
- Input: keyboard (move) AND touch (drag), both, always. No pointer lock. Reference game auto-fires.
- Juice checklist (DESIGN.md) is mandatory: SFX, screenshake, particle burst, hit-flash + i-frames, feedback < 100ms.

## Work Guidance
First moves: read `src/main.js`, then `RULES.md` and the AGENTS.md of any folder you'll edit, then act. Heavy iteration on `src/main.js` alone is the normal shape of a game build.

## Verification
`npm run codebase:check` and `npx tsc --noEmit` must pass. The game reaches the menu with zero console errors and completes a menu → play → game-over → retry cycle.

## Child DOX Index
- `src/` — the build surface. See `src/AGENTS.md`.
- `styles/` — shell CSS; rarely touched, no local DOX.
