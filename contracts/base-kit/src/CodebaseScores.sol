// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title CodebaseScores
 * @notice Shared, per-app best-score registry for Base apps built with Codebase.
 *
 * One deployment serves every generated app: each write is namespaced by
 * `appId` (the app's project id hashed client-side), so an app can only ever
 * read or write under its own key and nothing here knows about "apps".
 *
 * Event-first by design. The only storage is the caller's best score per app
 * (one SSTORE for a new best); there is no ranking onchain. Clients build the
 * leaderboard from `ScoreSubmitted` logs filtered by `appId` (`getLogs`): since
 * a submission only succeeds when it beats the stored best, the latest event
 * per player is that player's best.
 *
 * Safe-by-construction: immutable, ownerless, no admin keys, no pausability,
 * no external calls, no ETH handling. Nothing a deployer or Codebase can change
 * later. Scores are self-reported by the wallet that signs the transaction;
 * anti-cheat is the app's problem, not the chain's.
 *
 * Calldata may carry a trailing ERC-8021 builder-attribution suffix; the ABI
 * decoder ignores bytes after the encoded arguments, so every function here
 * accepts it unchanged.
 */
contract CodebaseScores {
    /// @notice A new personal best for `player` under `appId`.
    /// @param meta App-defined 32 bytes (level, seed, mode hash); opaque here.
    event ScoreSubmitted(
        bytes32 indexed appId, address indexed player, uint64 score, bytes32 meta, uint64 blockTimestamp
    );

    /// @dev The submitted score does not beat the stored best.
    error ScoreNotHigher(uint64 current, uint64 submitted);

    mapping(bytes32 appId => mapping(address player => uint64 score)) private _best;

    /// @notice Record `score` as the caller's best for `appId`. Reverts unless it
    ///         is strictly higher than the stored best, so a lower or equal score
    ///         never overwrites a higher one.
    function submit(bytes32 appId, uint64 score, bytes32 meta) external {
        uint64 current = _best[appId][msg.sender];
        if (score <= current) revert ScoreNotHigher(current, score);
        _best[appId][msg.sender] = score;
        emit ScoreSubmitted(appId, msg.sender, score, meta, uint64(block.timestamp));
    }

    /// @notice The best score `player` has submitted under `appId` (0 if none).
    function best(bytes32 appId, address player) external view returns (uint64) {
        return _best[appId][player];
    }
}
