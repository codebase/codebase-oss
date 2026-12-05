/**
 * Onchain hooks for the shared base-kit contracts (CodebaseScores,
 * CodebasePosts, CodebaseTips). One deployment serves every Codebase Base
 * app; this app's writes are namespaced by APP_ID.
 *
 * Every hook answers `{ available: false, reason }` while the kit is not
 * deployed on the active chain (`lib/onchain/kit/addresses.json`), and the
 * UI shows `reason` instead of sending a transaction to an empty address.
 * Nothing here records actions as self-transactions.
 */
import { useAccount } from "wagmi";

import { activeChain, wagmiConfig } from "@/lib/web3/config";
import { baseKitAddress, isBaseKitDeployed, type BaseKitContract } from "./kit";

export { APP_ID, APP_ID_SOURCE } from "./appId";
export {
  appIdFor,
  baseKitAddress,
  codebasePostsAbi,
  codebaseScoresAbi,
  codebaseTipsAbi,
  fitsOnchain,
  isBaseKitDeployed,
  MAX_TEXT_BYTES,
} from "./kit";
export { useBestScore, useLeaderboard, useSubmitScore, type LeaderboardEntry } from "./scores";
export { useFeed, usePost, type FeedPost } from "./posts";
export { useSupporters, useTip, type Supporter } from "./tips";

/** The one sentence the UI shows while the kit is not deployed on the active network. */
export function kitUnavailableReason(networkName: string = activeChain.name): string {
  return `Onchain features arrive when the kit is deployed on ${networkName}.`;
}

export interface KitUnavailable {
  available: false;
  reason: string;
  chainId: number;
}

export interface KitAvailable {
  available: true;
  chainId: number;
  address: `0x${string}`;
}

/** The chain writes and reads target: the connected wallet's, else the app's active chain. */
export function useKitChainId(): number {
  const { chainId, isConnected } = useAccount();
  return isConnected && chainId ? chainId : activeChain.id;
}

function chainName(chainId: number): string {
  return wagmiConfig.chains.find((chain) => chain.id === chainId)?.name ?? `chain ${chainId}`;
}

/**
 * Whether `contract` can be used on the current chain, with its address.
 * Hooks call this first; apps can call it to render the state.
 */
export function useKitContract(contract: BaseKitContract): KitAvailable | KitUnavailable {
  const chainId = useKitChainId();
  const address = baseKitAddress(chainId, contract);
  if (!address || !isBaseKitDeployed(chainId)) {
    return { available: false, reason: kitUnavailableReason(chainName(chainId)), chainId };
  }
  return { available: true, chainId, address };
}
