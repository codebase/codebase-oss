# vendor/ — the guarded engine

## Purpose
`kaplay.js` is the vendored KAPLAY engine bundle, loaded as a classic script by `index.html` before the game module. It exposes `window.kaplay` (and the back-compat alias `window.kaboom` — same factory).

## Provenance
- Package: `kaplay@3001.0.12` (the IIFE build; the version string is embedded in the bundle's package metadata and exposed as `k.VERSION`).
- Licence: MIT, `vendor/LICENSE` (copyright KAPLAY Team). Keep the licence file next to the bundle in every export.

## Ownership
**Everything here is GUARDED.** Do not edit, minify further, move, rename, delete, or replace this file — and never swap it for a CDN `<script>` (CDN URLs 404 in the preview sandbox; the vendored copy is the reliability guarantee).

## Local Contracts
- The engine is the only third-party library this project uses or needs — it covers rendering, input, physics/collisions, tweens, text, timers, and scenes. If a request seems to need another library, re-read the request: shapes + particles + synth SFX cover it.
- If the engine appears broken (black screen, `window.kaplay` undefined), the cause is load order in `index.html` (vendor script must come first) or a runtime error in `src/game.js` — not this file. Fix the caller.
