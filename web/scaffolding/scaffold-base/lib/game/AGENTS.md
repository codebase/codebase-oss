# lib/game/ — the canvas game runtime (GUARDED)

## Purpose
The Game recipe's engine: a Canvas 2D kernel, input and synth SFX, ported from the Codebase game kit. Build the game on top of it through `components/game/GameCanvas.tsx`; never start a second loop.

## Ownership
GUARDED — do not edit, rewrite or replace `engine.ts`, `input.ts`, `sfx.ts` or `components/game/GameCanvas.tsx`. Game logic lives in `app/game/` (see `app/game/AGENTS.md`).

## Local Contracts (what you consume)
- `createEngine(mount, W, H)` — one `requestAnimationFrame` loop, delta clamped to `MAX_DT` (50 ms), DPR capped at 2, canvas letterboxed into its mount, pauses while the tab is hidden. `engine.run(update, render)`, `engine.stop()/resume()`, `engine.shake(px)`, `engine.pointer` (logical coords), `engine.keys` (by `KeyboardEvent.code`). Draw in LOGICAL units; never read `canvas.width`.
- `createInput(target, { splitTouch, actionKeys })` — `jumpPressed()` is edge-detected and consumed on read (use it for every one-shot action), `axis()` for movement, `pointerDown()`, `pointer()`, `onPress(cb)` for menus and audio unlock. Pass `splitTouch: false` for one-button games so any tap acts.
- `sfx.start/pickup/hit/blip/jump/win()` plus `tone()` and `noise()` for custom sounds. No audio files, ever.
- `GameCanvas` takes a `GameDefinition` (`{ W, H, create(engine, input) → { update, render, dispose? } }`) defined at module level, and a `paused` prop. Game state lives inside `create`; hand the UI what it needs through callbacks the definition closes over (score, game over), updated only when the value changes.
- A loop that derives its own frame delta without clamping is a `codebase:check` error (`game-loop-unclamped-delta`). Use the engine's `dt`.
