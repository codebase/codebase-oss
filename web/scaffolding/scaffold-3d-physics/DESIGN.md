# Game Design & Feel

> How games on this scaffold should FEEL. The reference implementation of everything
> below is `src/main.js` (MARBLE RUSH).

## The bar

A player should understand the game in five seconds and want a second run within thirty.
Everything below serves that.

## Feel principles

1. **Weight is the point.** If objects feel floaty, raise gravity before you touch anything else — the reference game uses -26, not -9.82. Arcade physics reads better than real physics.
2. **Momentum must be legible.** The player should be able to predict where a shoved crate ends up. Damping and restitution are tuning knobs, not decoration.
3. **Impacts get feedback.** Collision → sound + `engine.shake()` scaled by impact speed. A silent collision reads as a bug.
4. **Never let a body vanish.** If something falls out of the world, respawn it or end the run — do not leave the player wondering.
5. **Feedback under 100ms.** Every input and every collision produces sound *and*
   a visible change in the same frame. Silence reads as a bug.
6. **Session shape: 30–90 seconds.** Fast in, fast out, instant retry.

## Visual language

- A dark base plus 2–4 vivid accents, themed to the game. Lock each accent to a ROLE
  (player / hazard / reward) and never blur them; the specific hues are yours to pick.
- Distinct silhouettes matter more than detail. If you cannot identify an object from
  its outline alone, no amount of colour will save it.
- Only interactive things glow. If the scenery glows too, nothing does.
- HUD: big score, tabular numerals, minimal chrome, no menus during play.

## Sound language (synth constraints → style)

- Keep every SFX under 300ms. Distinct timbre per role: player actions bright and short,
  hazards low and noisy, rewards ascending.

## Mobile

- Portrait and landscape both playable. Touch controls are a first-class scheme, not a
  fallback — design them at the same time as the keyboard ones. No pointer lock.
- "Press / tap to start" doubles as the audio-unlock gesture — never auto-start gameplay.
