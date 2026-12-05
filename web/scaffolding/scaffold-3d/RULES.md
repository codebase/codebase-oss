# Project Rules

<!-- Hard constraints the agent must follow on every build turn. -->
<!-- The agent reads this on every build alongside AGENTS.md / CONTEXT.md / DESIGN.md. -->
<!-- How to write the game (file map, standards, juice, verification) is .codebase/CONVENTIONS.md. -->

## Creative Latitude

The reference game in `src/main.js` shows working structure, not what to build. The
invariants below are sandbox and engine facts — `npm run codebase:check` verifies them;
break one and you get a black screen, a memory leak, or a rejected build. Everything
else about the reference game (theme, title, palette, enemy types, camera framing,
weapon behaviour, difficulty curve, HUD) is yours to replace: the user asked for
**their** game, and reproducing the reference look is a failure. Keep the render loop,
the pooling, the dual input scheme and the state machine. **Before deciding how the game
looks, read `ART.md`** — "zero binary assets" is a rule about files, not fidelity.

## Scaffold Invariants

This is a browser 3D GAME project: plain HTML/CSS/JS + a **vendored 3D engine**
(Three.js). No bundler. No build step. No npm installs. Every JS module is
TypeScript-checked through JSDoc + `tsconfig.json` (`checkJs`, `noEmit`).

- The engine is **Three.js**, vendored at `vendor/three.module.js` (which imports
  `vendor/three.core.js` — both are guarded and load together). It is resolved via
  an **import map** in `index.html` that maps the bare specifier `three` to the
  vendored file. Import it with `import * as THREE from 'three';`.
- `vendor/**` is **guarded — never edit, move, or replace it**, and NEVER load the
  engine (or any addon) from a CDN URL (CDN links break in the preview).
- `src/main.js` is the game entry (loaded as an ES module by `index.html`). It is one
  of five reference games — arena, runner, space, drive or first-person — and its
  header comment names which. `src/engine.js` is the shared boot kernel
  (renderer/scene/camera/loop) — treat it as stable infrastructure and edit it only
  for real engine changes.

## Game Invariants (strict)

- **ZERO binary assets.** You cannot create .png/.jpg/.glb/.mp3/.wav files and the
  preview cannot fetch them. Build everything procedurally:
  - graphics → Three.js geometry (`BoxGeometry`, `SphereGeometry`,
    `IcosahedronGeometry`, `CylinderGeometry`…), materials, lights, and pooled
    `THREE.Points` particles.
  - audio → `src/sfx.js` (WebAudio synth — add named sounds there).
  - Do NOT use `TextureLoader`/`GLTFLoader` with asset URLs.
- **One render loop.** `src/engine.js` owns `renderer.setAnimationLoop`. Register
  per-frame work with `engine.onFrame(dt => …)`. Never write your own
  `requestAnimationFrame`/`setInterval` game loop.
- **Delta time is clamped** to 50ms in the kernel — all motion must be `value * dt`
  so it is framerate-independent.
- **POOL everything that spawns.** Pre-allocate meshes and recycle them with a
  visible toggle (see the pool helper in `main.js`). Never create meshes or geometries
  inside the update loop — Three.js does NOT free GPU memory on `scene.remove`.
- **The game drives the camera.** The kernel is camera-agnostic: `engine.camera` is
  yours to position every frame (overhead follow, chase rig, first-person eye).
- **Both input schemes, always.** Pointer/touch AND keyboard. `src/input.js` gives a
  normalized keyboard axis (diagonals not faster) and the pointer position; each
  reference game shows one mapping (ground raycast, drag-to-steer, tap-a-third lane
  switch, drag-to-look). A game that needs a keyboard is broken on phones.
- **No pointer lock.** The preview iframe may deny it. Use the pointer/keyboard
  scheme this scaffold ships.
- **Fairness.** Hazards must be telegraphed and death must be legible; a spawner must
  never produce an unsurvivable state (e.g. a runner row with no open lane).
- **Scene/state structure.** Three states — menu, play, gameover — with DOM-overlay
  screens. The menu's "press / tap to start" is also the audio-unlock gesture;
  gameover has a ~0.5s input lockout before retry is armed.
- **Score persistence** goes through `src/hiscore.js` (safe localStorage).
- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.

## Framework Gotchas

Concrete anti-patterns — each is an incident class, not theory.

- **Do NOT load Three.js or any addon from a CDN.** The engine is vendored precisely
  because CDN URLs 404 in previews. `import ... from 'https://…'` is an instant black
  screen. To add an addon, vendor it under `vendor/addons/` and add an import-map entry.
- **Do NOT create or fetch image/model/audio files.** A `new TextureLoader().load('x.png')`
  is a guaranteed missing-asset failure. Geometry + materials + particles + synth only.
- **Do NOT write a second render loop.** Use `engine.onFrame`. A stray
  `requestAnimationFrame`/`setInterval` double-updates and stutters.
- **Do NOT forget `dt`.** Motion written as bare per-frame increments runs at different
  speeds on 60Hz vs 144Hz. Everything is `value * dt`.
- **Do NOT let objects leak.** Reuse meshes via the visible-toggle pool; Three.js does
  NOT free GPU memory on `scene.remove`.
- **Do NOT use pointer lock, `alert`/`prompt`/`confirm`, or remote fonts
  (`@font-face` URLs).** All are blocked or fragile in the sandbox.
- **Do NOT rename `index.html`, `src/main.js`, `src/engine.js`, or the `vendor/`
  directory.**
- No npm dependencies, no bundler, no `.ts`/`.tsx` source. No physics engine on this
  scaffold — movement is kinematic (position + `dt`); rigid-body physics belongs to
  the bundled `scaffold-3d-physics` tier.
