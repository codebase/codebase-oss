# base-kit client

ABIs, deterministic addresses and a tiny typed helper for the three shared
Codebase contracts on Base. This folder is the hand-off to the scaffold kit
(`web/scaffolding/scaffold-base`); a follow-up moves it there once
`addresses.json` carries `deployed: true`. Until then nothing in `web/` imports
it and generated apps keep their current behaviour.

| File | What |
|---|---|
| `abi/*.json` | ABI only (no bytecode), generated from `../out` by `../scripts/export-abi.mjs` |
| `abi/index.ts` | The same ABIs as `as const` exports so wagmi/viem infer argument and log types |
| `addresses.json` | `{ "84532": {…}, "8453": {…} }` with a `deployed` flag per chain; the addresses are the CREATE2 predictions from the deploy script and are identical on both chains |
| `index.ts` | `appIdFor`, `baseKitAddress`, `isBaseKitDeployed`, `postIdFor`, `fitsOnchain` |

Regenerate after any contract change: `forge build && node scripts/export-abi.mjs`
(from `contracts/base-kit`). `scripts/check.sh` fails if the ABIs are stale.

## Model

- Every write takes a `bytes32 appId` first. The scaffold derives it once:
  `const APP_ID = appIdFor(process.env.NEXT_PUBLIC_PROJECT_ID!)`.
- Nothing is ranked, listed or paginated on-chain. Feeds and leaderboards are
  built from logs: `getLogs` on the contract address, filtered by the indexed
  `appId` topic, from the block the kit was deployed at (store it next to the
  address when the founder deploys so clients never scan from genesis).
- The builder code travels unchanged. `lib/web3/config.ts` already passes
  `dataSuffix` to `createConfig`, so every `useWriteContract` call gets the
  ERC-8021 suffix appended; the contracts are tested to accept it.
- Gate every write on `isBaseKitDeployed(chainId)`: a transaction to an
  address with no code "succeeds" and burns gas while recording nothing.

## Scores (game recipe)

```ts
import { useWriteContract, useReadContract, usePublicClient, useChainId } from "wagmi";
import { parseAbiItem } from "viem";
import { codebaseScoresAbi, baseKitAddress, appIdFor } from "@/lib/onchain"; // this folder

const APP_ID = appIdFor(process.env.NEXT_PUBLIC_PROJECT_ID!);

function useSubmitScore() {
  const chainId = useChainId();
  const address = baseKitAddress(chainId, "CodebaseScores");
  const { writeContractAsync, ...rest } = useWriteContract();
  return {
    enabled: Boolean(address),
    submit: (score: number, meta: `0x${string}` = `0x${"0".repeat(64)}`) =>
      writeContractAsync({
        address: address!,
        abi: codebaseScoresAbi,
        functionName: "submit",
        args: [APP_ID, BigInt(score), meta],
        // dataSuffix comes from wagmiConfig; pass it here instead if you
        // build the config without it: dataSuffix: Attribution.toDataSuffix(...)
      }),
    ...rest,
  };
}
```

`submit` reverts with `ScoreNotHigher(current, submitted)` unless the score
beats the caller's stored best, so simulate (`useSimulateContract`) or read
`best(appId, player)` first and only enable "Save best onchain" when the local
best is higher:

```ts
const { data: onchainBest } = useReadContract({
  address, abi: codebaseScoresAbi, functionName: "best", args: [APP_ID, player],
});
```

Leaderboard: every successful `submit` is a new personal best, so the latest
`ScoreSubmitted` per player is their best. Reduce the logs:

