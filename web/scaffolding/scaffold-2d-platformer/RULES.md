# Project Rules

<!-- Hard constraints the agent must follow on every build turn. -->
<!-- The agent reads this on every build alongside AGENTS.md / CONTEXT.md / DESIGN.md. -->
<!-- How to write the game (why Vite, standards, verification) is .codebase/CONVENTIONS.md. -->

## Creative Latitude

The reference game in this scaffold shows working structure, not what to build. The
invariants below are sandbox and engine facts — `npm run codebase:check` verifies them;
break one and you get a blank canvas or a rejected build. Everything else about the
reference game (theme, title, palette, props, enemies, difficulty curve) is yours to
replace: the user asked for **their** game, and reproducing the reference look is a
failure. Phaser's `Graphics.generateTexture()` (see `src/textures.js`) is the whole art
pipeline — flat coloured rectangles are a choice, not a constraint.

## Scaffold Invariants

This is a browser **2D side-scrolling platformer** on **Phaser 3** with arcade physics and procedurally generated levels. Engine: **Phaser 3**, installed from npm and bundled by Vite.

- Entry: `src/main.js` (scenes) and `src/textures.js` (procedural sprite sheet).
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
- **Phaser owns the loop.** Per-frame work goes in a scene's `update(time, delta)`. Never add `requestAnimationFrame`/`setInterval`.
- **Scale motion by `delta`,** not by frame count, or the game runs at a different speed on a 144Hz display.
- **No `this.load.image()` / `this.load.audio()`** — there are no asset files. Generate textures in the boot scene (`src/textures.js`) and audio in `src/sfx.js`. `codebase:check` fails the build on this.
- **`Phaser.Scale.FIT` + `CENTER_BOTH`** so the game fills phones and the preview iframe.
- **Phaser 3, not Phaser 4.** Phaser 3 has vastly more documentation and example code in circulation, which materially raises the odds of a correct build. Do not upgrade the major version.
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
