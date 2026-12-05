# lib/web3/ — the Base layer

## Purpose
The single source of wallet + network config for the whole app.

## Ownership
- `config.ts` — editable, load-bearing. You may add a chain-specific constant or a transport; keep `activeChain`, the `baseAccount` + `injected()` + `miniAppConnector()` connectors, the `dataSuffix` plumbing and the `NEXT_PUBLIC_BASE_NETWORK` switch, or the Sepolia↔mainnet flip and Builder Code attribution break.
- `miniAppConnector.ts` — GUARDED. The wagmi connector for the wallet a Farcaster mini-app host injects; it answers "not authorized" outside a host.

## Local Contracts (exports you consume)
- `activeChain` — the active chain object. Read chain id / name from here; NEVER hardcode.
- `rpcUrl` — RPC endpoint (env-overridable via `NEXT_PUBLIC_BASE_RPC_URL`).
- `explorerTxUrl(hash)` — BaseScan link for a tx hash; use it for every confirmed tx.
- `wagmiConfig` — the wagmi config consumed by `app/providers.tsx`.
- `MINIAPP_CONNECTOR_ID` — the id of the host-wallet connector (`app/ConnectWallet.tsx` and `app/MiniAppReady.tsx` use it).
- Network is chosen by `NEXT_PUBLIC_BASE_NETWORK` (`sepolia` default, `mainnet` to ship). Don't fight it in code.
- `dataSuffix` deduplicates the optional hosted-platform and project Builder Codes so both can receive ERC-8021 attribution; `builderDataSuffix` exports it for the `lib/onchain` hooks.
