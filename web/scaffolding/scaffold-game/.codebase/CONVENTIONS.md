# Conventions — scaffold-game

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
index.html               -- shell; loads vendor/kaplay.js then src/game.js
vendor/kaplay.js         -- GUARDED engine bundle (never touch)
src/
  game.js                -- kaplay init + scenes + game logic (main workspace)
  sfx.js                 -- synth SFX kit (extend with named sounds)
  hiscore.js             -- best-score persistence
styles/game.css          -- fullscreen shell (no scroll, no touch gestures)
types/kaplay-global.d.ts -- ambient window.kaplay declaration
```

## Coding Standards

- Every module starts with `// @ts-check` and uses JSDoc types for exported
  functions. Run `npx tsc --noEmit` to verify.
- Add helper modules under `src/` when a system grows (e.g. `src/waves.js`,
  `src/levels.js`) — but do not shard a small game across many files.
- Colors: define a small palette as constants near the top of `game.js`;
  keep HUD text readable against the background (light on dark).
- Difficulty must ramp — a game that stays at spawn-rate zero feels dead.

## Juice Checklist (a game that skips these feels broken)

Every build must ship with, at minimum:
1. **SFX on every interaction** — pickup, hit, button, win, lose (`sfx.js`).
2. **Screen shake on damage/impact** — `k.shake(8..16)`.
3. **Particles on rewards** — small circle bursts (see `burst()` in game.js).
4. **Motion polish** — trails, pulsing prompts, fade-ins (`k.lifespan` with
   `fade`, `k.opacity`, lerp).
5. **Instant retry** — game over → one tap/keypress restarts. Add a ~0.5s
   input lockout so the death-tap doesn't skip the score screen.

## Verification

- Run `npm run codebase:check` for scaffold guardrail feedback.
- Run `npx tsc --noEmit` after meaningful JS changes.
- Sanity-check the loop: the game must reach the menu scene with zero console
  errors, and a full menu → play → game-over → retry cycle must work.

## Things to Avoid

- No backend/auth/payments unless the prompt clearly requires them.
- No `eval` / `new Function`.
