// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { ReentrancyGuardTransient } from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/**
 * @title CodebaseTips
 * @notice Shared, attributable ETH forwarder for Base apps built with Codebase:
 *         tips, donations, pay-what-you-want, crowdfund pledges.
 *
 * Why a contract at all when ETH can move wallet to wallet? Because a plain
 * transfer has no `appId`, no memo and no indexable event, so an app cannot show
 * a real "recent supporters" feed or a total raised. `tip` forwards the full
 * value in the same transaction and emits `Tipped`, which clients read with
 * `getLogs` filtered by `appId` (and `to` for a creator's own page).
 *
 * No fee, no custody: the contract never holds ETH. It has no `receive` or
 * `fallback`, forwards `msg.value` with a plain `call` carrying all remaining
 * gas (not `transfer`'s 2300 stipend, so smart-contract wallets and Safes can
 * receive), reverts if the recipient rejects, and is `nonReentrant` so a
 * recipient cannot re-enter `tip` during the forward. The guard uses transient
 * storage (EIP-1153), which Base supports and which costs ~100 gas instead of
 * two SSTOREs.
 *
 * Immutable, ownerless, no admin keys, no pausability. Calldata may carry a
 * trailing ERC-8021 builder-attribution suffix; the ABI decoder ignores bytes
 * after the encoded arguments, so the suffix rides along untouched.
 */
contract CodebaseTips is ReentrancyGuardTransient {
    /// @notice Max UTF-8 bytes of `memo` (280 bytes, not characters).
    uint256 public constant MAX_MEMO_BYTES = 280;

    /// @notice `from` sent `amount` wei to `to` under `appId`, with `memo`.
    event Tipped(
        bytes32 indexed appId,
        address indexed from,
        address indexed to,
        uint256 amount,
        string memo,
        uint64 blockTimestamp
    );

    error ZeroValue();
    error ZeroAddress();
    error SelfTarget();
    error MemoTooLong(uint256 length);
    error TransferFailed(address to);

    /// @notice Forward `msg.value` to `to` and record the tip under `appId`.
    function tip(bytes32 appId, address payable to, string calldata memo) external payable nonReentrant {
        if (msg.value == 0) revert ZeroValue();
        if (to == address(0)) revert ZeroAddress();
        if (to == address(this)) revert SelfTarget();
        uint256 memoLength = bytes(memo).length;
        if (memoLength > MAX_MEMO_BYTES) revert MemoTooLong(memoLength);

        (bool ok,) = to.call{ value: msg.value }("");
        if (!ok) revert TransferFailed(to);

        emit Tipped(appId, msg.sender, to, msg.value, memo, uint64(block.timestamp));
    }
}
