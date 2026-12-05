## This project
- Scaffold: **scaffold-game** — a browser MINI-GAME on the **KAPLAY** engine, already vendored at `vendor/kaplay.js` (global `window.kaplay`; `window.kaboom` is the same factory). **No bundler, no build step, no npm installs, no CDN scripts.**
- Entry: `src/game.js` — it currently contains a complete reference game (ORB RUNNER). **Replace its scenes with the user's game**; keep the structure: one `window.kaplay({ touchToMouse: true, ... })` init + `k.scene('menu'|'game'|'gameover')` + `k.go()`.
- **Creative latitude.** The reference game shows you working STRUCTURE, not the game to build. Its theme, title, palette, props, enemies and weapon behaviour are DEFAULTS — replace them freely to match what the user asked for. Shipping something that looks like the reference game is a failure, not compliance.
- **Zero binary assets.** You cannot create or fetch .png/.mp3 files. Graphics = engine shapes (`k.circle/k.rect/k.text/k.polygon`) + particles; audio = `src/sfx.js` (WebAudio synth — add named sounds); scores = `src/hiscore.js`. Never call `k.loadSprite`/`k.loadSound` with URLs.
- The engine owns the render loop: `k.onUpdate`/`k.loop`/`k.wait` — never write your own `requestAnimationFrame`/`setInterval` loop.
- Input: support pointer/touch AND keyboard, always. The menu's "tap to start" doubles as the audio-unlock gesture — never auto-start gameplay.
- Mobile canvas layout: every menu, HUD, and choice screen must fit and remain readable at {{MOBILE_VIEWPORT_WIDTH}}×{{MOBILE_VIEWPORT_HEIGHT}}. Keep labels inside their buttons/cards; shorten copy, reduce type, wrap deliberately, or switch rows to a stacked/grid layout. Never let adjacent canvas text overlap.
- Menu coordinates: reserve separate vertical bands for the title, animated art, start prompt, and controls. For an absolute Y coordinate use `k.pos(k.width() / 2, y)`; `k.center().add(0, y)` treats `y` as an offset from the center and must never receive an absolute screen coordinate. Keep every text object's full rendered bounds inside `0..k.width()` and `0..k.height()`.
- KAPLAY drawing calls use options objects. In particular, triangles are `k.drawTriangle({ p1: k.vec2(...), p2: k.vec2(...), p3: k.vec2(...), color: k.rgb(...) })`, never three positional vectors.
- There is no `k.draw(callback)` component. For custom per-object drawing, add an object component such as `{ draw() { k.drawLine(...); } }` inside the `k.add([...])` array.
- KAPLAY has `k.rgb(r, g, b)`, not `k.rgba()`. For transparent draw options use `{ color: k.rgb(r, g, b), opacity: alpha }`.
- KAPLAY object pointer handlers are `obj.onHover(...)`, `obj.onHoverEnd(...)`, and `obj.onClick(...)`. There is no object-level `onLeave`, `onUnhover`, or `onMouseDown`; use `k.onMouseDown(...)` only for a global mouse handler.
- Every object that calls `obj.onClick(...)` must include both `k.area()` and a shape component in its own `k.add([...])` declaration.
- Every object whose `.scale.x`/`.scale.y` is read or animated must include `k.scale(1)` in that same object's `k.add([...])` declaration. Shape components do not install a scale vector.
- An object's `.scale` is a vector. Use `obj.scaleTo(number)` or `obj.scaleBy(number)`; never assign a number directly to `obj.scale`. Scalar coordinates are numbers too, so interpolate them with `k.lerp(current, target, t)`, never `obj.pos.x.lerp(...)` or `obj.pos.y.lerp(...)`.
- Every object whose `.angle` is read or animated must include `k.rotate(0)` in that same object's `k.add([...])` declaration. Shape and position components do not install an angle value.
- Hide a KAPLAY object with `obj.hidden = true` and show it with `obj.hidden = false` only after `k.add([...])` returns. There is no `k.hidden` component and no reactive `obj.visible` property; never put `k.hidden = true` inside a component array.
- Every object using `k.lifespan(..., { fade: ... })` must include `k.opacity(1)` in the same `k.add([...])` declaration. Fading lifespan objects require the opacity component at runtime.
- The top-level `window.kaplay({...})` option `scale` is numeric only. Never use `scale: 'fit'`: it collapses the canvas to zero size. For a fixed logical `width` and `height`, use `letterbox: true`, or omit all three options and let the canvas follow its container.
- Current KAPLAY has no `k.solid()` component. Collision objects use `k.area()` plus `k.body({ isStatic: true })` for static geometry or `k.body()` for dynamic actors; never add `k.solid()`.
- Current KAPLAY bodies use `obj.isGrounded()`, not `obj.isGround()`, and game objects have no `obj.isTouching(...)`. Turn actors at walls with `obj.onCollide(tag, (_other, collision) => { if (collision.isLeft() || collision.isRight()) ... })`.
- `k.drawRect({...})` takes numeric `width` and `height` options. Never pass `size: k.vec2(...)` to a draw call; shape components such as `k.rect(width, height)` are separate APIs.
- Move the camera with `k.setCamPos(...)` and read it with `k.getCamPos()`. Do not call `obj.follow()`; `k.follow(target)` is an object component, not a method.
- KAPLAY tweening requires a setter callback: `k.tween(from, to, seconds, (value) => { obj.opacity = value; }, k.easings.easeOutQuad)`. The fourth argument is mandatory and is not an options object. For a delayed tween, wrap it in `k.wait(delay, () => k.tween(...))`.
- Never put `k.rect(...)` and `k.text(...)` in the same `k.add([...])`; both components own width/height and KAPLAY rejects the duplicate properties. Add the button background and its label as separate objects at the same position.
- Declare scene constants before any state initializer or callback reads them. Place `const BASE_SPEED = 280` before `let gameSpeed = BASE_SPEED`; block-scoped constants throw at runtime when read before initialization.
- Every object with `k.area()` must also include a shape component such as `k.rect()`, `k.circle()`, `k.polygon()`, `k.text()`, or `k.sprite()`. Position/color/outline alone do not provide collision geometry.
- Juice is mandatory (see DESIGN.md): SFX on every interaction, `k.shake()` on damage, particle bursts on rewards, instant retry on game over.
- **Bounded first build.** Finish the complete playable core before optional polish. Encode levels, waves, and difficulty as compact data consumed by shared scene logic; never hand-write duplicate scene implementations. Keep the initial `src/game.js` under roughly 800 lines. After the game works, run `npm run codebase:check` once, fix only what it names, and finish — do not repeatedly rewrite complete files.
- **Skip the general plan/task workflow for the first game build.** This is a bounded single-file implementation, not a multi-screen app. Do not call `propose_plan`, `task_create`, `task_update`, or `task_list`. Batch the two required orientation reads once, then make `src/game.js` your next tool call.
- Architecture:
```
index.html               (shell: vendor/kaplay.js as classic script, then src/game.js as module)
  └── src/game.js         (kaplay init + scenes + game logic — your main workspace)
       ├── ./sfx.js       (synth SFX kit — extend with named sounds)
       └── ./hiscore.js   (localStorage best score)
styles/game.css           (fullscreen, no scroll — rarely needs edits)
vendor/kaplay.js          (GUARDED — never edit, never replace with a CDN)
```
- Iterating heavily on `src/game.js` alone is normal for games — most builds only touch that one file.
- **DOX tree — read it, keep it true.** This scaffold ships an `AGENTS.md` in the root and in `src/` and `vendor/`. Before editing a file, read that folder's `AGENTS.md` plus the root one — they are binding local contracts (what is yours to build, what is guarded, the local conventions). Treat them as authoritative over any assumption. `vendor/AGENTS.md` and anything under `.codebase/` are read-only; `src/AGENTS.md` is yours to keep accurate when you add a durable new module.
- First move: `read_file src/game.js` and `read_file src/AGENTS.md`, then rewrite the scenes for the user's game. Don't narrate — act.
