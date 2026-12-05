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

This is a browser 2D SHOOTER: plain HTML/CSS/JS + a **hand-rolled Canvas 2D
engine** (no library, no bundler, no build step). Every JS module is
TypeScript-checked through JSDoc + `tsconfig.json` (`checkJs`, `noEmit`). The
Canvas 2D + DOM APIs are typed by the DOM lib — there is nothing to vendor.

- `src/main.js` is the game entry (loaded as an ES module). `src/engine.js` is the
  boot kernel (canvas + letterbox resize + the single render loop + input + shake) —
  stable infrastructure, edit only for real engine changes.
- `src/pool.js` is the object pool. **Use it for all bullets/enemies/particles** — the
  game this scaffold was distilled from leaked GC by `new`-ing every bullet; the pool
  is the fix. Never `new` entities in the update loop.

## Game Invariants (strict)

- **ZERO binary assets.** No .png/.mp3/.wav; the preview cannot fetch them. Graphics →
  the Canvas 2D API (shapes, text, `fillRect`, `arc`); audio → `src/sfx.js` (WebAudio synth).
- **One render loop** — `src/engine.js` owns `requestAnimationFrame`. Call
  `engine.run(update, render)` once. Never add your own `requestAnimationFrame`/`setInterval`.
- **Delta clamped** in the kernel (`Math.min(dt, 0.05)`) — all motion is `value * dt`.
- **POOL everything that spawns** — `pBul`, `eBul`, `parts`, `foes` are `Pool`s; recycle
  by setting `.dead = true`. Keep the hard caps as a backstop.
- **Both input schemes, always.** Keyboard (arrows/WASD move) AND pointer/touch (drag to
  move the ship). The reference game **auto-fires**, so no fire input is needed. No pointer lock.
- **Draw in LOGICAL units** (`engine.W × engine.H`, default 800×600). The kernel handles the
  device-pixel-ratio backing store and CSS letterbox — never read real pixel sizes.
- **State structure.** menu → playing → gameover. Menu "press/tap to start" is the
  audio-unlock gesture; gameover has a ~0.6s input lockout before retry.
- **Score persistence** via `src/hiscore.js`.
- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.

## Framework Gotchas

- **No libraries, no CDN, no import map** — this scaffold is dependency-free canvas.
  All imports are relative (`./engine.js`). **No binary assets.**
- **No second render loop** — use `engine.run`. **All motion `* dt`.**
- **Pool, don't allocate** in the loop (`new` per bullet is the classic canvas GC leak).
- **No pointer lock**, `alert/prompt/confirm`, or remote fonts (blocked/fragile in the sandbox).
- **Do NOT rename** `index.html`, `src/main.js`, `src/engine.js`, or `src/pool.js`.
- No npm deps, no bundler, no `.ts`/`.tsx` source.
