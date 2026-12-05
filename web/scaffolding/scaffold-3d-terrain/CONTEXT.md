# Project Context

**What this is:** a 3D open-terrain game — procedurally generated landform you walk across,
built to look like a real surface rather than coloured geometry.

**Current state:** a complete, playable reference game (RIDGELINE: find beacons across a
wind-carved snow field before the light goes) that builds and runs out of the box. It exists
to be *replaced* — it demonstrates the terrain, shading and lighting wiring any
open-terrain game needs.

**Tier:** Vite (npm install + `vite build` → `dist/`). Three.js only; no physics engine,
because movement follows the heightfield directly.

**The point of this scaffold:** earlier 3D scaffolds produced games that read as
"geometric" — untextured shapes with flat shading. This one carries the four techniques
that fix that: multi-scale detail normals, triplanar projection on slopes, wrapped-diffuse
subsurface scattering, and height-falloff aerial perspective. See
`src/terrainMaterial.js`'s header.

**It is terrain, not snow.** The same code makes desert dunes, ash fields, alien regolith or
moorland. Palette and noise parameters, not engine changes.
