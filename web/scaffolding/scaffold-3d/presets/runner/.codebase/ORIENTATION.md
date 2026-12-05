## This project
- Scaffold: **scaffold-3d-runner** — a browser 3D ENDLESS-RUNNER on the **Three.js** engine, vendored at `vendor/three.module.js` (+ `vendor/three.core.js`) and resolved via an **import map** in `index.html` (`import * as THREE from 'three'`). **No bundler, no build step, no npm installs, no CDN scripts.**
{{THREE_INSTANCED_COLOR_RULE}}
- Entry: `src/main.js` — it currently contains a complete reference game (LANE DASH: 3-lane runner, jump the red blockers, grab gold). **Replace its logic with the user's game**; keep the structure: menu / play / gameover states, DOM-overlay screens, and the `engine.onFrame(dt => …)` loop.
- **Creative latitude.** The reference game shows you working STRUCTURE, not the game to build. Its theme, title, palette, props, enemies, camera framing and weapon behaviour are DEFAULTS — replace them freely to match what the user asked for. Shipping something that looks like the reference game is a failure, not compliance. Read `ART.md` before choosing the look: composed multi-part meshes, `LatheGeometry`/`ExtrudeGeometry`/`TubeGeometry` forms, procedural `CanvasTexture` materials, emissive accents, rim lighting and `InstancedMesh` crowds are all zero-byte. Untextured boxes and spheres under-use this scaffold.
- Boot kernel: `src/engine.js` owns renderer/scene/lights/loop/shake and exposes `engine.onFrame`, `engine.camera`, `engine.shake`, `engine.dispose`. The GAME drives the chase camera each frame via `engine.camera` (position + FOV punch). Treat the kernel as stable infrastructure.
- **Zero binary assets.** Graphics = Three.js geometry + pooled `THREE.Points` particles; audio = `src/sfx.js` (WebAudio synth); scores = `src/hiscore.js`. Never use `TextureLoader`/`GLTFLoader` with URLs.
- **POOL all spawners** (ground dashes, obstacles, coins) with the `pool()` helper and recycle by z-position — NEVER create meshes/geometries inside the update loop (Three.js does not free GPU memory on `scene.remove`).
- **Guaranteed-gap spawner:** a spawned row must never fill all three lanes, or the run becomes impossible. Keep that rule.
- The engine owns the single render loop: register work with `engine.onFrame`; **all motion is `value * dt`** (delta clamped in the kernel). Never write your own `requestAnimationFrame`/`setInterval`.
- Input: keyboard (arrows/WASD, edge-detected for discrete lane switch + jump) AND touch (tap left/right third = lane, center = jump), both, always — no pointer lock. The menu's "press / tap to start" doubles as the audio-unlock gesture; never auto-start gameplay.
- Juice is mandatory (DESIGN.md): SFX on every interaction, FOV punch at speed, `engine.shake()` on impact, particle burst + emissive flash, instant retry.
- Architecture:
```
index.html               (shell: import map three→vendor, then src/main.js as module)
  └── src/main.js         (game: lanes/jump/scroll/spawns/collisions — your workspace)
       ├── ./engine.js    (boot kernel — renderer/scene/loop/shake; stable)
       ├── ./input.js     (keyboard axis + pointer/touch; stable, shared)
       ├── ./sfx.js       (synth SFX kit)
       └── ./hiscore.js   (localStorage best score)
styles/game.css           (fullscreen shell + HUD overlay)
vendor/                   (GUARDED — three.module.js + three.core.js; never edit or CDN-swap)
```
- Iterating heavily on `src/main.js` alone is normal for games — most builds only touch that one file.
- **DOX tree — read it, keep it true.** This scaffold ships an `AGENTS.md` in the root and in `src/` and `vendor/`. Read the relevant ones before editing; `vendor/AGENTS.md` and `.codebase/` are read-only, `src/AGENTS.md` is yours to keep accurate.
- First move: `read_file src/main.js` and `read_file src/AGENTS.md`, then rewrite the logic for the user's game. Don't narrate — act.
