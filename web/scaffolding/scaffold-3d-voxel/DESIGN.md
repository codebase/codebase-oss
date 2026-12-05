# Game Design & Feel

> How voxel games on this scaffold should FEEL. Reference implementation: `src/main.js`.

## The bar

The world must feel *solid* and *yours*. Solid means blocks respond instantly and you never
clip through them. Yours means the world remembers what you did.

## Feel principles

1. **Instant block feedback.** Break and place must be same-frame, with a sound and a
   visible change. Any latency makes the world feel like a video rather than a place.
2. **Always show what you are targeting.** The block outline under the crosshair is not
   decoration — without it, mining is guesswork.
3. **Walk speed and jump height are the game's tempo.** The reference values (5.2 u/s,
   8.4 jump, -26 gravity) give a brisk, slightly floaty feel. Tune deliberately.
4. **No stalls.** Chunks stream in a couple per frame. A freeze while the world loads is
   the single most common voxel bug and it reads as a crash.
5. **The world persists.** Edits survive walking away and coming back. Non-negotiable.
6. **Fog hides the render boundary.** Match fog colour to the sky or you get a visible wall.

## Visual language

- One atlas, `NearestFilter`, mipmaps on — crisp blocks near, no shimmer far.
- Give each block a distinct *value* (light/dark), not just a distinct hue, so the terrain
  reads in shadow. Grass-side's dirt-plus-lip is the pattern to copy for any layered block.
- Only interactive or dangerous blocks should glow or saturate.

## Sound language

- Short, dry, percussive block sounds under 200ms. Pitch-vary per material.

## Mobile

- Drag to look, tap to mine. No pointer lock. Consider an on-screen jump/place control.
