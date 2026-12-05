# scaffold-game — DOX rail

This scaffold ships a DOX tree of AGENTS.md files. **Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.** They are binding local contracts — what is yours to build, what is guarded, and the exact conventions. They never lie; do not guess.

## Purpose
A **browser mini-game** on the vendored **KAPLAY** engine (`vendor/kaplay.js`, global `window.kaplay`). No bundler, no npm installs, no binary assets — graphics are procedural shapes, audio is WebAudio synth, previews are instant static serves. The scaffold boots a complete reference game (ORB RUNNER); most build requests are satisfied by rewriting its scenes.

## Ownership
- **Yours to build:** `src/game.js` (the game), `src/sfx.js` (add named sounds), `src/hiscore.js` (extend persisted stats), `index.html` (title/meta), `styles/game.css` (rarely needed), new helper modules under `src/`.
- **Guarded (do not edit):** `vendor/` (the engine — never replace with a CDN), `tsconfig.json`, `package.json`, everything under `.codebase/`. `RULES.md` is the invariant source of truth.

## Local Contracts (repo-wide)
- One engine init: `window.kaplay({ touchToMouse: true, ... })` exactly once, top of `src/game.js`. The engine owns the loop — never add raw `requestAnimationFrame`/`setInterval` loops.
- Zero binary assets: no image/audio files, no `loadSprite`/`loadSound` URLs, no remote fonts. Shapes + text + particles + synth SFX only.
- Scenes: `menu` (tap to start = audio unlock) → `game` → `gameover` (score + best + instant retry, ~0.5s input lockout).
- Input: pointer/touch AND keyboard, both, always.
- Object pointer handlers are `obj.onHover(...)`, `obj.onHoverEnd(...)`, and `obj.onClick(...)`. `onLeave`, `onUnhover`, and object-level `onMouseDown` do not exist in the vendored KAPLAY version.
- Tweens require an update callback: `k.tween(from, to, seconds, (value) => { obj.opacity = value; }, k.easings.easeOutQuad)`. The fourth argument is mandatory, not an options object. Use `k.wait(delay, () => k.tween(...))` for delayed motion.
- `k.rect()` and `k.text()` cannot be components of the same object because both define width/height. Build button backgrounds and labels as separate `k.add([...])` objects.
- Every object using `k.area()` also needs a shape component (`k.rect`, `k.circle`, `k.polygon`, `k.text`, or `k.sprite`). Position/color/outline do not create collision geometry.
- Juice checklist (DESIGN.md) is mandatory: SFX on every interaction, shake on damage, particles on rewards, feedback < 100ms.

## Work Guidance
First moves: read `src/game.js`, then `RULES.md` and the AGENTS.md of any folder you'll edit, then act. Heavy iteration on `src/game.js` alone is the normal shape of a game build.

## Verification
`npm run codebase:check` and `npx tsc --noEmit` must pass. The game must reach the menu with zero console errors and complete a menu → play → game-over → retry cycle.

## Child DOX Index
- `src/` — the build surface (game logic, SFX, persistence). See `src/AGENTS.md`.
- `vendor/` — the guarded engine. See `vendor/AGENTS.md`.
- `styles/`, `types/`, `assets/` — shell CSS, ambient engine types, favicon; rarely touched, no local DOX.
