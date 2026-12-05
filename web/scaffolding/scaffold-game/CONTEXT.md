# Project Context

> The agent reads this file on every build turn. Keep it tight — every
> sentence becomes context tokens.

## What we're building
A browser mini-game. The scaffold ships a working reference game (ORB
RUNNER in `src/game.js`) — replace it with the user's requested game,
keeping the same structure and polish bar.

## Tech decisions already made
- Engine: KAPLAY, vendored at `vendor/kaplay.js` (global `window.kaplay`;
  `window.kaboom` is the same factory)
- Structure: `k.scene('menu'|'game'|'gameover')` + `k.go()`
- Graphics: procedural only — shapes, text, particles. No image files.
- Audio: `src/sfx.js` WebAudio synth. No audio files.
- Input: pointer/touch (touchToMouse) + keyboard, both always
- Persistence: `src/hiscore.js` (localStorage, sandbox-safe)

## Decisions already locked
Load-bearing choices — do NOT re-litigate on later turns unless the user
explicitly asks.
- No build step, no npm deps, no CDN scripts. The vendored engine is the
  only library.
- The engine owns the render loop (`k.onUpdate`/`k.loop`); no raw rAF.
- Zero binary assets, ever — procedural graphics + synth audio.
- Game logic concentrates in `src/game.js`; split modules only when a
  system genuinely grows.