```ts
const logs = await publicClient.getLogs({
  address,
  event: parseAbiItem(
    "event ScoreSubmitted(bytes32 indexed appId, address indexed player, uint64 score, bytes32 meta, uint64 blockTimestamp)",
  ),
  args: { appId: APP_ID },
  fromBlock: DEPLOY_BLOCK, // from addresses.json once deployed
  toBlock: "latest",
});
const bestByPlayer = new Map<`0x${string}`, { score: bigint; at: bigint }>();
for (const { args } of logs) {
  bestByPlayer.set(args.player!, { score: args.score!, at: args.blockTimestamp! });
}
const leaderboard = [...bestByPlayer].sort((a, b) => Number(b[1].score - a[1].score)).slice(0, 25);
```

For live updates: `useWatchContractEvent({ address, abi, eventName: "ScoreSubmitted", args: { appId } })`.

## Posts (social recipe)

```ts
writeContractAsync({
  address: baseKitAddress(chainId, "CodebasePosts")!,
  abi: codebasePostsAbi,
  functionName: "post",
  args: [APP_ID, content], // 1..280 UTF-8 bytes — check with fitsOnchain(content) first
});

writeContractAsync({
  address, abi: codebasePostsAbi, functionName: "react",
  args: [APP_ID, postId, 0 /* app-defined kind */],
});
```

Feed = `Posted` logs filtered by `appId`, newest first; reactions = `Reacted`
logs grouped by `postId` (the `Posted` log carries `postId` as its third topic):

```ts
const posted = await publicClient.getLogs({
  address, event: parseAbiItem("event Posted(bytes32 indexed appId, address indexed author, bytes32 indexed postId, string content, uint64 blockTimestamp)"),
  args: { appId: APP_ID }, fromBlock: DEPLOY_BLOCK,
});
const reacted = await publicClient.getLogs({
  address, event: parseAbiItem("event Reacted(bytes32 indexed appId, bytes32 indexed postId, address indexed reactor, uint8 kind, uint64 blockTimestamp)"),
  args: { appId: APP_ID }, fromBlock: DEPLOY_BLOCK,
});
```

What the contract does not do, so the app must: rate limiting (anyone can post
under any `appId`; gas is the only cost), moderation (hide-lists, "only wallets
with a score"), and existence checks on `react` (a reaction to an unknown
`postId` is a dangling log you never match).

## Tips (payments recipe)

```ts
import { parseEther } from "viem";

writeContractAsync({
  address: baseKitAddress(chainId, "CodebaseTips")!,
  abi: codebaseTipsAbi,
  functionName: "tip",
  args: [APP_ID, RECIPIENT, memo], // memo ≤ 280 bytes, may be empty
  value: parseEther(amount),
});
```

The full `value` is forwarded to `RECIPIENT` in the same transaction with all
remaining gas (smart-contract wallets and Safes can receive); the contract
holds nothing and takes no fee. Reverts: `ZeroValue`, `ZeroAddress`,
`SelfTarget`, `MemoTooLong`, `TransferFailed(to)`. Keep the recipient
validated with `isAddress` and the `NEXT_PUBLIC_TIP_RECIPIENT` warning the
recipe already requires.

"Recent supporters" and "total raised" are `Tipped` logs filtered by `appId`
(and by `to` for a single creator's page):

```ts
const tipped = await publicClient.getLogs({
  address, event: parseAbiItem("event Tipped(bytes32 indexed appId, address indexed from, address indexed to, uint256 amount, string memo, uint64 blockTimestamp)"),
  args: { appId: APP_ID, to: RECIPIENT }, fromBlock: DEPLOY_BLOCK,
});
const totalRaised = tipped.reduce((sum, { args }) => sum + args.amount!, 0n);
```

When `isBaseKitDeployed(chainId)` is false the payments recipe should fall
back to the plain `useSendTransaction({ to, value })` it uses today; the money
still moves, only the feed is missing.

## Reading logs efficiently

Public Base RPCs cap `eth_getLogs` ranges (commonly 10k blocks). Scan from the
deploy block in chunks and cache in memory or `localStorage` keyed by the last
block seen; the single indexed `appId` topic keeps each query small. The
Mint recipe is unchanged: it still deploys the user's own `CodebaseCollection`.
