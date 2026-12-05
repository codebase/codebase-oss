# scaffold-3d — DOX rail

This scaffold ships a DOX tree of AGENTS.md files. **Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.** They are binding local contracts — what is yours to build, what is guarded, and the exact conventions. They never lie; do not guess.

## Purpose
A **browser 3D game** on the vendored **Three.js** engine (`vendor/three.module.js`, resolved via an import map as `three`). No bundler, no npm installs, no binary assets — graphics are procedural geometry + pooled particles, audio is WebAudio synth, previews are instant static serves. One shared engine serves five presets — arena, endless runner, space flight, arcade driving, first-person — and this project was created from one of them: `src/main.js` is that preset's complete reference game (its header comment names it) and `index.html` is its shell. Most build requests are satisfied by rewriting `src/main.js`.

## Ownership
- **Yours to build:** `src/main.js` (the game), `src/sfx.js` (add named sounds), `src/hiscore.js` (extend persisted stats), `index.html` (title/meta only — keep the import map), `styles/game.css`, new helper modules under `src/`.
- **Stable infrastructure (edit only for real engine work):** `src/engine.js` (boot kernel), `src/input.js`.
- **Guarded (do not edit):** `vendor/` (the engine — never replace with a CDN), `tsconfig.json`, `package.json`, everything under `.codebase/`. `RULES.md` is the invariant source of truth.

## Local Contracts (repo-wide)
- Resolve the engine via the import map (`import * as THREE from 'three'`) — never a CDN. To add an addon, vendor it under `vendor/addons/` and add a `"three/addons/"` import-map entry first.
- `src/engine.js` owns the single render loop; register work with `engine.onFrame(dt => …)`. The kernel is camera-agnostic — the game positions `engine.camera` every frame (follow, chase or first-person). Never add raw `requestAnimationFrame`/`setInterval` loops. All motion is `value * dt`.
- Zero binary assets: no image/model/audio files, no `TextureLoader`/`GLTFLoader` URLs, no remote fonts. Geometry + materials + particles + synth SFX only.
- POOL everything that spawns and recycle it — never allocate meshes in the loop.
- States: menu (tap to start = audio unlock) → play → gameover (score + best + instant retry, ~0.5s input lockout).
- Input: pointer/touch AND keyboard, both, always. No pointer lock.
- Juice checklist (RULES.md) is mandatory: SFX on every interaction, camera shake on impact, particle burst on rewards, emissive flash, feedback < 100ms.

## Work Guidance
First moves: read `src/main.js`, then `RULES.md` and the AGENTS.md of any folder you'll edit, then act. Heavy iteration on `src/main.js` alone is the normal shape of a game build.

## Verification
`npm run codebase:check` and `npx tsc --noEmit` must pass. The game must reach the menu with zero console errors and complete a menu → play → game-over → retry cycle.

## Child DOX Index
- `src/` — the build surface (game logic, boot kernel, input, SFX, persistence). See `src/AGENTS.md`.
- `vendor/` — the guarded engine. See `vendor/AGENTS.md`.
- `styles/`, `types/` — shell CSS + ambient engine types; rarely touched, no local DOX.
