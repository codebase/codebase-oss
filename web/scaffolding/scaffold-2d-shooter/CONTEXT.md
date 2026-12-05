# Project Context

> The agent reads this file on every build turn. Keep it tight — every
> sentence becomes context tokens.

## What we're building
A browser 2D arcade shooter. The scaffold ships a working reference game
(NULL SECTOR in `src/main.js`) — replace it with the user's requested game,
keeping the same structure and polish bar.

## Tech decisions already made
- Engine: **hand-rolled Canvas 2D** — no library, no bundler, no build step.
  Distilled from the Codebase Arcade "Debug Protocol" shooter.
- Boot: `src/engine.js` owns the canvas, letterbox resize, the single
  `requestAnimationFrame` loop (delta clamped), input, and screenshake.
- Pooling: `src/pool.js` — all bullets/enemies/particles are pooled (the source
  game's biggest gap was `new`-per-shot + `splice`).
- Structure: menu / playing / gameover states; enemies are a data table
  (`ENEMY_DEFS`) with behavior-string dispatch; waves are a `WAVES` table + a
  boss every 4th wave (entry animation + HP→phase attack ladder).
- Graphics: Canvas 2D shapes/text only. Audio: `src/sfx.js` WebAudio synth.
- Input: keyboard + pointer/touch (drag). Reference game auto-fires.
- Persistence: `src/hiscore.js`.

## Decisions already locked
Load-bearing choices — do NOT re-litigate unless the user explicitly asks.
- No build step, no npm deps, no libraries, no CDN. Pure relative-module canvas.
- The engine owns the single render loop; delta clamped; all motion is `value * dt`.
- Zero binary assets, ever — canvas shapes + synth audio.
- POOL all spawners (bullets/enemies/particles) via `src/pool.js` — never allocate in the loop.
- Draw in logical units; the kernel handles DPR + letterbox.
- Game logic concentrates in `src/main.js`.
