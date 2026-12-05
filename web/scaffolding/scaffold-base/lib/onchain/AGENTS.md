# lib/onchain/ — the shared base-kit hooks (GUARDED)

## Purpose
Real, shared onchain data for the Game, Social and Payments recipes: scores, posts and tips written to the three Codebase base-kit contracts (one deployment serves every Codebase Base app) and read back from their event logs. No sample data, no self-transactions.

## Ownership
GUARDED — use these hooks, do not rewrite them. `kit/` is a generated copy of `contracts/base-kit/client` (ABIs, deterministic addresses, helpers); never edit it.

## Local Contracts (what you consume)
- `APP_ID` — this app's `bytes32` namespace (from `NEXT_PUBLIC_APP_ID`, which Codebase injects). Pass it to every hook; a hook called without it is a `codebase:check` error (`onchain-hook-without-appid`).
- Every hook returns `available` and `reason`. While the kit is not deployed on the active network (`kit/addresses.json` → `deployed: false`) `available` is `false` and `reason` is the sentence to show ("Onchain features arrive when the kit is deployed on Base Sepolia."). Render that state; never send a transaction to an empty address and never fall back to a self-transaction.
- Game: `useSubmitScore(APP_ID)` → `{ submit(score), hash, isPending, isConfirming, isConfirmed, error, reset }` (`submit` reverts unless the score beats the player's stored best, so offer it only when the local best is higher); `useBestScore(APP_ID, address)` → `{ best }`; `useLeaderboard(APP_ID, { limit })` → `{ entries: [{ player, score, at }], isLoading, refetch }`.
- Social: `usePost(APP_ID)` → `{ post(content) }` (1..280 bytes, check with `fitsOnchain`); `useFeed(APP_ID, { limit })` → `{ posts: [{ postId, author, content, at, txHash }] }` newest first. Rate limiting and moderation are yours: anyone can post under any appId.
- Payments: `useTip(APP_ID)` → `{ tip({ to, value, memo }) }` forwards the full value to `to` with no fee or custody; `useSupporters(APP_ID, { to, limit })` → `{ supporters, totalRaised }`. While unavailable, move value with `useSendTransaction({ to, value })` instead; the money still moves, only the public feed is missing.
- `useKitContract(name)` — the availability check the hooks use, for your own status chips.
- Reads scan `getLogs` in 10k-block chunks from the kit's deploy block (or the last 200k blocks until the founder records one) and cache in memory; React Query refetches every 30 s. Call `refetch()` after a confirmed write.
- Every write carries the ERC-8021 builder-code suffix (`builderDataSuffix` from `lib/web3/config.ts`).
