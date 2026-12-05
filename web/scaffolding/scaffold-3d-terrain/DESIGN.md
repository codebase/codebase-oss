# Game Design & Feel

> How terrain games on this scaffold should FEEL. Reference: `src/main.js` (RIDGELINE).

## The bar

A static screenshot with no character in it should already look finished. If it does not,
no amount of gameplay will rescue it — fix the image first.

## Feel principles

1. **The landform must be readable as navigation.** If every direction looks the same, the
   player has no reason to choose one. Ridges, basins and landmarks are wayfinding.
2. **Detail at three distances simultaneously** — dunes you steer by, drifts you cross,
   grain at your feet. Losing any one flattens the image.
3. **Slope should be felt, not just seen.** The reference game slows you going uphill. It
   costs four lines and turns the terrain from scenery into a mechanic.
4. **Warm sun, cool shadow.** Non-negotiable. It is half of what makes a bright surface
   read as cold, and grey shadow is the fastest way to look like a prototype.
5. **Never blow out the highlights.** The most common failure for bright terrain. If white
   areas have no detail, drop exposure or albedo — not the light.
6. **Session shape: 60–120 seconds.** Long enough to cross the field, short enough to retry.

## Visual language

- A dark-to-mid base with 2–4 accents, themed to the setting. Lock each accent to a ROLE
  and never blur them; the hues are yours.
- Only interactive things glow. Beacons and hazards, never scenery.
- Fog and sky share a colour. Always.

## Mobile

- Drag to look, on-screen or keyboard movement. No pointer lock.
- "Press / tap to start" is also the audio-unlock gesture — never auto-start.
