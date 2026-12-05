# src/ — the build surface

## Purpose
All game code. `game.js` is where nearly every build request is satisfied — it currently holds the reference game (ORB RUNNER): one `window.kaplay()` init, a small palette, a particle helper, and three scenes. Replace the scenes with the user's game; keep the structure and the polish bar.

## Ownership
- `game.js` — **yours to build.** Read it first; rewrite its scenes for the request. Keeping most logic in this one file is normal — split out a module (`waves.js`, `levels.js`) only when a system genuinely grows.
- `sfx.js` — **yours to extend.** Add named sounds as methods on the `sfx` kit (short synth tones/noise, < 300ms). Never load audio files.
- `hiscore.js` — **yours to extend.** Add persisted stats here; every localStorage access stays inside try/catch.

## Local Contracts
- Every module starts `// @ts-check` with JSDoc types; `npx tsc --noEmit` must stay clean. Engine calls pass through the `any`-typed `window.kaplay` boundary (see `types/kaplay-global.d.ts`).
- The engine owns time: `k.onUpdate` (per-frame, `k.dt()`), `k.loop` (intervals), `k.wait` (delays). No raw rAF/`setInterval`.
- Collision areas are always plain `k.area()` — never `k.area({ shape: new k.Circle(...) })`, which crashes the engine on first contact ("Only support polygon and rect shapes"). The rect approximation is correct for balls and orbs.
- KAPLAY anchors use `left` / `right`, not CSS-style `start` / `end`. Unknown anchor strings crash collision transforms at runtime.
- KAPLAY `Vec2` values do not have `.rotate()`. Use `k.Vec2.fromAngle(degrees)` for a direction, or rotate an existing vector with `Math.cos` / `Math.sin`. `k.rotate(angle)` is only an object component.
- KAPLAY object pointer handlers are `.onHover(...)`, `.onHoverEnd(...)`, and `.onClick(...)`. There is no `.onLeave(...)`, `.onUnhover(...)`, or object-level `.onMouseDown(...)`; use `k.onMouseDown(...)` only for global input.
- Dynamic KAPLAY bodies expose `.isGrounded()`, not `.isGround()`. Objects do not expose `.isTouching(side)`; use `onCollide` and collision `isLeft()` / `isRight()` methods for wall contacts.
- `k.drawRect({...})` uses numeric `width` and `height`, never `size: k.vec2(...)`. Cameras use `k.setCamPos(...)` / `k.getCamPos()`; `k.follow(target)` is a component and there is no `obj.follow()` method.
- `k.tween(from, to, seconds, update, easing?)` requires a fourth-argument setter callback, for example `(value) => { obj.opacity = value; }`. It does not accept `{ delay }` or other options there; delay with `k.wait(...)`.
- Do not combine `k.rect()` and `k.text()` in one component array; both own width/height. Add the background and label as separate objects.
- An object with `k.area()` must also have `k.rect()`, `k.circle()`, `k.polygon()`, `k.text()`, or `k.sprite()` in its component array so KAPLAY can derive collision geometry.
- Spawned objects must die: `k.offscreen({ destroy: true })` or `k.lifespan(...)` on everything transient — leaked entities are the #1 minigame slowdown.
- Role-locked colors: reward = warm (gold), hazard = red, player = cool. Distinct silhouettes for player vs hazards.
- Difficulty ramps with elapsed time (spawn intervals shrink, speeds grow — capped so late game stays playable).
- Score changes are visible events: update the HUD label and give feedback (blip + burst) the same frame.
