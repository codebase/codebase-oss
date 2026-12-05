# Codebase 3D Scaffold

One instant-tier 3D engine, five presets. Browser 3D game template on a vendored
[Three.js](https://threejs.org) release build (`vendor/`, loaded via an import map,
no bundler), zero build step, zero binary assets (procedural geometry + WebAudio
synth SFX), touch + keyboard input, instant static preview.

## Layout

Everything at this level is the shared engine and is copied into every project:
`src/engine.js`, `src/input.js`, `src/sfx.js`, `src/hiscore.js`, `styles/`, `types/`,
`vendor/`, `tsconfig.json`, `package.json`, `.codebase/` and the docs.

`presets/<genre>/` holds what differs per genre — `index.html`, `src/main.js` (the
complete reference game) and `DESIGN.md` (how that genre should feel):

| preset   | routing id           | reference game                       |
|----------|----------------------|--------------------------------------|
| `arena`  | `scaffold-3d-arena`  | ORB ARENA — bounded arena, overhead follow camera |
| `runner` | `scaffold-3d-runner` | LANE DASH — lane-switching endless runner |
| `space`  | `scaffold-3d-space`  | STAR LANCE — starfield flight / shooter |
| `drive`  | `scaffold-3d-drive`  | HIGHWAY RUSH — kinematic arcade driving |
| `fps`    | `scaffold-3d-fps`    | BREACH — first-person, drag-look, no pointer lock |

A project is created by copying this directory **minus `presets/`**, then overlaying
one `presets/<genre>/` onto the root; the manifest written into the project carries the
routing id as `scaffoldId` plus `preset`. The mapping from routing id to preset lives in
`web/backend/services/scaffoldPresets.js`.

To try a preset locally, stage it the same way (copy the root without `presets/`, then
copy one preset over it) and serve the result with `npm run dev`. Game code lives in
`src/main.js`; the renderer/scene/loop kernel lives in `src/engine.js`.

See `RULES.md` (invariants), `presets/*/DESIGN.md` (game feel), `CONTEXT.md` (locked
decisions), `ART.md` (procedural-art cookbook).
