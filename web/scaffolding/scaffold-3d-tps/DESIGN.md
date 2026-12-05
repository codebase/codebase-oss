# Game Design & Feel

> How games on this scaffold should FEEL. The reference implementation of everything
> below is `src/main.js` (RELIC RUN).

## The bar

A player should understand the game in five seconds and want a second run within thirty.
Everything below serves that.

## Feel principles

1. **The character stops when you stop.** Horizontal movement sets `velocity` directly; driving a character with forces makes it feel like it is on ice.
2. **Jump must be forgiving.** Ground-check by raycast, and keep the jump readable — a jump the player thinks they made but didn't reads as a broken game, not a skill issue.
3. **The camera lags, never snaps.** Framerate-independent smoothing (`1 - Math.exp(-k * dt)`), always.
4. **Animate something.** The reference game counter-swings four limbs off a sine wave. A character that slides without moving its legs looks unfinished; it costs four lines to fix.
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
- Keep HUD counters and controls in one non-overlapping layout. A fixed top-right pause
  button needs reserved space; do not let a right-aligned counter render beneath it.

## Sound language (synth constraints → style)

- Keep every SFX under 300ms. Distinct timbre per role: player actions bright and short,
  hazards low and noisy, rewards ascending.

## Mobile

- Portrait and landscape both playable. Touch controls are a first-class scheme, not a
  fallback — design them at the same time as the keyboard ones. No pointer lock.
- "Press / tap to start" doubles as the audio-unlock gesture — never auto-start gameplay.
