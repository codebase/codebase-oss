# Conventions — scaffold-3d

<!-- How to write the game in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Creative Latitude — read this before anything else

This scaffold ships a **complete reference game** in `src/main.js`. It is there to show
you working structure, not to tell you what to build. Two very different kinds of rule
live in the rulebook and you must not confuse them:

- **Invariants** (the strict sections of RULES.md) are sandbox and engine facts. Break one
  and you get a black screen, a memory leak, or a build the validator rejects. They are
  checked by `npm run codebase:check`. Never break them.
- **Everything else is the reference game's taste** — its theme, title, palette, enemy
  types, camera framing, weapon behaviour, difficulty curve and HUD. All of it is yours
  to replace. Reproducing the reference game's *look* is not the goal and is usually a
  failure: the user asked for **their** game, not this one.

Keep the render loop, the pooling, the dual input scheme and the state machine. Throw
away the theme, the colours and the props the moment the prompt points somewhere else.

**Before deciding how the game looks, read `ART.md`.** "Zero binary assets" is a rule
about *files*, not about *fidelity*: composed multi-part meshes, lathed and extruded
forms, procedural `CanvasTexture` materials, emissive accents, rim lighting and
instanced crowds are all available and all zero-byte. A game built from untextured
boxes and spheres has under-used this scaffold, not respected it.

## File Structure

```
index.html               -- shell: import map (three → vendor) + loads src/main.js
vendor/                   -- GUARDED engine (three.module.js + three.core.js + LICENSE)
src/
  main.js                 -- game: state machine + scenes + logic (main workspace)
  engine.js               -- boot kernel: renderer/scene/camera/lights/loop/shake/teardown
  input.js                -- keyboard axis + pointer/touch
  sfx.js                  -- synth SFX kit (extend with named sounds)
  hiscore.js              -- best-score persistence
styles/game.css           -- fullscreen shell + HUD/screen overlay
types/three.d.ts          -- ambient module shim so tsc resolves 'three'
```

## Coding Standards

- Every module starts with `// @ts-check` and uses JSDoc types. Run `npx tsc --noEmit`.
- Keep gameplay in `src/main.js`; add helper modules under `src/` only when a system
  genuinely grows. Do not shard a small game across many files.
- **Role-locked colour.** Player, hazard and reward must never share a hue — a
  player who cannot tell a pickup from a threat at a glance loses unfairly, and
  that reads as a bug. *Which* hues is your choice: pick a palette that fits this
  game's theme. See `ART.md` §7.
- Difficulty must ramp — spawn faster / move faster over time.

## Juice Checklist (a game that skips these feels broken)

1. **SFX on every interaction** — pickup, hit, start (`src/sfx.js`).
2. **Camera shake on impact** — `engine.shake(intensity)`.
3. **Particle burst on rewards/hits** — the pooled `burst(pos, hex, n)` helper.
4. **Emissive flash** — pulse a material's `emissiveIntensity` on hit/collect.
5. **Sell speed** where the game has it — widen `camera.fov` with speed, scroll the
   ground or the starfield, use fog for depth.
6. **Instant retry** — gameover → one press restarts (with the ~0.5s lockout).

## Verification

- Run `npm run codebase:check` for scaffold guardrail feedback.
- Run `npx tsc --noEmit` after meaningful JS changes.
- The game must reach the menu with zero console errors, and a full menu → play →
  game-over → retry cycle must work.

## Things to Avoid

- No `eval` / `new Function`.
- No backend/auth/payments unless the prompt clearly requires them.
