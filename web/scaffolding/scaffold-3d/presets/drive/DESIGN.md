# Game Design & Feel

> How 3D driving games on this scaffold should FEEL. The reference is `src/main.js`.

## The bar
Driving lives on **speed and reaction**. The road rushes past, the FOV punches with speed,
and a crash is instant and legible.

## Feel principles
1. **Feedback < 100ms.** Near-miss whoosh, crash shake + red burst, engine note with speed.
2. **Sell speed.** Widen `camera.fov` with speed, scroll the road dashes, use fog for depth.
3. **Ease motion.** The chase camera and steering lerp (framerate-independent); the car banks.
4. **Ramp difficulty visibly.** Speed and traffic density climb over ~20s.
5. **Fairness.** Traffic resolves out of the distance; a crash must read as "that car hit me".
6. **Session shape: 30–90s.** Fast in, fast crash, instant retry.

## Visual language
- A dark base plus 2–4 vivid accents, themed to the game. Lock each accent to a ROLE
  (player / traffic / road markings) and never blur them; the hues are yours to pick.
- Distinct silhouettes; emissive on gameplay objects so they pop against the matte road.
- Scrolling dashes + fog carry the sense of speed.
- HUD: big score top-left (distance), minimal chrome, no menus during play.

## Sound language
- Engine hum (rising with speed), near-miss whoosh, crash = noise burst + descending saw. SFX < 300ms.

## Camera
- Chase rig behind + above the car, FOV punch with speed, gentle x-follow. Keep it stable.

## Mobile
- Portrait and landscape both playable. Touch: drag/steer toward finger x. No pointer lock.
- "Press / tap to start" doubles as the audio-unlock gesture — never auto-start gameplay.
