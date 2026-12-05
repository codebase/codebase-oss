// Typed client for the Codebase base-kit contracts (CodebaseScores,
// CodebasePosts, CodebaseTips). Framework-free: viem types only, so it drops
// into the scaffold-base kit (wagmi) or a plain viem script unchanged.
//
// This folder is the source of truth. scaffold-base ships a generated copy at
// web/scaffolding/scaffold-base/lib/onchain/kit; re-run
// scripts/sync-scaffold-client.mjs after changing anything here.

import { encodeAbiParameters, keccak256, stringToHex, type Address, type Hex } from "viem";

import addresses from "./addresses.json";
import { codebasePostsAbi, codebaseScoresAbi, codebaseTipsAbi } from "./abi/index";

export { codebasePostsAbi, codebaseScoresAbi, codebaseTipsAbi };

export type BaseKitChainId = 8453 | 84532;
export type BaseKitContract = "CodebaseScores" | "CodebasePosts" | "CodebaseTips";

interface ChainEntry {
  name: string;
  deployed: boolean;
  CodebaseScores: Address;
  CodebasePosts: Address;
  CodebaseTips: Address;
}

const CHAINS: Record<BaseKitChainId, ChainEntry> = {
  8453: addresses["8453"] as ChainEntry,
  84532: addresses["84532"] as ChainEntry,
};

/** True once the founder has broadcast and verified the kit on `chainId`. */
export function isBaseKitDeployed(chainId: number): chainId is BaseKitChainId {
  const entry = CHAINS[chainId as BaseKitChainId];
  return Boolean(entry?.deployed);
}

/**
 * Address of `contract` on `chainId`, or `undefined` while the kit is not yet
 * deployed there. Callers render a disabled control or a plain-transfer
 * fallback instead of sending a transaction to an empty address.
 */
export function baseKitAddress(chainId: number, contract: BaseKitContract): Address | undefined {
  return isBaseKitDeployed(chainId) ? CHAINS[chainId][contract] : undefined;
}

/**
 * The `bytes32 appId` every write is namespaced by: keccak256 of the project's
 * id as UTF-8. Stable for the lifetime of the project, unguessable only in the
 * sense that nothing on-chain maps it back; anyone may write under any appId,
 * so clients filter by `author`/`player` allowlists when that matters.
 */
export function appIdFor(projectId: string): Hex {
  return keccak256(stringToHex(projectId));
}

/**
 * Recompute a `postId` as `CodebasePosts.computePostId` does, from a `Posted`
 * log's `appId`, `author`, `blockNumber` and the app's sequence at that time.
 * Normally unnecessary: the `Posted` event carries `postId` as a topic.
 */
export function postIdFor(appId: Hex, author: Address, blockNumber: bigint, seq: bigint): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }],
      [appId, author, blockNumber, seq],
    ),
  );
}

/** Content / memo limit the contracts enforce, in UTF-8 bytes. */
export const MAX_TEXT_BYTES = 280;

/** True when `text` fits `post`/`tip` (1..280 UTF-8 bytes; memo may be empty). */
export function fitsOnchain(text: string, { allowEmpty = false } = {}): boolean {
  const bytes = new TextEncoder().encode(text).length;
  return bytes <= MAX_TEXT_BYTES && (allowEmpty || bytes > 0);
}
