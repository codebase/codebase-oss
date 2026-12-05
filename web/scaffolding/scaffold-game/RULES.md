# Project Rules

<!-- Hard constraints the agent must follow on every build turn. -->
<!-- The agent reads this on every build alongside AGENTS.md / CONTEXT.md / DESIGN.md. -->
<!-- How to write the game (file map, standards, juice, verification) is .codebase/CONVENTIONS.md. -->

## Creative Latitude

The reference game in this scaffold shows working structure, not what to build. The
invariants below are sandbox and engine facts — `npm run codebase:check` verifies them;
break one and you get a blank canvas, a memory leak, or a rejected build. Everything
else about the reference game (theme, title, palette, enemy types, weapon behaviour,
difficulty curve, HUD) is yours to replace: the user asked for **their** game, and
reproducing the reference look is a failure. Keep the loop, the pooling, the dual input
scheme and the state machine.

## Scaffold Invariants

This is a browser GAME project: plain HTML/CSS/JS + a **vendored game
engine**. No bundler. No emit step. Every JS module is TypeScript-checked
through JSDoc annotations + `tsconfig.json` (`checkJs: true`, `noEmit: true`).

- The engine is **KAPLAY**, already on disk at `vendor/kaplay.js`, loaded as a
  classic script in `index.html`. It exposes `window.kaplay` (and the alias
  `window.kaboom` — same API family). Initialize once:
  `const k = window.kaplay({ background: [15, 15, 26], touchToMouse: true });`
- `vendor/kaplay.js` is **guarded — never edit, move, or replace it**, and
  NEVER load an engine from a CDN URL instead (CDN links break in the preview).
- `src/game.js` is the game entry. Keeping most game logic in this one file is
  FINE and normal for games — iterate on it freely.

## Game Invariants (strict)

- **ZERO binary assets.** You cannot create .png/.jpg/.mp3/.wav files and the
  preview cannot fetch them. Build everything procedurally:
  - graphics → engine shapes (`k.circle`, `k.rect`, `k.text`, `k.polygon`),
    colors, opacity, rotation, particles
  - audio → `src/sfx.js` (WebAudio synth — add named sounds there)
  - Do NOT call `k.loadSprite` / `k.loadSound` with external URLs.
- **One game loop.** The engine owns requestAnimationFrame. Use `k.onUpdate`,
  `k.loop`, `k.wait` — never write your own `requestAnimationFrame` or
  `setInterval` game loop next to it.
- **Both input schemes, always.** Touch/pointer AND keyboard. `touchToMouse:
  true` makes touch behave as mouse; support arrows/WASD too. A game that
  needs a keyboard is broken on phones; a game that needs hover is broken
  everywhere.
- **Fit the 375×844 mobile canvas.** Every menu, HUD, and choice screen must
  remain readable at that size. Keep labels inside their buttons/cards;
  shorten copy, reduce type, wrap deliberately, or switch rows to a stacked
  or grid layout. Adjacent canvas text must never overlap.
- **Use the vendored pointer event names.** Interactive game objects expose
  `onHover`, `onHoverEnd`, and `onClick`. They do not expose `onLeave`,
  `onUnhover`, or object-level `onMouseDown`; use `k.onMouseDown` only for a
  global mouse handler.
- **Use current collision/body methods.** Dynamic bodies expose
  `isGrounded()`, not `isGround()`, and game objects do not expose
  `isTouching(side)`. Turn at walls from an `onCollide` callback using the
  collision's `isLeft()` / `isRight()` methods.
- **Use current drawing and camera options.** `k.drawRect({...})` requires
  numeric `width` and `height`; it does not accept `size: k.vec2(...)`. Move
  the camera with `k.setCamPos(...)` / `k.getCamPos()`, never `obj.follow()`.
  `k.follow(target)` is an object component, not a method.
- **KAPLAY tweens require an update callback.** The signature is
  `k.tween(from, to, seconds, (value) => { obj.opacity = value; }, easing?)`.
  The fourth argument is mandatory and is not an options object. To delay a
  tween, call it from `k.wait(delay, () => k.tween(...))`.
