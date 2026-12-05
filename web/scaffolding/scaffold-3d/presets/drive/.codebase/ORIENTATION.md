## This project
- Scaffold: **scaffold-3d-drive** — a browser 3D arcade DRIVING game on the **Three.js** engine, vendored at `vendor/three.module.js` (+ `vendor/three.core.js`), import-map resolved (`import * as THREE from 'three'`). **No bundler, no build step, no npm installs, no CDN scripts.**
{{THREE_INSTANCED_COLOR_RULE}}
- Entry: `src/main.js` — it contains a complete reference game (HIGHWAY RUSH: steer down a highway, dodge traffic, ramping speed). **Replace its logic with the user's game**; keep the structure: menu / play / gameover states and the `engine.onFrame(dt => …)` loop.
- **Creative latitude.** The reference game shows you working STRUCTURE, not the game to build. Its theme, title, palette, props, enemies, camera framing and weapon behaviour are DEFAULTS — replace them freely to match what the user asked for. Shipping something that looks like the reference game is a failure, not compliance. Read `ART.md` before choosing the look: composed multi-part meshes, `LatheGeometry`/`ExtrudeGeometry`/`TubeGeometry` forms, procedural `CanvasTexture` materials, emissive accents, rim lighting and `InstancedMesh` crowds are all zero-byte. Untextured boxes and spheres under-use this scaffold.
- Boot kernel: `src/engine.js` is the SHARED 3D kernel (renderer/scene/lights/loop/shake). The GAME drives the chase camera each frame via `engine.camera` (position + FOV punch). Stable infrastructure.
- **No physics engine** — driving is KINEMATIC (steer + `dt`, a scrolling world). This arcade approach stays reliable and zero-build. (Real vehicle physics is a future tier.)
- **Zero binary assets.** Geometry + pooled `THREE.Points` particles; audio = `src/sfx.js`; scores = `src/hiscore.js`. Never use `TextureLoader`/`GLTFLoader` URLs.
- **POOL all spawners** (traffic, road dashes, particles) with `pool()` and recycle by z-position — never create meshes in the update loop.
- The engine owns the single loop: `engine.onFrame`; **all motion is `value * dt`** (delta clamped). Never write your own `requestAnimationFrame`/`setInterval`.
- Input: keyboard (steer) AND touch (steer toward finger), both, always — no pointer lock. The menu's "press / tap to start" is the audio-unlock gesture; never auto-start.
- Juice (DESIGN.md): SFX, FOV punch at speed, `engine.shake()` on crash, particle burst + car bank, instant retry.
- First move: `read_file src/main.js` and `read_file src/AGENTS.md`, then rewrite the logic for the user's game. Don't narrate — act.
