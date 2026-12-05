# scaffold-base — DOX rail

This Base App ships a DOX tree of AGENTS.md files. **Before editing files in a folder, read that folder's AGENTS.md and every AGENTS.md above it.** They are binding local contracts — what is yours to build, what is guarded, and the exact conventions. They never lie; do not guess.

## Purpose
The one Base scaffold: a standard Next.js 15 (App Router) + React 19 + TypeScript app wired to **Base** (wagmi + viem + the Base Account connector). The starter in `app/page.tsx` is a connected-wallet shell with one example onchain action; `app/game/` is a complete playable game on the guarded runtime. What you build is set by the **recipe** in the build prompt — Payments, Social, Game, or Mint (see `CONTEXT.md` → Recipes). Scores, posts and tips go through the shared base-kit contracts via `lib/onchain/`. Defaults to **Base Sepolia**; `NEXT_PUBLIC_BASE_NETWORK=mainnet` is the only switch to ship.

## Ownership
- **Yours to build:** `app/page.tsx`, `app/globals.css`, `app/ArtTile.tsx`, `app/game/**` (the Game starter), `lib/miniapp.ts` (embed copy and images), new files under `app/`, `components/` and `public/`. Most requests are satisfied by editing `app/page.tsx`; a Game build starts from `app/game/`. `lib/web3/config.ts` and `app/layout.tsx` are editable within `RULES.md`.
- **Guarded (do not edit):** `app/providers.tsx`, `app/ConnectWallet.tsx`, `app/MiniAppReady.tsx`, `lib/web3/miniAppConnector.ts`, `lib/contract/*` (the compiled ERC-721 artifact — never regenerate or hand-write Solidity), `lib/game/*` + `components/game/GameCanvas.tsx` (the game runtime), `lib/onchain/*` (the base-kit hooks and generated client), everything under `.codebase/`, and `next.config.ts` / `tsconfig.json` / `package.json`. `RULES.md` is the security-invariant source of truth.

## Local Contracts (repo-wide)
- Never put a private key, mnemonic, or secret RPC key in client code — everything under `app/`, `lib/`, `NEXT_PUBLIC_*` ships to the browser. The user signs with their own wallet; the app holds no keys.
- Read the chain from `activeChain` in `lib/web3/config.ts`; never hardcode a chain id or RPC URL.
- Keep Wagmi's official Base Account connector, pass `activeChain.id` when connecting, and preserve the portable static `out/` build.
- Stay mini-app ready: `app/layout.tsx` keeps `<MiniAppReady />` and `other: miniAppEmbedMeta()`; no `/.well-known/farcaster.json` in the project (Codebase generates it at publish).
- Show every transaction's state and link confirmed txs to BaseScan via `explorerTxUrl()`.
- Contracts: the fixed artifact in `lib/contract/` (Mint recipe) and the shared base-kit reached only through `lib/onchain/` hooks, always with `APP_ID`. While a hook reports `available: false`, show its `reason` and keep data local; never record an action as a value-0 self-transaction.
- Games run on the guarded runtime (`GameCanvas` + the engine's clamped `dt`); never start a second loop.
- Bake in real imagery (generate into `public/`); no empty gradient boxes.

## Work Guidance
First moves: read `CONTEXT.md` (recipes, locked decisions, design direction), `RULES.md` (security invariants), `app/page.tsx`, `lib/web3/config.ts`, then this tree's relevant child AGENTS.md, then act.

## Verification
`npm run build` (turbopack) must pass and `npm run codebase:check` must report no secrets in client code.

## Child DOX Index
- `app/` — the build surface (UI, styles, the starter). See `app/AGENTS.md`.
- `lib/web3/` — the Base layer (chain/RPC/explorer/wagmi config, guarded mini-app connector). See `lib/web3/AGENTS.md`.
- `lib/contract/` — the GUARDED ERC-721 artifact used by the Mint recipe. See `lib/contract/AGENTS.md`.
- `lib/onchain/` — the GUARDED base-kit hooks (scores, posts, tips) and generated client. See `lib/onchain/AGENTS.md`.
- `lib/game/` — the GUARDED canvas game runtime (engine, input, SFX); `components/game/GameCanvas.tsx` is its React wrapper. See `lib/game/AGENTS.md`.
- `app/game/` — the Game recipe starter (yours to build). See `app/game/AGENTS.md`.
- `.codebase/` — the guarded build contract + secrets gate. See `.codebase/AGENTS.md`.
