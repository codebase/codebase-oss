# scaffold-2d-platformer — DOX rail

This scaffold ships a DOX tree of AGENTS.md files. **Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.** They are binding local contracts — what is yours to build, what is guarded, and the exact conventions. They never lie; do not guess.

## Purpose
2D Platformer / Side-Scroller: a browser **2D side-scrolling platformer** on **Phaser 3** with arcade physics and procedurally generated levels. Installed from npm, bundled by Vite (`npm install` then `npm run build` → `dist/`). No binary assets — visuals are generated in code, audio is WebAudio synth. The scaffold boots a complete reference game (CANOPY DASH); most build requests are satisfied by rewriting `src/main.js` (scenes) and `src/textures.js` (procedural sprite sheet).

## Ownership
- **Yours to build:** `src/main.js` (the game), `src/sfx.js`, `src/hiscore.js`, `styles/game.css`, new helper modules under `src/`, and `index.html`'s title/meta.
- **Stable infrastructure (edit only for real engine work):** `src/textures.js` (procedural sprite sheet — extend it, don't bypass it).
- **Guarded (do not edit):** `vite.config.js`, `tsconfig.json`, `package.json`, everything under `.codebase/`, `dist/`. `RULES.md` is the invariant source of truth; `ART.md` is the art cookbook.

## Local Contracts (repo-wide)
- Dependencies come from `package.json` and are bundled — never a CDN, never an import map.
- Zero binary assets: generate textures and geometry in code; synthesize audio in `src/sfx.js`.
- **Phaser owns the loop.** Per-frame work goes in a scene's `update(time, delta)`. Never add `requestAnimationFrame`/`setInterval`.
- **Scale motion by `delta`,** not by frame count, or the game runs at a different speed on a 144Hz display.
- **No `this.load.image()` / `this.load.audio()`** — there are no asset files. Generate textures in the boot scene (`src/textures.js`) and audio in `src/sfx.js`. `codebase:check` fails the build on this.
- **`Phaser.Scale.FIT` + `CENTER_BOTH`** so the game fills phones and the preview iframe.
- **Phaser 3, not Phaser 4.** Phaser 3 has vastly more documentation and example code in circulation, which materially raises the odds of a correct build. Do not upgrade the major version.
- Input: keyboard AND pointer/touch, both, always. No pointer lock.
- States: menu (tap = audio unlock) → play → gameover (score + best + instant retry, ~0.5s lockout).
- The reference game's theme, palette and props are DEFAULTS. Replacing them is expected — see RULES.md "Creative Latitude".

## Work Guidance
First moves: read `src/main.js` (scenes) and `src/textures.js` (procedural sprite sheet), then `RULES.md` and `ART.md`, then act. Heavy iteration on `src/main.js` alone is the normal shape of a game build. Don't narrate — act.

## Verification
`npm run codebase:check`, `npx tsc --noEmit` and `npm run build` must pass, and the game must complete a menu → play → game-over → retry cycle with zero console errors.
