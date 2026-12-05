# Game Design & Feel

> How 3D space games on this scaffold should FEEL. The reference implementation of
> everything below is `src/main.js`.

## The bar

A space game lives on **speed, spectacle, and readability**. The starfield rushes
past, every shot and hit pops, and the player always knows what will kill them.

## Feel principles

1. **Feedback < 100ms.** Fire → laser + blip. Kill → gold explosion + score. Hit → shake +
   red burst + ship flash. Nothing silently happens.
2. **Sell speed.** The scrolling `THREE.Points` starfield + fog carry motion; ramp the star
   and asteroid speed over time so the field feels faster as you survive.
3. **Ease motion.** The chase camera follows the ship with framerate-independent smoothing;
   the ship banks into turns. Nothing snaps.
4. **Ramp difficulty visibly.** Spawn rate and asteroid speed climb over ~20s.
5. **Fairness.** Telegraph asteroids out of the distance/fog; the auto-blasters give the player
   agency without fiddly aiming. Death must be legible (hazard = red).
6. **Session shape: 30–90s.** Fast in, fast dead, instant retry.

## Visual language (procedural constraints → style)

- A dark base plus 2–4 vivid accents, themed to the game. Lock each accent to a ROLE
  (player / hazard / reward) and never blur them; the specific hues are yours to pick.
- Distinct silhouettes: ship (cone/arrow) vs asteroid (rough icosahedron) vs bolt (thin glow).
  Give the ship and bolts emissive so they glow.
- The starfield is the cheapest, strongest motion cue — keep it dense and moving.
- HUD: big score top-left (tabular numerals), minimal chrome, no menus during play.

## Sound language (synth constraints → style)

- Laser: short blip. Explosion/kill: ascending sine. Hit: noise burst + descending saw.
- Keep every SFX under 300ms. Silence is a bug.

## Camera

- Chase rig behind + slightly above the ship, looking down-range; gently follow the ship's
  x/y. Optionally punch the FOV on a boost. Keep it stable — a jittery space camera reads as a bug.

## Mobile

- Portrait and landscape both playable (kernel handles resize + pixel-ratio cap).
- Touch: drag to steer the ship toward your finger; auto-fire means no fire button needed.
  No pointer lock. "Press / tap to start" doubles as the audio-unlock gesture — never auto-start.
