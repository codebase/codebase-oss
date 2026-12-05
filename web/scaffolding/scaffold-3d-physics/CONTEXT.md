# Project Context

**What this is:** 3D Physics Playground — a browser 3D game with **real rigid-body physics** (cannon-es): rolling, stacking, collisions, and forces.

**Current state:** a complete, playable reference game (MARBLE RUSH) that builds and runs
out of the box. It exists to be *replaced*, not preserved: it demonstrates the engine
wiring, the state machine, the input scheme and the art pipeline that any game on this
scaffold needs.

**Tier:** Vite (npm install + `vite build` → `dist/`). The sibling zero-build tier
(`scaffold-3d-arena`, `scaffold-3d-space`, ...) vendors its engine and skips the build;
this scaffold trades that for the npm ecosystem — three + cannon-es.

**Constraints that shape every decision here:** the preview sandbox cannot fetch remote
URLs and the repo ships no binary assets, so everything visual is generated in code.
See `ART.md` for what that actually makes possible.

**Next steps are driven by the user's prompt.** Read `RULES.md` before changing
structure and `ART.md` before changing how anything looks.
