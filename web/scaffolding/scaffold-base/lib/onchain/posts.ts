"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePublicClient, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { getAbiItem, type Address, type Hex } from "viem";

import { builderDataSuffix } from "@/lib/web3/config";
import { useKitContract } from "./index";
import { codebasePostsAbi, fitsOnchain } from "./kit";
import { fetchEventLogs } from "./logs";

const POSTED = getAbiItem({ abi: codebasePostsAbi, name: "Posted" });

/**
 * Write a post (1..280 UTF-8 bytes) under this app. Anyone can post under
 * any appId and gas is the only cost, so rate limiting and moderation are
 * the app's job (hide-lists, "only wallets with a score", and so on).
 */
export function usePost(appId: Hex) {
  const kit = useKitContract("CodebasePosts");
  const { writeContractAsync, data: hash, isPending, error, reset } = useWriteContract();
  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({ hash });

  const post = useCallback(
    (content: string) => {
      if (!kit.available) return Promise.reject(new Error(kit.reason));
      const text = content.trim();
      if (!fitsOnchain(text)) return Promise.reject(new Error("A post is 1 to 280 bytes of text."));
      return writeContractAsync({
        address: kit.address,
        abi: codebasePostsAbi,
        functionName: "post",
        chainId: kit.chainId,
        args: [appId, text],
        ...(builderDataSuffix ? { dataSuffix: builderDataSuffix } : {}),
      });
    },
    [appId, kit, writeContractAsync],
  );

  if (!kit.available) {
    return { available: false as const, reason: kit.reason, post, hash: undefined, isPending: false, isConfirming: false, isConfirmed: false, error: null, reset };
  }
  return { available: true as const, reason: null, post, hash, isPending, isConfirming, isConfirmed, error, reset };
}

export interface FeedPost {
  postId: Hex;
  author: Address;
  content: string;
  /** Block timestamp, seconds. */
  at: number;
  txHash: Hex;
}

/** This app's posts from `Posted` logs, newest first. */
export function useFeed(appId: Hex, { limit = 50 }: { limit?: number } = {}) {
  const kit = useKitContract("CodebasePosts");
  const client = usePublicClient();

  const query = useQuery({
    queryKey: ["base-kit", "feed", kit.chainId, appId, limit],
    enabled: kit.available && Boolean(client),
    refetchInterval: 30_000,
    queryFn: async (): Promise<FeedPost[]> => {
      if (!kit.available || !client) return [];
      const logs = await fetchEventLogs({
        client, chainId: kit.chainId, address: kit.address, event: POSTED, args: { appId }, cacheKey: appId,
      });
      return logs
        .map((log) => ({
          postId: log.args.postId,
          author: log.args.author,
          content: log.args.content,
          at: Number(log.args.blockTimestamp),
          txHash: log.transactionHash,
        }))
        .reverse()
        .slice(0, limit);
    },
  });

  return {
    available: kit.available,
    reason: kit.available ? null : kit.reason,
    posts: query.data ?? [],
    isLoading: kit.available && query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}