- **Shape and text are separate objects.** Never put `k.rect()` and `k.text()`
  in the same `k.add([...])`; both components define width/height and KAPLAY
  rejects the duplicate properties. Position a background object and a label
  object together instead.
- **Every collision area needs geometry.** An object using `k.area()` must also
  include `k.rect()`, `k.circle()`, `k.polygon()`, `k.text()`, or `k.sprite()`.
  Position, color, rotation, and outline components do not provide a
  `renderArea`, so an area-only object crashes collision processing.
- **Scene structure.** Use `k.scene('menu'|'game'|'gameover')` + `k.go(...)`.
  Every game has at minimum: a start screen (tap/press to begin — this first
  gesture is also what unlocks audio), the game, and a game-over/retry screen.
- **Score persistence** goes through `src/hiscore.js` (safe localStorage).
- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.

## Framework Gotchas

Concrete anti-patterns — each one is an incident class, not theory.

- **Do NOT load ANY library from a CDN.** The engine is vendored precisely
  because CDN URLs 404 in previews. If you think you need another library,
  you almost certainly don't — the engine covers physics, collisions,
  tweens, text, and input.
- **Do NOT create image or audio files, or reference ones that don't exist.**
  A `loadSprite('hero', 'sprites/hero.png')` call is an instant black screen.
- **Do NOT pass `shape: new k.Circle(...)` to `k.area()`.** The collision
  engine supports only rect/polygon areas and crashes the whole game with
  "Only support polygon and rect shapes" the moment two areas touch. Plain
  `k.area()` (no arguments) derives the collision box from the object's
  shape — circles included — and is always correct.
- **`k.drawTriangle()` takes one options object, never positional points.**
  Use `k.drawTriangle({ p1: k.vec2(...), p2: k.vec2(...), p3: k.vec2(...),
  color: k.rgb(...) })`. Passing three vectors directly crashes every frame
  with `drawTriangle() requires properties "p1", "p2" and "p3"`.
- **There is no `k.draw(callback)` component.** Add a custom component object
  such as `{ draw() { k.drawLine(...); } }` to the `k.add([...])` array.
- **Clickable objects need collision geometry.** Every object that calls
  `obj.onClick(...)` must include `k.area()` and a shape component in its own
  `k.add([...])` declaration.
- **KAPLAY anchors are not CSS alignment values.** Use `left` / `right`, never
  `start` / `end`. Valid string anchors are `topleft`, `top`, `topright`,
  `left`, `center`, `right`, `botleft`, `bot`, and `botright`. An unknown
  string reaches collision math and crashes with an unhelpful `.add is not a
  function` error.
- **KAPLAY `Vec2` values do not have `.rotate()`.** For a direction from an
  angle, use `k.Vec2.fromAngle(degrees)`. To rotate an existing vector, apply
  `Math.cos` / `Math.sin` yourself. `k.rotate(angle)` is an object component,
  not a method on a point or vector.
- **KAPLAY drawing transforms are explicit.** Use `k.pushTransform()`, then
  `k.pushTranslate(...)` / `k.pushScale(...)` / `k.pushRotate(...)`, and close
  with `k.popTransform()`. There is no canvas-style `k.push()` / `k.pop()`.
- **Do NOT write a second render loop.** Mixing raw rAF/`setInterval`
  movement with engine objects causes stutter and double-updates.
- **Do NOT block on fonts.** Use the engine's default font — never add
  `@font-face` with remote URLs (the preview has no font network).
- **Do NOT use `alert()`/`prompt()`/`confirm()`** — they freeze the loop and
  are blocked in sandboxed iframes. In-game UI only.
- **Do NOT forget destroy/offscreen cleanup.** Spawned objects that fly
  off-screen must use `k.offscreen({ destroy: true })` or lifespans, or the
  game leaks nodes and slows to a crawl.
- **Do NOT gate audio on load.** Browsers block audio before the first user
  gesture — that's why the menu's "tap to start" exists. `sfx.js` handles
  unlock; just call its methods.
- **Do NOT rename `index.html`, `src/game.js`, or the `vendor/` directory.**
- **No pointer-lock or gamepad-only controls** — previews may not grant those
  permissions; pointer + keyboard are the guaranteed inputs.
- No npm dependencies, no bundler, no `.ts`/`.tsx` source, no JSX.
