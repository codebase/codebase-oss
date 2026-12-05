# Project Context

> The agent reads this file on every build turn. Keep it tight — every
> sentence becomes context tokens.

## What we're building
A browser 3D game. The scaffold ships a working reference game in `src/main.js`
(one of five presets — arena, runner, space, drive, first-person — named in its
header comment). Replace it with the user's requested game, keeping the same
structure and polish bar.

## Tech decisions already made
- Engine: Three.js, vendored at `vendor/three.module.js` (+ `three.core.js`),
  resolved via an import map in `index.html` (`import * as THREE from 'three'`).
- Boot: `src/engine.js` owns renderer/scene/lights/loop/shake; game code uses
  `engine.onFrame`, `engine.shake`, `engine.follow` / `engine.pointerToGround`
  where the genre wants them, and drives `engine.camera` itself.
- Structure: menu / play / gameover states with DOM-overlay screens.
- Graphics: procedural only — geometry, materials, lights, pooled particles.
- Audio: `src/sfx.js` WebAudio synth. No audio files.
- Input: keyboard axis + pointer/touch, both always (`src/input.js`).
- Persistence: `src/hiscore.js` (localStorage, sandbox-safe).

## Decisions already locked
Load-bearing choices — do NOT re-litigate on later turns unless the user
explicitly asks.
- No build step, no npm deps, no CDN scripts. The vendored engine is the only
  library; addons must be vendored + added to the import map.
- The engine owns the single render loop; delta time is clamped; all motion is
  `value * dt`.
- Zero binary assets, ever — procedural graphics + synth audio.
- POOL all spawners and recycle — never allocate in the loop.
- No physics engine and no pointer lock on this scaffold (kinematic movement,
  pointer/keyboard input). Rigid-body physics is the bundled tier's job.
- Game logic concentrates in `src/main.js`; split modules only when a system
  genuinely grows.
