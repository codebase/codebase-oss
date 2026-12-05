# Game Design & Feel

> How 3D first-person games on this scaffold should FEEL. The reference is `src/main.js`.

## The bar
First-person lives on **presence and threat**. You're *in* the space; enemies close in from
all sides; every shot and every hit lands with weight.

## Feel principles
1. **Feedback < 100ms.** Fire → muzzle flash + blip. Kill → burst + score. Hurt → shake +
   red vignette.
2. **Readable threats.** Enemies (red) approach and telegraph; the crosshair shows where shots go.
3. **Ease look.** Drag-look is smooth; movement is WASD relative to facing. Nothing snaps.
4. **Ramp difficulty visibly.** Spawn rate and enemy speed climb over ~20s.
5. **Fairness.** No pointer lock required (the sandbox may deny it); the scheme must work with
   drag + tap alone. Death is legible (an enemy reached you).
6. **Session shape: a couple of minutes, instant retry.**

## Visual language
- A dark base plus 2–4 vivid accents, themed to the game. Lock each accent to a ROLE
  (crosshair / enemy / reward) and never blur them; the specific hues are yours to pick.
- Distinct enemy silhouettes with emissive so they read against the arena. Cover/pillars break
  sightlines and add tension.
- A DOM crosshair at screen centre; muzzle flash by flashing it white.
- HUD: score + lives top-left, minimal chrome.

## Sound language
- Shot: short blip. Kill: rising sine. Hurt: noise burst + descending saw. SFX < 300ms.

## Camera
- First-person eye at ~1.7m; yaw/pitch from drag (clamp pitch to ~±1.2 rad). Screenshake on
  hits reads as impact. Keep it stable otherwise.

## Mobile
- Drag to look, tap to shoot, an optional on-screen move pad or WASD equivalent. No pointer lock.
- "Press / tap to start" doubles as the audio-unlock gesture — never auto-start gameplay.
