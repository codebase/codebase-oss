# src/ — the build surface

## Purpose
Game logic and its supporting modules. This is where nearly every build request is
satisfied — usually by rewriting `main.js`.

## Ownership
- **main.js** — the game: state machine (menu/play/gameover), scene content, spawns,
  collisions, juice. It is the reference game of the preset this project was created
  from (arena, runner, space, drive or first-person — see its header comment). Your
  primary workspace; rewrite it for the user's game.
- **sfx.js** — WebAudio synth kit. Add named sounds; never load audio files.
- **hiscore.js** — localStorage persistence. Extend with more keys if the game tracks
  more stats; keep every access in try/catch.
- **engine.js** — the shared boot kernel (renderer/scene/lights/loop/shake/teardown).
  Camera-agnostic: the game positions `engine.camera` each frame. Stable
  infrastructure — edit only for genuine engine changes (e.g. a new light rig), not
  for gameplay.
- **input.js** — keyboard axis + pointer/touch. Stable; extend only if you need a new
  input (e.g. a second action button). Discrete actions (lane switch, jump, tap-fire)
  are edge-detected in `main.js`.

## Local Contracts
- Every module starts with `// @ts-check` and uses JSDoc types. `npx tsc --noEmit` must pass.
- Import the engine as `import * as THREE from 'three'` (resolved by the import map).
  Import sibling modules with relative paths (`./engine.js`).
- The engine owns the loop: register per-frame work with `engine.onFrame(dt => …)`; all
  motion is `value * dt`. Never add a second loop.
- Reuse meshes via a visible-toggle pool (see the pool helper in `main.js`) and the
  pooled `burst()` particles — never allocate meshes/geometries inside the update callback.
- Zero binary assets: procedural geometry + synth SFX only.

## Work Guidance
Read `main.js` first — it is the few-shot example of the whole pattern: states, dual
input, a camera rig, pooled particles, pooled spawns, difficulty ramp, and juice.
Rewrite its content for the user's game; keep the structure.
