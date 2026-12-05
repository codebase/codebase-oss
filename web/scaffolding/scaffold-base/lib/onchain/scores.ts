"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePublicClient, useReadContract, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { getAbiItem, type Address, type Hex } from "viem";

import { builderDataSuffix } from "@/lib/web3/config";
import { useKitContract } from "./index";
import { codebaseScoresAbi } from "./kit";
import { fetchEventLogs } from "./logs";

const ZERO_BYTES32: Hex = `0x${"0".repeat(64)}`;
const SCORE_SUBMITTED = getAbiItem({ abi: codebaseScoresAbi, name: "ScoreSubmitted" });

/**
 * Save a personal best onchain. `CodebaseScores.submit` reverts unless the
 * score beats the caller's stored best, so pair it with `useBestScore` and
 * only offer the action when the local best is higher. The builder-code
 * suffix is passed explicitly (it equals the wagmi config's), so attribution
 * survives a config without `dataSuffix`.
 */
export function useSubmitScore(appId: Hex) {
  const kit = useKitContract("CodebaseScores");
  const { writeContractAsync, data: hash, isPending, error, reset } = useWriteContract();
  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({ hash });

  const submit = useCallback(
    (score: number, meta: Hex = ZERO_BYTES32) => {
      if (!kit.available) return Promise.reject(new Error(kit.reason));
      if (!Number.isInteger(score) || score < 0) return Promise.reject(new Error("Scores are non-negative integers."));
      return writeContractAsync({
        address: kit.address,
        abi: codebaseScoresAbi,
        functionName: "submit",
        chainId: kit.chainId,
        args: [appId, BigInt(score), meta],
        ...(builderDataSuffix ? { dataSuffix: builderDataSuffix } : {}),
      });
    },
    [appId, kit, writeContractAsync],
  );

  if (!kit.available) {
    return { available: false as const, reason: kit.reason, submit, hash: undefined, isPending: false, isConfirming: false, isConfirmed: false, error: null, reset };
  }
  return { available: true as const, reason: null, submit, hash, isPending, isConfirming, isConfirmed, error, reset };
}

/** The player's stored best for this app, or null while unknown. */
export function useBestScore(appId: Hex, player: Address | undefined) {
  const kit = useKitContract("CodebaseScores");
  const read = useReadContract({
    address: kit.available ? kit.address : undefined,
    abi: codebaseScoresAbi,
    functionName: "best",
    chainId: kit.chainId,
    args: player ? [appId, player] : undefined,
    query: { enabled: kit.available && Boolean(player) },
  });
  return {
    available: kit.available,
    reason: kit.available ? null : kit.reason,
    best: read.data === undefined ? null : Number(read.data),
    isLoading: read.isLoading,
    refetch: read.refetch,
  };
}

export interface LeaderboardEntry {
  player: Address;
  score: number;
  /** Block timestamp of the submission, seconds. */
  at: number;
}

/**
 * Top scores for this app from `ScoreSubmitted` logs. Every successful
 * submit is a new personal best, so the latest log per player is their
 * best; the reduce needs no onchain ranking.
 */
export function useLeaderboard(appId: Hex, { limit = 25 }: { limit?: number } = {}) {
  const kit = useKitContract("CodebaseScores");
  const client = usePublicClient();

  const query = useQuery({
    queryKey: ["base-kit", "leaderboard", kit.chainId, appId, limit],
    enabled: kit.available && Boolean(client),
    refetchInterval: 30_000,
    queryFn: async (): Promise<LeaderboardEntry[]> => {
      if (!kit.available || !client) return [];
      const logs = await fetchEventLogs({
        client, chainId: kit.chainId, address: kit.address, event: SCORE_SUBMITTED, args: { appId }, cacheKey: appId,
      });
      const best = new Map<Address, LeaderboardEntry>();
      for (const log of logs) {
        const { player, score, blockTimestamp } = log.args;
        best.set(player, { player, score: Number(score), at: Number(blockTimestamp) });
      }
      return [...best.values()].sort((a, b) => b.score - a.score || a.at - b.at).slice(0, limit);
    },
  });

  return {
    available: kit.available,
    reason: kit.available ? null : kit.reason,
    entries: query.data ?? [],
    isLoading: kit.available && query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}
