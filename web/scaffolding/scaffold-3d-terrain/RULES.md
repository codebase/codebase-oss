# Project Rules

<!-- Hard constraints the agent must follow on every build turn. -->
<!-- How to write the game (why Vite, standards, verification) is .codebase/CONVENTIONS.md. -->

## Creative Latitude

The reference game in this scaffold shows working structure, not what to build. The
invariants below are sandbox and engine facts — `npm run codebase:check` verifies them;
break one and you get a black screen, ground the player falls through, or a rejected
build. Everything else (snow, beacons, the 90-second timer, the palette) is yours to
replace: this is a TERRAIN scaffold, not a snow scaffold, and the user asked for
**their** game. **Before deciding how it looks, read `ART.md` and the header of
`terrainMaterial.js`.**

## Scaffold Invariants

A browser **3D open-terrain** game on **Three.js**, bundled by Vite.

- `src/noise.js` owns `terrainHeight()`. `src/terrain.js` builds the LOD ring mesh from it.
  `src/terrainMaterial.js` is the shading. `src/sky.js` is sun/sky/fog. `src/main.js` is the game.
- `vite.config.js` must keep `base: './'` — the preview serves `dist/` from a nested path.
- Every module starts with `// @ts-check`; `npx tsc --noEmit` must pass.

## Game Invariants (strict)

- **`terrainHeight()` is the ONE authority on where the ground is.** The mesh, the player,
  spawns and collision all read it. NEVER add a second height function, and never displace
  the mesh in a vertex shader — that needs the noise written twice (JS for collision, GLSL
  for the mesh), the copies drift, and then the ground you SEE and the ground you WALK ON
  are different surfaces. The player sinks into hills or hovers over valleys.
- **Terrain generation must be SEEDED.** Height is a pure function of `(x, z, seed)` —
  never `Math.random()`, or the world changes shape as you walk and regenerate.
- **Call `terrain.update(x, z)` every frame** so the LOD rings follow the player, and keep
  the grid snapping inside it. Without the snap the sampled noise shifts per frame and the
  whole surface appears to crawl.
- **Sun warm, ambient COOL.** A neutral-grey ambient makes any white surface read as
  concrete regardless of how good the shader is. Shadows must be blue, not grey.
- **Fog colour must match the sky horizon**, or distant terrain fades toward a colour that
  is not behind it and the horizon shows a visible band.
- **Do not enable scene fog on the terrain material.** It does its own height-aware aerial
  perspective; both at once fogs the surface twice and the image washes out within metres.
- **Watch for blown-out highlights.** This is the #1 failure mode for bright terrain. Keep
  albedo well below white and let lighting do the brightening — check the exposure slider.
- **ZERO binary assets.** No .png/.glb/.mp3 — none ship and none can be created. Detail
  normal maps are generated on a canvas at boot; audio is synthesised in `src/sfx.js`.
- **No CDN.** Dependencies go in `package.json` and get bundled.
- **Both input schemes, always.** Keyboard AND pointer/touch. No pointer lock.
- **Keep the tuning overlay** (`` ` `` or F1). Most of the distance between "procedural
  prototype" and "looks finished" is parameter tuning, and tuning only happens if it is
  one keypress away.
- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.
- No physics engine — movement follows the heightfield directly. No vertex-shader
  displacement (see above). No second render loop.
