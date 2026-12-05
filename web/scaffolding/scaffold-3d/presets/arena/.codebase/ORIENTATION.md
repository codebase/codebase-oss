## This project
- Scaffold: **scaffold-3d-arena** — a browser 3D MINI-GAME on the **Three.js** engine, vendored at `vendor/three.module.js` (+ `vendor/three.core.js`) and resolved via an **import map** in `index.html` (`import * as THREE from 'three'`). **No bundler, no build step, no npm installs, no CDN scripts.**
{{THREE_INSTANCED_COLOR_RULE}}
- Entry: `src/main.js` — it currently contains a complete reference game (ORB ARENA). **Replace its logic with the user's game**; keep the structure: menu / play / gameover states, DOM-overlay screens, and the `engine.onFrame(dt => …)` loop.
- **Creative latitude.** The reference game shows you working STRUCTURE, not the game to build. Its theme, title, palette, props, enemies, camera framing and weapon behaviour are DEFAULTS — replace them freely to match what the user asked for. Shipping something that looks like the reference game is a failure, not compliance. Read `ART.md` before choosing the look: composed multi-part meshes, `LatheGeometry`/`ExtrudeGeometry`/`TubeGeometry` forms, procedural `CanvasTexture` materials, emissive accents, rim lighting and `InstancedMesh` crowds are all zero-byte. Untextured boxes and spheres under-use this scaffold.
- Boot kernel: `src/engine.js` owns the renderer/scene/camera/lights/render-loop and exposes `engine.onFrame`, `engine.follow`, `engine.shake`, `engine.pointerToGround`, `engine.dispose`. Treat it as stable infrastructure — edit it only for genuine engine changes, not gameplay.
- **Zero binary assets.** You cannot create or fetch .png/.glb/.mp3 files. Graphics = Three.js geometry (`BoxGeometry`/`SphereGeometry`/`IcosahedronGeometry`…) + materials + lights + pooled `THREE.Points` particles; audio = `src/sfx.js` (WebAudio synth); scores = `src/hiscore.js`. Never use `TextureLoader`/`GLTFLoader` with URLs.
- The engine owns the single render loop: register per-frame work with `engine.onFrame`; **all motion is `value * dt`** (delta is clamped in the kernel). Never write your own `requestAnimationFrame`/`setInterval`.
- Input: pointer/touch AND keyboard, both, via `src/input.js` — no pointer lock (the preview may deny it). The menu's "press / tap to start" doubles as the audio-unlock gesture; never auto-start gameplay.
- Reuse meshes with the visible-toggle pool (`createPool` in main.js) and the pooled `burst()` particles — never allocate meshes inside the loop (Three.js does not free GPU memory on `scene.remove`).
- Juice is mandatory (see DESIGN.md): SFX on every interaction, `engine.shake()` on impact, particle bursts on rewards, emissive flash, instant retry.
- Architecture:
```
index.html               (shell: import map three→vendor, then src/main.js as module)
  └── src/main.js         (game: states + logic — your main workspace)
       ├── ./engine.js    (boot kernel — renderer/scene/camera/loop/shake; stable)
       ├── ./input.js     (keyboard axis + pointer/touch; stable)
       ├── ./sfx.js       (synth SFX kit — extend with named sounds)
       └── ./hiscore.js   (localStorage best score)
styles/game.css           (fullscreen shell + HUD overlay)
vendor/                   (GUARDED — three.module.js + three.core.js; never edit or CDN-swap)
```
- Iterating heavily on `src/main.js` alone is normal for games — most builds only touch that one file.
- **DOX tree — read it, keep it true.** This scaffold ships an `AGENTS.md` in the root and in `src/` and `vendor/`. Before editing a file, read that folder's `AGENTS.md` plus the root one — they are binding local contracts. `vendor/AGENTS.md` and anything under `.codebase/` are read-only; `src/AGENTS.md` is yours to keep accurate when you add a durable new module.
- First move: `read_file src/main.js` and `read_file src/AGENTS.md`, then rewrite the logic for the user's game. Don't narrate — act.
