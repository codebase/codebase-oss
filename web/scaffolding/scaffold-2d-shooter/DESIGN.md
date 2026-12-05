# Game Design & Feel

> How 2D shooters on this scaffold should FEEL. The reference implementation of
> everything below is `src/main.js`, distilled from the Codebase Arcade "Debug
> Protocol" shooter — whose feel is the bar.

## The bar

A shooter is judged on **density, readability, and crunch**. Bullets fill the
screen but you always know what's yours vs theirs; every kill pops; getting hit
hurts (shake + flash + a life).

## Feel principles

1. **Feedback < 100ms.** Fire → shot + blip. Kill → gold burst + score. Hit → shake +
   flash + i-frame blink. Nothing silently happens.
2. **Readability by role-colour.** Player, enemies and rewards each own a distinct hue,
   and shots inherit their owner's. Never blur them — whatever colour you give enemy
   fire, it must consistently mean "this kills you". The specific hues are yours to pick.
3. **Crunch on impact.** `engine.shake()` scales with the event (small on a kill, big on a
   boss death or player hit). Constant shake is noise; zero shake is cardboard.
4. **Ramp difficulty visibly.** Spawn rate, enemy count, and boss HP climb with wave.
5. **Bosses are the beat.** Every 4th wave: a boss enters (animated), then escalates through
   HP-based phases (aimed → fan → radial). Telegraph, then punish.
6. **Session shape: a few minutes, instant retry.** Death → score screen → one tap restarts.

## Visual language (canvas constraints → style)

- Dark field, 2–4 vivid accents. Distinct silhouettes: player (triangle) vs enemies (circles)
  vs bullets (thin bars / small dots). Shape + color both carry meaning.
- Particle bursts carry the energy sprites would. Keep them pooled and short-lived.
- HUD: big score top-left, lives top-right, wave center; boss HP bar across the top.
- The letterboxed playfield is a fixed logical size (800×600) — compose for it.

## Sound language (synth constraints → style)

- Shot: short blip. Kill: rising sine. Hit: noise burst + descending saw. Boss down: jingle.
- Keep every SFX under 300ms. Silence is a bug.

## Mobile

- The canvas letterboxes to fit any screen (portrait or landscape).
- Touch: drag to move the ship; auto-fire means no fire button needed. No pointer lock.
- "Press / tap to start" doubles as the audio-unlock gesture — never auto-start gameplay.
