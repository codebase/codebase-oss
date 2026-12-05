# Codebase 2D Shooter Scaffold

Browser 2D arcade-shooter template: **hand-rolled Canvas 2D** (no engine library,
no bundler), zero build step, zero binary assets (canvas shapes + WebAudio synth
SFX), keyboard + touch input, instant static preview. Distilled from the Codebase
Arcade "Debug Protocol" shooter — with object pooling added.

Open `index.html` on any static server. Game code lives in `src/main.js`; the
canvas/loop/input kernel lives in `src/engine.js`, the object pool in `src/pool.js`.

See `RULES.md` (invariants), `DESIGN.md` (game feel), `CONTEXT.md` (locked decisions).
