import type { AbiEvent, Address, GetLogsReturnType, PublicClient } from "viem";

import addresses from "./kit/addresses.json";

/**
 * Event log reads for the base-kit feeds and leaderboards.
 *
 * Nothing is listed or ranked onchain; feeds and leaderboards are built from
 * logs. Public Base RPCs cap `eth_getLogs` ranges (commonly 10k blocks), so a
 * read scans from the kit's deploy block in chunks and keeps what it found in
 * memory: the next read for the same key only scans the blocks that arrived
 * since. The founder records `deployBlock` in addresses.json when deploying;
 * until then a read covers the most recent LOOKBACK_BLOCKS so it stays cheap.
 */
export const LOGS_CHUNK = 10_000n;
/** ~4.6 days of Base blocks (2 s each): the window used when no deploy block is recorded. */
export const LOOKBACK_BLOCKS = 200_000n;

type ChainEntry = { deployBlock?: number | string };
const ENTRIES = addresses as unknown as Record<string, ChainEntry>;

/** The first block worth scanning on `chainId`, relative to `latest`. */
export function scanStartBlock(chainId: number, latest: bigint): bigint {
  const recorded = ENTRIES[String(chainId)]?.deployBlock;
  if (recorded !== undefined && recorded !== null && recorded !== "") return BigInt(recorded);
  return latest > LOOKBACK_BLOCKS ? latest - LOOKBACK_BLOCKS : 0n;
}

interface CacheEntry {
  toBlock: bigint;
  logs: GetLogsReturnType<AbiEvent, [AbiEvent], true>;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<CacheEntry["logs"]>>();

export interface FetchLogsParams<TEvent extends AbiEvent> {
  client: PublicClient;
  chainId: number;
  address: Address;
  event: TEvent;
  /** Indexed argument filter, e.g. `{ appId }`. */
  args: Record<string, unknown>;
  /** Distinguishes filters that share an event; include every arg value. */
  cacheKey: string;
}

/**
 * All logs of `event` at `address` matching `args`, oldest first, from the
 * scan start block to `latest`. Repeated calls with the same `cacheKey` only
 * fetch new blocks. Concurrent calls share one request.
 */
export async function fetchEventLogs<TEvent extends AbiEvent>({
  client, chainId, address, event, args, cacheKey,
}: FetchLogsParams<TEvent>): Promise<GetLogsReturnType<TEvent, [TEvent], true>> {
  const key = `${chainId}:${address.toLowerCase()}:${event.name}:${cacheKey}`;
  const pending = inFlight.get(key);
  if (pending) return pending as unknown as Promise<GetLogsReturnType<TEvent, [TEvent], true>>;

  const run = (async () => {
    const latest = await client.getBlockNumber();
    const cached = cache.get(key);
    let from = cached ? cached.toBlock + 1n : scanStartBlock(chainId, latest);
    const found: CacheEntry["logs"] = cached ? [...cached.logs] : [];
    while (from <= latest) {
      const to = from + LOGS_CHUNK - 1n < latest ? from + LOGS_CHUNK - 1n : latest;
      const logs = await client.getLogs({
        address,
        event,
        args: args as never,
        fromBlock: from,
        toBlock: to,
        strict: true,
      });
      found.push(...(logs as unknown as CacheEntry["logs"]));
      from = to + 1n;
    }
    cache.set(key, { toBlock: latest, logs: found });
    return found;
  })();

  inFlight.set(key, run);
  try {
    return (await run) as unknown as GetLogsReturnType<TEvent, [TEvent], true>;
  } finally {
    inFlight.delete(key);
  }
}

/** Forget cached logs (tests, or after a chain switch in dev). */
export function clearLogCache() {
  cache.clear();
}
