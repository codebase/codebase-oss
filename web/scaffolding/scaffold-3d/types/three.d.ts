// Ambient module declaration for the vendored Three.js build.
//
// The scaffold vendors three.module.js (+ three.core.js) as plain runtime
// files with no bundled .d.ts. This shim lets `npx tsc --noEmit` resolve
// `import * as THREE from 'three'` without shipping the full type tree.
//
// Trade-off: THREE members type as `any`, so tsc won't catch Three.js API
// misuse — but it WILL still check your game's own logic, control flow, and
// null-safety. Vendoring the real declarations is a documented future
// upgrade (see .settings/game-studio/debug-protocol.md).
declare module 'three';
