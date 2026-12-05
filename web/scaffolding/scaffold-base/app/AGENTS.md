# app/ — the build surface

## Purpose
The Next.js App Router UI. This is where almost every build request is satisfied.

## Ownership
- `page.tsx` — **yours to build.** The starter is a connected-wallet shell (header, network chip, wallet card) with one example action: a value-0 self-transaction that stamps a note in calldata, showing every tx state. Read it first, then replace the card with the app the recipe calls for; keep the connect + tx-state patterns and reuse the classes in `globals.css`.
- `globals.css` — **yours.** All styling lives here (plain CSS, no framework). Match the existing token names (`--bg`, `--surface`, `--accent`, …).
- `ArtTile.tsx` — **yours.** Deterministic per-seed generative SVG art (the Mint recipe's collectible preview and gallery). Reseed it, restyle it, or swap in real imagery from `public/`; never ship an empty gradient box. Delete it if the recipe has no use for it.
- `layout.tsx` — light edits OK (title/description, wrapping). Keep `<Providers>` around `children`, `<MiniAppReady />` inside it, `other: miniAppEmbedMeta()` in `metadata` and `viewportFit: "cover"`; `codebase:check` fails otherwise. Embed copy and images live in `lib/miniapp.ts`.
- `game/` — **yours to build**, the Game recipe starter (a complete endless runner: `runner.ts` simulation, `GameApp.tsx` screens, leaderboards). Read `game/AGENTS.md`; for a Game build make it the home page.
- `providers.tsx`, `ConnectWallet.tsx`, `MiniAppReady.tsx` — **GUARDED Base plumbing.** WagmiProvider + React Query, the connect button, and the component that calls `sdk.actions.ready()` and connects the host wallet inside a Farcaster client (a no-op elsewhere). Use them; do not rewrite or remove them.

## Local Contracts
- Onchain actions use wagmi hooks: `useAccount`, `useSendTransaction` + `useWaitForTransactionReceipt`; scores, posts and tips use the hooks in `@/lib/onchain` with `APP_ID` (render their `reason` while `available` is false; no self-transactions); the Mint recipe adds `useDeployContract`, `useReadContract`, `useWriteContract` against `lib/contract/collection.ts`. Parse ETH with `parseEther`, validate addresses with `isAddress` (viem).
- ALWAYS render tx state (idle -> confirm-in-wallet -> sending -> confirmed/failed) and link a confirmed tx to BaseScan via `explorerTxUrl()` from `@/lib/web3/config`.
- Read the chain from `activeChain` (never hardcode a chain id or RPC). Payments read the recipient from `NEXT_PUBLIC_TIP_RECIPIENT` and show a warning when it is unset.
- Keep high contrast and a single accent (Base blue); no purple-gradient slop, no fake dashboards, no em-dashes in visible copy.
- If you add imagery, generate real art into `public/` and reference it by root path (`/hero.png`). No empty gradient boxes, no stock-photo URLs.
- Everything here ships to the browser — never embed a private key, mnemonic, or secret RPC key.
