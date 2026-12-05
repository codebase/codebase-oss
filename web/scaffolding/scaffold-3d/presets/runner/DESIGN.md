# Game Design & Feel

> How 3D runners on this scaffold should FEEL. The reference implementation of
> everything below is `src/main.js`.

## The bar

A runner lives or dies on **speed feel and readability**. Every action responds
within a frame (lane blip, coin flash, jump), the world reads instantly, and the
sense of speed rises as you survive.

## Feel principles

1. **Feedback < 100ms.** Lane switch → blip + slide. Coin → gold burst + flash. Hit →
   shake + red burst. Nothing silently happens.
2. **Sell speed.** Widen `camera.fov` with speed (FOV punch), scroll the ground dashes,
   and use fog so obstacles resolve out of the distance. Motion IS the game.
3. **Ease motion.** Lane changes lerp (framerate-independent `1 - exp(-k·dt)`), the
   player tilts into jumps — never teleport between lanes.
4. **Ramp difficulty visibly.** Scroll speed and spawn rate climb over ~20s; the player
   should feel it accelerate.
5. **Fairness is non-negotiable.** Telegraph hazards out of the fog, and NEVER fill all
   three lanes — a run must always be survivable (the guaranteed-gap rule).
6. **Session shape: 30–90s.** Fast in, fast dead, instant retry. The retry loop is the game.

## Visual language (procedural constraints → style)

- A dark base plus 2–4 vivid accents, themed to the game. Lock each accent to a ROLE
  (reward / hazard / player) and never blur them; the specific hues are yours to pick.
- Distinct silhouettes: player (capsule) vs hazard (red block) vs reward (spinning gold).
  Give gameplay objects emissive so they glow against the matte track.
- Scrolling lane dashes + fog carry the sense of motion textures would otherwise provide.
- HUD: big score top-left (tabular numerals), minimal chrome, no menus during play.

## Sound language (synth constraints → style)

- Lane switch / jump: short blips. Coin: ascending sine. Hit: noise burst + descending saw.
- Keep every SFX under 300ms. Silence is a bug.

## Camera

- Fixed chase rig behind + above the player, looking down-track; gently follow the player's
  x, and punch the FOV with speed. Keep it stable — a jittery runner camera reads as a bug.

## Mobile

- Portrait and landscape both playable (kernel handles resize + pixel-ratio cap).
- Touch: tap left/right third = lane; center = jump. Works with no keyboard, no pointer lock.
- "Press / tap to start" doubles as the audio-unlock gesture — never auto-start gameplay.
