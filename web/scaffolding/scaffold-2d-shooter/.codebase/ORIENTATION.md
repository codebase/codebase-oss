## This project
- Scaffold: **scaffold-2d-shooter** — a browser 2D arcade SHOOTER on a **hand-rolled Canvas 2D** engine. **No library, no bundler, no build step, no npm installs, no CDN, no import map.** (Distilled from the Codebase Arcade "Debug Protocol" shooter.)
- Entry: `src/main.js` — it currently contains a complete reference game (NULL SECTOR: vertical shooter, auto-fire, waves + a boss every 4th wave). **Replace its logic with the user's game**; keep the structure: menu / playing / gameover states and the `engine.run(update, render)` loop.
- **Creative latitude.** The reference game shows you working STRUCTURE, not the game to build. Its theme, title, palette, props, enemies and weapon behaviour are DEFAULTS — replace them freely to match what the user asked for. Shipping something that looks like the reference game is a failure, not compliance.
- Boot kernel: `src/engine.js` owns the canvas, CSS letterbox resize, the single `requestAnimationFrame` loop (delta clamped to 0.05), input (`keys` by code + `pointer`), and `shake()`. Exposes `ctx, W, H, keys, pointer, shake, run, dispose` and math utils (`dist, ang, clamp, lerp, rnd`). Draw in LOGICAL units (`W×H`, 800×600). Treat the kernel as stable infrastructure.
- Object pool: `src/pool.js` — **use `new Pool(factory)` + `spawn(init)` + `alive()` for every bullet/enemy/particle.** NEVER `new` entities in the update loop (the source game's biggest flaw was new-per-shot + splice; the pool is the fix).
- **Zero binary assets.** Graphics = the Canvas 2D API (shapes, text); audio = `src/sfx.js` (WebAudio synth); scores = `src/hiscore.js`. No image/audio files, no CDN.
- The engine owns the single loop: call `engine.run` once; **all motion is `value * dt`**. Never write your own `requestAnimationFrame`/`setInterval`.
- Enemies are **data-driven**: `ENEMY_DEFS` (`{hp,spd,sz,col,pts,beh}`) + a behavior-string dispatch; waves are the `WAVES` table + a boss every 4th wave (entry animation + HP→phase attack ladder). Extend these tables rather than hardcoding.
- Input: keyboard (arrows/WASD move) AND touch (drag to move), both, always — no pointer lock. The reference game auto-fires. The menu's "press / tap to start" doubles as the audio-unlock gesture; never auto-start gameplay.
- Juice is mandatory (DESIGN.md): SFX on every interaction, `engine.shake()` on impact, pooled particle bursts, hit-flash + invulnerability blink, instant retry.
- Architecture:
```
index.html               (shell: #app mount, then src/main.js as a module)
  └── src/main.js         (game: player/enemies/waves/boss/collisions/HUD — your workspace)
       ├── ./engine.js    (canvas/letterbox/loop/input/shake + math; stable)
       ├── ./pool.js      (object pool for bullets/enemies/particles; stable)
       ├── ./sfx.js       (synth SFX kit — shared with scaffold-game)
       └── ./hiscore.js   (localStorage best score — shared with scaffold-game)
styles/game.css           (fullscreen shell that centers the letterboxed canvas)
```
- Iterating heavily on `src/main.js` alone is normal for games — most builds only touch that one file.
- **DOX tree — read it, keep it true.** This scaffold ships an `AGENTS.md` in the root and in `src/`. Read the relevant ones before editing; `.codebase/` is read-only, `src/AGENTS.md` is yours to keep accurate.
- First move: `read_file src/main.js` and `read_file src/AGENTS.md`, then rewrite the logic for the user's game. Don't narrate — act.
