# Game Design & Feel

> How 3D games on this scaffold should FEEL. The reference implementation of
> everything below is `src/main.js`.

## The bar

A generated game should feel *made*, not generated. The difference is not
polygon count — it's **feedback**. Every player action gets a response within
one frame: a sound, an emissive flash, a particle burst, a nudge of the camera.

## Feel principles

1. **Feedback < 100ms.** Collect → blip + gold burst + flash same frame. Hit →
   camera shake + red burst same frame. Nothing silently happens.
2. **Ease everything.** The camera follows with framerate-independent smoothing
   (`1 - exp(-k·dt)`), never a snap. Orbs bob and spin; nothing is static.
3. **Shake sparingly, but shake.** `engine.shake(0.6)` for a hit, up to ~1.0 for
   death. Constant shake is noise; zero shake is cardboard.
4. **Ramp difficulty visibly.** Hazards spawn faster and move faster over time —
   the player should feel tension rise within 20 seconds.
5. **Death must be fair and legible.** Hazards are red and a distinct shape
   (rotating cube) — never the reward colour. The player must see what killed them.
6. **Session shape: 30–90 seconds.** Mini-games are runs, not campaigns. Fast in,
   fast dead, instant retry. The retry loop IS the game.

## Visual language (procedural constraints → style)

- A dark base plus 2–4 vivid accents, themed to the game. Lock each accent to a ROLE
  (reward / hazard / player) and never blur them; the specific hues are yours to pick.
  Never mix those roles.
- Distinct silhouettes: player (sphere) vs reward (spinning icosahedron) vs hazard
  (tumbling cube). Shape reads at a glance, not just colour.
- Give surfaces a `MeshStandardMaterial` with emissive on the gameplay objects so
  they glow against the dark ground; keep the ground matte so objects pop.
- Pooled `THREE.Points` bursts (additive) carry the energy that textures would
  otherwise provide.
- HUD: big score top-left (tabular numerals), minimal chrome, no menus during play.

## Sound language (synth constraints → style)

- Pickups: short ascending sine/square blips (higher = better).
- Damage: noise burst + descending sawtooth.
- Keep every SFX under 300ms. Silence is a bug — if a playtester would ask "is
  sound broken?", add SFX.

## Camera & motion

- Elevated follow camera looking at the player (`engine.follow`). For speed-based
  games, punch the FOV up a few degrees at speed for a visceral boost feel — the
  reference arena doesn't need it, but a runner/racer should.
- Fog gives cheap depth; keep it matched to the background colour.

## Mobile

- Portrait and landscape must both be playable; drive layout from
  `window.innerWidth/innerHeight` (the kernel handles resize + pixel-ratio cap).
- The pointer scheme (tap/drag to steer toward a ground point) must work with no
  keyboard. Never require pointer lock. "Press / tap to start" doubles as the
  audio-unlock gesture — never auto-start gameplay.
