# Game Design & Feel

> How games on this scaffold should FEEL. The reference implementation of everything
> below is `src/main.js` (CANOPY DASH).

## The bar

A player should understand the game in five seconds and want a second run within thirty.
Everything below serves that.

## Feel principles

1. **Coyote time + jump buffer + variable jump height.** These three are the difference between a platformer that feels good and one that feels broken. All three are implemented in `PlayScene.update` — keep them.
2. **Every gap must be clearable.** Generate levels against the actual jump arc, not by eye. An impossible jump is indistinguishable from a bug.
3. **Colour tells you what kills you.** Hazards get one unmistakable hue and keep it. Never reuse it for scenery.
4. **Parallax sells depth for nothing.** Two scrolling bands at different `scrollFactor` is enough.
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
