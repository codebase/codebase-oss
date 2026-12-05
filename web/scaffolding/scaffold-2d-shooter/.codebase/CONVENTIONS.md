# Conventions — scaffold-2d-shooter

<!-- How to write the game in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Creative Latitude — read this before anything else

This scaffold ships a **complete reference game**. It is there to show you working
structure, not to tell you what to build. Two very different kinds of rule live in the
rulebook and you must not confuse them:

- **Invariants** (the strict sections of RULES.md) are sandbox and engine facts. Break one
  and you get a blank canvas, a memory leak, or a build the validator rejects. They are
  checked by `npm run codebase:check`. Never break them.
- **Everything else is the reference game's taste** — its theme, title, palette, enemy
  types, weapon behaviour, difficulty curve and HUD. All of it is yours to replace.
  Reproducing the reference game's *look* is not the goal and is usually a failure: the
  user asked for **their** game, not this one.

Keep the loop, the pooling, the dual input scheme and the state machine. Throw away the
theme, the colours and the props the moment the prompt points somewhere else.

## File Structure

```
index.html               -- shell: #app mount + loads src/main.js as a module
src/
  main.js                 -- game: player, enemy table + behaviors, waves, boss, collisions, HUD
  engine.js               -- boot kernel: canvas/letterbox/loop/input/shake + math utils
  pool.js                 -- object pool (bullets/enemies/particles)
  sfx.js                  -- synth SFX kit (shared with scaffold-game)
  hiscore.js              -- best-score persistence (shared with scaffold-game)
styles/game.css           -- fullscreen shell that centers the letterboxed canvas
```

## Coding Standards

- Every module starts with `// @ts-check` + JSDoc types. Run `npx tsc --noEmit`.
- Keep gameplay in `src/main.js`; split modules only when a system grows.
- Enemies are **data-driven**: add a row to `ENEMY_DEFS` (`{hp,spd,sz,col,pts,beh}`) and a
  case to the behavior dispatch. Waves are the `WAVES` table + a boss every 4th wave.
- **Role-locked colour.** Player, hazard and reward must never share a hue — a
  player who cannot tell a pickup from a threat at a glance loses unfairly, and
  that reads as a bug. *Which* hues is your choice: pick a palette that fits this
  game's theme (the reference game happens to use cyan/red/gold).
- Difficulty must ramp — spawn rate, enemy count, and boss HP scale with wave.

## Juice Checklist (a game that skips these feels broken)

1. **SFX on every interaction** — shot, hit, kill, boss (`src/sfx.js`).
2. **Screenshake on impact** — `engine.shake(mag)`.
3. **Particle burst** on every kill/hit (the pooled `burst()` helper).
4. **Hit-flash + invulnerability blink** on damage.
5. **Instant retry** — gameover → one press restarts (with the ~0.6s lockout).

## Verification

- `npm run codebase:check` and `npx tsc --noEmit` must pass.
- The game reaches the menu with zero console errors and completes a
  menu → play → game-over → retry cycle.

## Things to Avoid

- No `eval` / `new Function`.
- No backend/auth/payments unless the prompt clearly requires them.
