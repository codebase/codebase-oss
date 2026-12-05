# Project Rules

<!-- Hard constraints the agent must follow on every build turn. -->
<!-- The agent reads this on every build alongside AGENTS.md / CONTEXT.md / DESIGN.md. -->
<!-- How to write the game (why Vite, collider patterns, standards) is .codebase/CONVENTIONS.md. -->

## Creative Latitude

The reference game in this scaffold shows working structure, not what to build. The
invariants below are sandbox and engine facts — `npm run codebase:check` verifies them;
break one and you get a black screen, a memory leak, or a rejected build. Everything
else about the reference game (theme, title, palette, props, enemies, camera framing,
difficulty curve) is yours to replace: the user asked for **their** game, and
reproducing the reference look is a failure. **Before deciding how the game looks, read
`ART.md`** — "zero binary assets" is a rule about files, not fidelity.

## Scaffold Invariants

This is a browser 3D **third-person action** game — a character controller, a chase camera, and physics platforms. Engine: **Three.js** + **cannon-es**, installed from npm and bundled by Vite.

- Entry: `src/main.js`.
- `vite.config.js`, `tsconfig.json` and `package.json` are **guarded** — edit them only
  for a genuine dependency or build change, never for gameplay.
- `vite.config.js` must keep `base: './'`. The preview serves `dist/` from a nested
  path, and absolute `/assets/...` URLs 404 there.
- Every JS module is TypeScript-checked through JSDoc + `tsconfig.json`
  (`checkJs`, `noEmit`). Every module starts with `// @ts-check`.
- Do not try to "simplify" this scaffold back to an import map — the manifest, the
  preview mode and the validator all assume `dist/`. No bundler swap.

## Game Invariants (strict)

- **ZERO binary assets.** No .png/.jpg/.glb/.mp3/.wav — none ship and none can be
  created. Visuals are generated in code; audio is the WebAudio synth in `src/sfx.js`.
- **No CDN.** No remote `<script>`, no `import` from a URL. Anything you need goes in
  `package.json` and gets bundled.
- **Fixed timestep is non-negotiable.** Call `physics.step(dt)` exactly once per frame; never `world.step(dt)`. `codebase:check` fails the build on this.
- **The character body sets `fixedRotation = true`** and calls `updateMassProperties()`. Without it the capsule topples and the camera rolls with it.
- **Ground detection is a raycast**, not `velocity.y === 0` — the latter is true at the top of a jump arc too.
- **HUD regions do not collide.** Put counters and controls in one layout row, or
  reserve the pause button's full width plus spacing in any top-right stats region.
  A right-aligned counter underneath an absolutely positioned pause button is broken.
- **Movement is camera-relative**: 'forward' must mean 'away from the camera', or the controls feel inverted on half the screen.
- **Both input schemes, always.** Keyboard AND pointer/touch. No pointer lock — the
  preview iframe may deny it. A game that needs a keyboard is broken on phones.
- **State structure.** menu → play → gameover. The menu's "press / tap to start" is also
  the audio-unlock gesture; gameover has a ~0.5s input lockout before retry is armed.
- **Score persistence** via `src/hiscore.js` (localStorage, guarded by try/catch).
- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.
- No `.ts`/`.tsx` source. No second render loop, ever.

## Colliders — the bug class these games actually ship with

What you SEE (three.js meshes) and what you COLLIDE with (cannon bodies) are two worlds
nothing keeps in sync; a player who walks through a wall or falls out of the world is
the visible result. `.codebase/CONVENTIONS.md` shows the right and wrong declarations.

- **Everything the player can stand on, hit, or be blocked by needs a collider.**
  If it is visible and solid, it is `spawnBox`/`spawnSphere`/`attachBoxCollider`.
- **Anything intentionally non-solid must be `physics.decorate(mesh)`.** That is
  not decoration — it is what keeps `auditUnlinked()` meaningful, so real bugs
  are not buried under false reports.
- **`physics.auditUnlinked()` after building the level.** It lists meshes with no
  collider that were not marked decorative. The reference game logs them; keep
  that call.
- **Always add a `groundBody()` safety net well below the play area.** Anything
  that slips past a collider otherwise falls forever, which reads as a crash.
- **Falling out of the world should cost a life, not end the run.** It is far
  more often a level bug than a player mistake, and an unrecoverable death from
  a collider gap makes the whole game feel broken.
