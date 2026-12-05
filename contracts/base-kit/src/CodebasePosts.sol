// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title CodebasePosts
 * @notice Shared, per-app message log for Base apps built with Codebase: GM
 *         walls, guestbooks, kudos, pledges, polls.
 *
 * One deployment serves every generated app; every write is namespaced by
 * `appId` (the app's project id hashed client-side).
 *
 * Event-first: posts and reactions live only in logs. The sole storage is a
 * per-app post counter, which makes `postId` unique even when the same author
 * posts twice in one block. Clients build the feed from `Posted` logs filtered
 * by `appId` (`getLogs`) and attach `Reacted` logs by `postId`.
 *
 * Deliberately NOT here:
 *  - Rate limiting or spam control: anyone can post under any `appId`. Gas is
 *    the only cost. Apps that need moderation filter client-side (allowlists,
 *    hide-lists, "only wallets that submitted a score").
 *  - Existence checks on `react`: a reaction to an unknown `postId` is a
 *    dangling log that clients simply never match. Storing per-post state to
 *    reject it would cost every poster ~20k gas for nothing.
 *  - Content rules beyond a 280-byte cap, which keeps logs bounded and cheap.
 *
 * Immutable, ownerless, no admin keys, no pausability, no ETH handling.
 * Calldata may carry a trailing ERC-8021 attribution suffix; the ABI decoder
 * ignores bytes after the encoded arguments.
 */
contract CodebasePosts {
    /// @notice Max UTF-8 bytes of `content` (280 bytes, not characters).
    uint256 public constant MAX_CONTENT_BYTES = 280;

    /// @notice A new post under `appId`. `postId` is the handle for reactions.
    event Posted(
        bytes32 indexed appId, address indexed author, bytes32 indexed postId, string content, uint64 blockTimestamp
    );

    /// @notice A reaction to `postId`; `kind` is app-defined (0 = like, …).
    event Reacted(
        bytes32 indexed appId, bytes32 indexed postId, address indexed reactor, uint8 kind, uint64 blockTimestamp
    );

    error EmptyContent();
    error ContentTooLong(uint256 length);

    /// @notice Number of posts made under each `appId`.
    mapping(bytes32 appId => uint256 count) public postCount;

    /// @notice Publish `content` (1..280 bytes) under `appId`.
    /// @return postId `keccak256(abi.encode(appId, author, block.number, seq))`
    ///         where `seq` is the app's post index before this post.
    function post(bytes32 appId, string calldata content) external returns (bytes32 postId) {
        uint256 length = bytes(content).length;
        if (length == 0) revert EmptyContent();
        if (length > MAX_CONTENT_BYTES) revert ContentTooLong(length);

        uint256 seq = postCount[appId];
        postCount[appId] = seq + 1;
        postId = computePostId(appId, msg.sender, block.number, seq);
        emit Posted(appId, msg.sender, postId, content, uint64(block.timestamp));
    }

    /// @notice React to `postId` under `appId` with an app-defined `kind`.
    function react(bytes32 appId, bytes32 postId, uint8 kind) external {
        emit Reacted(appId, postId, msg.sender, kind, uint64(block.timestamp));
    }

    /// @notice The `postId` a `Posted` log carries, recomputable off-chain from
    ///         the log's `appId`, `author`, `blockNumber` and the app's sequence.
    function computePostId(bytes32 appId, address author, uint256 blockNumber, uint256 seq)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(appId, author, blockNumber, seq));
    }
}
