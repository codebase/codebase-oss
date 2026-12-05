# base-kit — shared onchain backbone for Codebase Base apps

Three small, immutable, ownerless, event-first contracts that every app built
with `scaffold-base` shares. One deployment serves all apps: each write is
namespaced by `bytes32 appId` (the project id hashed client-side), and clients
build feeds and leaderboards from logs (`getLogs`) instead of sample data.

| Contract | Write | Event | Storage |
|---|---|---|---|
| `CodebaseScores` | `submit(appId, uint64 score, bytes32 meta)` — reverts unless strictly higher than the caller's stored best | `ScoreSubmitted(appId*, player*, score, meta, blockTimestamp)` | best score per `(appId, player)`: one SSTORE |
| `CodebasePosts` | `post(appId, string content)` (1..280 bytes) → `postId`; `react(appId, postId, uint8 kind)` | `Posted(appId*, author*, postId*, content, blockTimestamp)`, `Reacted(appId*, postId*, reactor*, kind, blockTimestamp)` | per-app post counter only |
| `CodebaseTips` | `tip(appId, address payable to, string memo)` payable — forwards the full value, no fee, no custody | `Tipped(appId*, from*, to*, amount, memo, blockTimestamp)` | none (transient reentrancy lock) |

`*` = indexed. No proxies, no admin keys, no pausability, no `receive`. The only
OpenZeppelin dependency is `ReentrancyGuardTransient` on Tips. Every function
tolerates the ERC-8021 builder-attribution suffix wagmi appends to calldata
(`test/AttributionSuffix.t.sol`). Status lives in
`docs/audits/base-direction-2026-10-03.md` (item 2).

Deployment is a **founder action** (wallet, gas). Nothing in this repo sends a
transaction; the commands below are for the founder's shell.

## Layout

```
contracts/base-kit/
  src/                 CodebaseScores.sol, CodebasePosts.sol, CodebaseTips.sol
  test/                unit + fuzz + reentrancy + attribution-suffix + deploy-script tests
  script/              DeployBaseKit.s.sol (CREATE2, fixed salt, idempotent)
  scripts/check.sh     local gate: fmt, build (warnings denied), test, snapshot, ABI drift
  scripts/export-abi.mjs  out/*.json → client/abi/*.json + client/abi/index.ts
  scripts/sync-scaffold-client.mjs  client/ → web/scaffolding/scaffold-base/lib/onchain/kit (the copy generated apps ship)
  client/              ABIs, addresses.json, typed helpers, usage README (source of the scaffold copy)
  .gas-snapshot        per-test gas baseline checked by `forge snapshot --check`
  lib/                 forge-std v1.11.0, openzeppelin-contracts v5.5.0 (git submodules)
```

Toolchain: Foundry (tested with forge 1.5.1-stable), solc 0.8.30, EVM `cancun`
(Base supports EIP-1153 transient storage), optimizer 10 000 runs,
`bytecode_hash = "none"` so the CREATE2 addresses depend only on sources and
settings. Node 22 for `scripts/export-abi.mjs`.

## Local

```bash
cd contracts/base-kit
git submodule update --init --recursive -- lib/forge-std lib/openzeppelin-contracts   # or: make deps
forge build
forge test -vv
forge coverage --no-match-coverage "(test|script)"   # 100% lines/statements/branches on src/
scripts/check.sh                                     # the full gate
```

`scripts/check.sh` runs `forge fmt --check`, `forge build --deny warnings`,
`forge test`, `forge snapshot --check` and `node scripts/export-abi.mjs --check`.
`.gas-snapshot` is the committed per-test gas baseline; when a gas change is
intended, refresh it with `forge snapshot` (or `UPDATE_SNAPSHOT=1 scripts/check.sh`)
and commit the diff.

Gas (from `forge test --gas-report`, 21k intrinsic included): first `submit`
≈ 47.1k, later improvements ≈ 24.5k–30k; first `post` ≈ 48.2k (280-byte post
≈ 54.7k); `react` ≈ 24.8k; `tip` to an EOA ≈ 45.7k.

## Deterministic addresses

`script/DeployBaseKit.s.sol` deploys through the canonical CREATE2 factory
(`0x4e59b44847b379578588920cA78FbF26c0B4956C`, present on Base and Base Sepolia)
with `SALT = keccak256("codebase.base-kit.v1")`, so the addresses are the same
on both chains and do not depend on the deployer wallet. Dry run — no RPC, no
key, no transaction:

