# Game Design & Feel

> How games on this scaffold should FEEL. The reference implementation of
> everything below is `src/game.js` (and, for the house quality bar, the
> arcade games shipped with the platform).

## The bar

A generated game should feel *made*, not generated. The difference is not
graphics — it's **feedback**. Every player action gets a response within
one frame: a sound, a flash, a particle, a nudge of the camera.

## Feel principles

1. **Feedback < 100ms.** Collect → blip + burst same frame. Hit → shake +
   flash same frame. Nothing silently happens.
2. **Ease everything.** Linear motion reads as robotic. Use lerp for
   follows, fades for spawns/despawns, pulses for prompts.
3. **Shake sparingly, but shake.** `k.shake(8)` for small hits, up to ~16
   for death. Constant shaking is noise; zero shaking is cardboard.
4. **Ramp difficulty visibly.** Spawn faster / move faster over time. The
   player should feel the tension rise within 20 seconds.
5. **Death must be fair and legible.** The player should see what killed
   them (distinct color/shape for hazards — never the reward color).
6. **Session shape: 30–90 seconds.** Mini-games are runs, not campaigns.
   Fast in, fast dead, instant retry. The retry loop IS the game.

## Visual language (procedural constraints → style)

- Dark background, 2–4 vivid accent colors. Reward = warm (gold), hazard =
  red, player = cool (cyan). Never mix those roles.
- Shapes read at a glance: player and hazards get distinct silhouettes
  (circle vs rotating square in the reference).
- Trails/particles carry the energy that sprites would otherwise provide.
- HUD: big score top-left, minimal chrome, no menus during play.

## Sound language (synth constraints → style)

- Pickups: short ascending sine/square blips (higher = better).
- Damage: noise burst + descending sawtooth.
- Win: 3-note ascending jingle. Keep every SFX under 300ms.
- Silence is a bug: if a playtester would ask "is sound broken?", add SFX.

## Mobile

- Portrait and landscape must both be playable; use `k.width()/k.height()`
  everywhere, never hardcoded pixels for layout.
- Touch targets (if any UI buttons) ≥ 44px.
- The prompt "tap to start" doubles as the audio-unlock gesture — never
  auto-start the game scene.
