# app/game/ — the Game recipe starter

## Purpose
A complete, playable endless runner (Base Dash): start screen, HUD, result screen, local and onchain leaderboards, "save best onchain". When the recipe is Game, this is where you start; reshape it into the requested game rather than writing a loop from scratch.

## Ownership
- **Yours to build:** everything in this folder. `runner.ts` is the whole simulation and renderer (obstacle generator, physics constants, `drawScene`); `GameApp.tsx` owns the screens and the onchain save; `Leaderboard.tsx` and `localScores.ts` are the tables. The styles are the `.game-*` block in `app/globals.css`.
- **Make it the home page:** for a Game build, `app/page.tsx` becomes `"use client"; import { GameApp } from "./game/GameApp"; export default function Home() { return <GameApp />; }` (or move the files up). Keep this route or delete it; do not leave two different games.
- **Guarded underneath:** `lib/game/*` and `components/game/GameCanvas.tsx` (the runtime) and `lib/onchain/*` (the shared contracts). Read their `AGENTS.md`.

## Local Contracts
- The runner is a `GameDefinition`: `create(engine, input)` returns `{ update(dt), render(ctx), dispose }`. State is set in `update` and drawn in `render`; the only clock is the engine's clamped `dt`. Never add a second `requestAnimationFrame` or a `setInterval`.
- One-shot actions read `input.jumpPressed()` (edge-detected). Continuous input reads `input.axis()` or `engine.pointer`.
- Callbacks to React fire only on change (`onScore` when the integer score changes, `onPhase` on transitions); never set React state per frame.
- Scores: `recordLocalScore` keeps the device's top ten; `useSubmitScore(APP_ID)` saves a new personal best onchain and reverts otherwise, so offer it only when the local best beats `useBestScore`. While `available` is false, show `reason`; scores stay local. No self-transactions.
- Playable without a wallet; the wallet only unlocks the onchain save and the onchain tab.
- Keep the shell: `100dvh`, safe-area padding, big tap targets, `touch-action: none` on the canvas (the runtime sets it), no layout jank between screens.
