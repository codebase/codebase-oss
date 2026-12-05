import { http, createConfig, createStorage, cookieStorage } from "wagmi";
import { base, baseSepolia } from "wagmi/chains";
import { baseAccount, injected } from "wagmi/connectors";
import { Attribution } from "ox/erc8021";

import { miniAppConnector } from "./miniAppConnector";

/**
 * Base app config — the current Base standard (a standard web app + wallet).
 *
 * Defaults to Base Sepolia (testnet) so previews never touch real funds; flip
 * to mainnet for production with NEXT_PUBLIC_BASE_NETWORK=mainnet. The app is
 * mainnet-ready as written — only that one env value changes the target chain.
 */
const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "Base App";

const network = (process.env.NEXT_PUBLIC_BASE_NETWORK || "sepolia").toLowerCase();

export const activeChain = network === "mainnet" ? base : baseSepolia;

export const rpcUrl =
  process.env.NEXT_PUBLIC_BASE_RPC_URL || activeChain.rpcUrls.default.http[0];

// Codebase-hosted builds may add the platform code while the project keeps its
// own Builder Code. ERC-8021 supports both; Set prevents duplicate attribution.
const builderCodes = Array.from(new Set([
  process.env.NEXT_PUBLIC_CODEBASE_BUILDER_CODE?.trim(),
  process.env.NEXT_PUBLIC_BUILDER_CODE?.trim(),
].filter((code): code is string => Boolean(code))));
const dataSuffix = builderCodes.length > 0
  ? Attribution.toDataSuffix({ codes: builderCodes })
  : undefined;

/**
 * The ERC-8021 suffix wagmi appends to every write, or undefined without a
 * code. The base-kit hooks in lib/onchain pass it explicitly as well, so
 * attribution does not depend on this config keeping `dataSuffix`.
 */
export const builderDataSuffix = dataSuffix;

// Both Base chains are registered so the config type is concrete; the custom
// RPC (if any) is routed to the active chain. Connectors: the official Base
// Account smart wallet, any injected browser wallet (the Base App is a standard
// web app and uses these two), and the wallet a Farcaster mini-app host
// injects (only reachable inside such a host — see app/MiniAppReady.tsx).
// NEVER put a private key or a secret RPC key in this file — it ships to the browser.
export const wagmiConfig = createConfig({
  chains: [base, baseSepolia],
  connectors: [baseAccount({ appName: APP_NAME }), injected(), miniAppConnector()],
  storage: createStorage({ storage: cookieStorage }),
  ssr: true,
  transports: {
    [base.id]: http(activeChain.id === base.id ? rpcUrl : undefined),
    [baseSepolia.id]: http(activeChain.id === baseSepolia.id ? rpcUrl : undefined),
  },
  ...(dataSuffix ? { dataSuffix } : {}),
});

/** Block-explorer URL for a transaction hash on the active chain. */
export function explorerTxUrl(hash: string): string {
  const explorer =
    activeChain.blockExplorers?.default?.url || "https://basescan.org";
  return `${explorer}/tx/${hash}`;
}
