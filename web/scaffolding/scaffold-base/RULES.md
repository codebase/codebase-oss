# Base App rules — scaffold-base

This is a Next.js (App Router) app wired to **Base** with wagmi + viem and the
**Base Account connector** (`@base-org/account`) — the current Base standard (a
standard web app + wallet). It defaults to **Base Sepolia** (testnet) and is
**mainnet-ready** — production only needs `NEXT_PUBLIC_BASE_NETWORK=mainnet`.

The build prompt names a **recipe** (Payments, Social, Game, or Mint). The
recipe decides what the app does; these rules hold for every recipe.

## Hard rules (never break these)

- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.
- **No private keys or secret RPC keys in client code.** Everything under `app/`,
  `lib/`, and any `NEXT_PUBLIC_*` env var ships to the browser. The user signs
  with their own wallet — the app never holds keys and custodies nothing.
- **Keep the wallet plumbing intact.** `app/providers.tsx`, `app/ConnectWallet.tsx`,
  `app/MiniAppReady.tsx` and `lib/web3/miniAppConnector.ts` are guarded Base
  plumbing (WagmiProvider, the connect button, mini-app readiness, the host
  wallet connector). `lib/web3/config.ts` is editable but load-bearing: keep the
  official `baseAccount` connector, `injected()`, the mini-app connector and the
  `activeChain` switch when you change it.
- **Stay mini-app ready.** `app/layout.tsx` must keep `<MiniAppReady />` inside
  `<Providers>` and `other: miniAppEmbedMeta()` in its metadata; the viewport
  keeps `viewportFit: "cover"`. Never add `/.well-known/farcaster.json` — Codebase
  generates the domain manifest when it publishes.
- **Never write, edit, or regenerate Solidity.** `lib/contract/collection.ts`
  (compiled `abi` + `bytecode`) and `lib/contract/CodebaseCollection.sol` are a
  fixed, audited, immutable ERC-721 artifact for the Mint recipe. The shared
  base-kit contracts (scores, posts, tips) are reached only through the guarded
  hooks in `lib/onchain/`; `lib/onchain/kit/` is a generated client. No other
  contract code exists in this project; different onchain logic is a separate,
  contract-level project.
- **Use the game runtime, never a second loop.** `lib/game/*` and
  `components/game/GameCanvas.tsx` are guarded; a game is a `GameDefinition`
  driven by the engine's clamped `dt`. No extra `requestAnimationFrame`, no
  `setInterval` clocks (`codebase:check` fails on an unclamped loop).
- **Read the network from config, never hardcode a chain.** Use `activeChain`
  from `lib/web3/config.ts` so the Sepolia↔mainnet switch keeps working.
- **Keep fonts sandbox-safe.** Do not import `next/font/google`; use a strong
  system font stack or `next/font/local` only when the font files already exist.

## How the onchain part works

- Wallet connect is the `<ConnectWallet />` component (Base Account smart wallet,
  or an injected wallet) built on wagmi's `useConnect`/`useAccount`/`useDisconnect`.
- Moving value uses `useSendTransaction` with `parseEther` (viem). Scores,
  posts and tips go through the shared base-kit contracts via `lib/onchain`
  (`useSubmitScore`, `usePost`, `useTip`, always with `APP_ID`), and feeds and
  leaderboards are read from their events (`useLeaderboard`, `useFeed`,
  `useSupporters`). While the kit is not deployed on the active network every
  hook reports `available: false` with a `reason` to show; data then stays
  local. Never record an action as a value-0 self-transaction. Minting deploys
  and calls the fixed artifact via wagmi's contract hooks.
- Track every transaction with `useWaitForTransactionReceipt` and always show
  pending → confirming → confirmed/failed, linking the tx to BaseScan via
  `explorerTxUrl()`. Builder Code attribution applies automatically when
  `NEXT_PUBLIC_BUILDER_CODE` is set.

## Recipes

- **Payments** — tips, checkout, donations to `NEXT_PUBLIC_TIP_RECIPIENT`
  (validate with `isAddress`; warn when unset): `useTip` when available (a
  public supporters feed), else direct wallet-to-wallet `useSendTransaction`.
- **Social** — GM, guestbooks, polls: `usePost`/`useFeed`; the wallet address
  is the identity. Unavailable: show the reason, keep posts local.
- **Game** — start from `app/game/` (a complete endless runner on the guarded
  runtime); best scores save onchain with `useSubmitScore`, leaderboard from
  `useLeaderboard`; pay-to-play moves ETH wallet to wallet.
- **Mint** — the connected wallet deploys the fixed ERC-721 and the page is its
  public mint surface. See `lib/contract/AGENTS.md`.

## Scaffold Invariants

These files are protected — never edit, regenerate, move, or delete them. Build
on top of their exports; extend the UI in `app/page.tsx` and `app/globals.css`.
(`lib/web3/config.ts` is deliberately not on this list: it is yours to edit
within the hard rules above.)

- `app/providers.tsx`
- `app/ConnectWallet.tsx`
- `app/MiniAppReady.tsx`
- `lib/web3/miniAppConnector.ts`
- `lib/contract/collection.ts`
- `lib/contract/CodebaseCollection.sol`
- `lib/game/engine.ts`
- `lib/game/input.ts`
- `lib/game/sfx.ts`
- `components/game/GameCanvas.tsx`
- `lib/onchain/index.ts`
- `lib/onchain/appId.ts`
- `lib/onchain/logs.ts`
- `lib/onchain/scores.ts`
- `lib/onchain/posts.ts`
- `lib/onchain/tips.ts`
- `lib/onchain/kit/index.ts`
- `lib/onchain/kit/addresses.json`
- `lib/onchain/kit/abi/index.ts`
- `next.config.ts`
- `tsconfig.json`
- `package.json`
- `.codebase/scaffold-manifest.json`
- `.codebase/codebase-check.mjs`