```
$ forge script script/DeployBaseKit.s.sol:DeployBaseKit
Script ran successfully.
Gas used: 818245

== Logs ==
  chain id          31337
  salt              0x75416200b043013aaa3fd9493071dae17daf007815ab6cacbcfadf1d3ec5af7c
  CodebaseScores    0xaeC668797F83d5e4594e929219be823674847008
  CodebasePosts     0x106aF02b289DC3072F5E6eF2589BB85876D04602
  CodebaseTips      0x9E3A6CDb4B4F89D1c4B3Dc293eB17961840C7dE5
```

These are the values in `client/addresses.json` (with `deployed: false`). Any
change to `src/` or to the compiler settings moves them; re-run the dry run and
update `addresses.json` in the same commit. `test/DeployBaseKit.t.sol` checks
the prediction matches the deployment and that the addresses are chain-independent.

## Founder: deploy

Env vars (export them or put them in `contracts/base-kit/.env`, which is
gitignored; see `.env.example`). `DEPLOYER_PRIVATE_KEY` is never committed —
for mainnet prefer `cast wallet import codebase-deployer --interactive` and
replace `--private-key $DEPLOYER_PRIVATE_KEY` with `--account codebase-deployer`.

| Var | Purpose |
|---|---|
| `DEPLOYER_PRIVATE_KEY` | Any funded wallet; it does not end up with any role, the contracts are ownerless |
| `BASESCAN_API_KEY` | Source verification (`--verify`) |
| `BASE_SEPOLIA_RPC` | e.g. `https://sepolia.base.org` or a provider URL |
| `BASE_RPC` | e.g. `https://mainnet.base.org` or a provider URL |

Cost: ~0.82M gas total for the three contracts; on Base that is well under a
cent at typical fees.

1. Simulate against the live chain (still no transaction):

   ```bash
   cd contracts/base-kit
   forge script script/DeployBaseKit.s.sol:DeployBaseKit \
     --rpc-url $BASE_SEPOLIA_RPC --private-key $DEPLOYER_PRIVATE_KEY
   ```

   The printed addresses must equal the dry run above.

2. Broadcast and verify on Base Sepolia (84532):

   ```bash
   forge script script/DeployBaseKit.s.sol:DeployBaseKit \
     --rpc-url $BASE_SEPOLIA_RPC --private-key $DEPLOYER_PRIVATE_KEY \
     --broadcast --verify --etherscan-api-key $BASESCAN_API_KEY --chain 84532
   ```

   (`make deploy-sepolia` runs exactly this.) The script is idempotent: a
   contract already at its address is skipped, so re-running after a partial
   broadcast is safe.

3. Smoke-test from a throwaway wallet (`cast send <CodebaseScores> "submit(bytes32,uint64,bytes32)" …`),
   then repeat step 2 with `--rpc-url $BASE_RPC … --chain 8453` (`make deploy-mainnet`).

4. Record the result in `client/addresses.json`: set `deployed: true` for the
   chain and add `deployBlock` (clients scan logs from it; until then they
   scan the most recent 200k blocks). The `broadcast/` run JSON is gitignored;
   the addresses and block are what gets committed. Then run
   `node scripts/sync-scaffold-client.mjs` so scaffold-base ships the same
   file (`web/backend/tests/baseKitScaffoldSync.test.ts` fails while it is stale).

Verification: if `--verify` races the explorer indexer, re-run with
`forge verify-contract <address> src/CodebaseScores.sol:CodebaseScores --chain 84532 --etherscan-api-key $BASESCAN_API_KEY`
(same for the other two; no constructor args).

## Design notes

- **Scores revert on non-improvement** rather than silently accepting. The
  wallet's simulation then shows the failure before signing, and the event
  stream contains only personal bests, so "latest `ScoreSubmitted` per player"
  is the leaderboard without any on-chain ranking. Scores are self-reported;
  anti-cheat belongs in the app.
- **Posts store only a counter.** `postId = keccak256(abi.encode(appId, author, block.number, seq))`
  is unique even for two posts by one author in one block and is emitted as a
  topic, so `react` needs no per-post storage. Rate limiting, moderation and
  reaction validity are client concerns — anyone can post under any `appId`.
- **Tips use `call` with all gas, not `transfer`**, so Safes and smart wallets
  can receive; a rejecting recipient reverts the whole tip (`TransferFailed`).
  The transient reentrancy guard costs ~100 gas and stops a recipient from
  re-entering `tip` mid-forward. There is no `receive`/`fallback`, so the
  contract can never hold ETH, and `to == address(this)` is rejected explicitly.
- **Attribution.** wagmi's `dataSuffix` appends the ERC-8021 suffix to calldata;
  Solidity's ABI decoder ignores trailing bytes, and the test suite pins that
  for every selector with both a well-formed suffix and fuzzed trailing bytes.
