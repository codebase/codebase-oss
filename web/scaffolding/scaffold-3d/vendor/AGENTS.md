# vendor/ — the guarded engine

## Purpose
`three.module.js` is the vendored **Three.js** engine (r183 — the 0.183.2 release build, MIT), the ES-module build.
It internally imports `./three.core.js` — **both files are vendored together** and must stay
side by side. `index.html` resolves the bare specifier `three` to `three.module.js` via an
**import map**; `src/*.js` then `import * as THREE from 'three'`.

## Ownership
**Everything here is GUARDED.** Do not edit, minify, move, rename, delete, or replace these
files — and never swap them for a CDN `<script>`/import-map URL (CDN URLs 404 in the preview
sandbox; the vendored copy is the reliability guarantee). `LICENSE` is Three.js's MIT license
and must ship alongside the code.

## Local Contracts
- Three.js is the only rendering/scene/camera/math library this scaffold needs. If a request
  seems to need another library, re-read it — geometry primitives + materials + lights +
  particles cover it.
- **Addons** (OrbitControls, GLTFLoader, postprocessing, etc.) are NOT vendored by default.
  To use one: vendor the addon file under `vendor/addons/...`, add a `"three/addons/"` entry
  to the import map in `index.html`, then import it. Never import an addon from a CDN.
- If the engine appears broken (black screen, `THREE` undefined, "Failed to resolve module
  specifier 'three'"), the cause is the import map in `index.html` or a runtime error in
  `src/`, **not** these files. Fix the caller.
