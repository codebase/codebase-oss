# src/ — the build surface

## Purpose
Game logic and its supporting modules. Nearly every build request is satisfied by
rewriting `main.js`.

## Ownership
- **main.js** — the game: player, enemy table + behaviors, wave spawner, boss, collisions,
  HUD, juice. Your primary workspace; rewrite it for the user's game.
- **sfx.js** — WebAudio synth kit. Add named sounds; never load audio files.
- **hiscore.js** — localStorage persistence; keep every access in try/catch.
- **engine.js** — the boot kernel (canvas + letterbox + single loop + input + shake + math).
  Stable infrastructure — edit only for genuine engine changes.
- **pool.js** — the object pool. Use `new Pool(factory)` + `spawn(init)` + `alive()` for every
  bullet/enemy/particle. Stable infrastructure.

## Local Contracts
- Every module starts with `// @ts-check` and uses JSDoc types. `npx tsc --noEmit` must pass.
- Import siblings with relative paths (`./engine.js`); there are no libraries or bare imports.
- The engine owns the loop: call `engine.run(update, render)` once; all motion is `* dt`.
- Reuse objects via `src/pool.js` — never `new` bullets/enemies/particles in the update loop.
- Draw in logical units (`engine.W × engine.H`). Zero binary assets: canvas shapes + synth SFX.

## Work Guidance
Read `main.js` first — it is the few-shot example of the whole pattern: states, dual input,
pooled bullets/enemies/particles, data-driven enemy table + behavior dispatch, wave spawner,
a boss with entry + HP→phase attacks, circle collisions, and juice. Rewrite its content for
the user's game; keep the structure.
