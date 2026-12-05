"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePublicClient, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { getAbiItem, isAddress, type Address, type Hex } from "viem";

import { builderDataSuffix } from "@/lib/web3/config";
import { useKitContract } from "./index";
import { codebaseTipsAbi, fitsOnchain } from "./kit";
import { fetchEventLogs } from "./logs";

const TIPPED = getAbiItem({ abi: codebaseTipsAbi, name: "Tipped" });

/**
 * Tip through `CodebaseTips`: the full value is forwarded to `to` in the
 * same transaction (no fee, no custody) and a `Tipped` log makes the
 * supporters list real. While the kit is unavailable the payments recipe
 * falls back to `useSendTransaction({ to, value })`: the money still moves,
 * only the public feed is missing.
 */
export function useTip(appId: Hex) {
  const kit = useKitContract("CodebaseTips");
  const { writeContractAsync, data: hash, isPending, error, reset } = useWriteContract();
  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({ hash });

  const tip = useCallback(
    ({ to, value, memo = "" }: { to: Address; value: bigint; memo?: string }) => {
      if (!kit.available) return Promise.reject(new Error(kit.reason));
      if (!isAddress(to)) return Promise.reject(new Error("The recipient is not a valid address."));
      if (value <= 0n) return Promise.reject(new Error("A tip must be more than zero."));
      const note = memo.trim();
      if (!fitsOnchain(note, { allowEmpty: true })) return Promise.reject(new Error("A memo is at most 280 bytes."));
      return writeContractAsync({
        address: kit.address,
        abi: codebaseTipsAbi,
        functionName: "tip",
        chainId: kit.chainId,
        args: [appId, to, note],
        value,
        ...(builderDataSuffix ? { dataSuffix: builderDataSuffix } : {}),
      });
    },
    [appId, kit, writeContractAsync],
  );

  if (!kit.available) {
    return { available: false as const, reason: kit.reason, tip, hash: undefined, isPending: false, isConfirming: false, isConfirmed: false, error: null, reset };
  }
  return { available: true as const, reason: null, tip, hash, isPending, isConfirming, isConfirmed, error, reset };
}

export interface Supporter {
  from: Address;
  to: Address;
  amount: bigint;
  memo: string;
  /** Block timestamp, seconds. */
  at: number;
  txHash: Hex;
}

/**
 * Recent supporters and the total raised from `Tipped` logs, newest first;
 * pass `to` for one creator's page, omit it for the whole app.
 */
export function useSupporters(appId: Hex, { to, limit = 50 }: { to?: Address; limit?: number } = {}) {
  const kit = useKitContract("CodebaseTips");
  const client = usePublicClient();

  const query = useQuery({
    queryKey: ["base-kit", "supporters", kit.chainId, appId, to ?? null, limit],
    enabled: kit.available && Boolean(client),
    refetchInterval: 30_000,
    queryFn: async (): Promise<{ supporters: Supporter[]; totalRaised: bigint }> => {
      if (!kit.available || !client) return { supporters: [], totalRaised: 0n };
      const logs = await fetchEventLogs({
        client, chainId: kit.chainId, address: kit.address, event: TIPPED,
        args: to ? { appId, to } : { appId }, cacheKey: `${appId}:${to ?? "*"}`,
      });
      const all = logs.map((log) => ({
        from: log.args.from,
        to: log.args.to,
        amount: log.args.amount,
        memo: log.args.memo,
        at: Number(log.args.blockTimestamp),
        txHash: log.transactionHash,
      }));
      return {
        supporters: all.slice().reverse().slice(0, limit),
        totalRaised: all.reduce((sum, entry) => sum + entry.amount, 0n),
      };
    },
  });

  return {
    available: kit.available,
    reason: kit.available ? null : kit.reason,
    supporters: query.data?.supporters ?? [],
    totalRaised: query.data?.totalRaised ?? 0n,
    isLoading: kit.available && query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}
