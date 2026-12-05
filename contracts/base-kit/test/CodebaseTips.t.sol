// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { ReentrancyGuardTransient } from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import { CodebaseTips } from "../src/CodebaseTips.sol";

/// Recipient that tries to re-enter `tip` while receiving a tip. It swallows
/// the failure so the outer forward still succeeds and we can observe exactly
/// what the inner call reverted with.
contract ReenteringRecipient {
    CodebaseTips public tips;
    bytes public reentryRevert;
    bool public reentrySucceeded;

    constructor(CodebaseTips tips_) {
        tips = tips_;
    }

    receive() external payable {
        (bool ok, bytes memory data) = address(tips).call{ value: msg.value }(
            abi.encodeCall(CodebaseTips.tip, (bytes32(0), payable(this), "again"))
        );
        reentrySucceeded = ok;
        reentryRevert = data;
    }
}

/// Recipient that refuses ETH.
contract RejectingRecipient {
    receive() external payable {
        revert("nope");
    }
}

/// Recipient whose `receive` needs more than the 2300-gas `transfer` stipend.
contract GasHungryRecipient {
    uint256 public writes;

    receive() external payable {
        writes += 1; // an SSTORE: impossible under `transfer`, fine under `call`.
    }
}

contract CodebaseTipsTest is Test {
    CodebaseTips internal tips;

    bytes32 internal constant APP = keccak256("app-1");
    address internal alice = makeAddr("alice");
    address payable internal creator = payable(makeAddr("creator"));

    event Tipped(
        bytes32 indexed appId,
        address indexed from,
        address indexed to,
        uint256 amount,
        string memo,
        uint64 blockTimestamp
    );

    function setUp() public {
        tips = new CodebaseTips();
        vm.warp(1_700_000_000);
        vm.deal(alice, 100 ether);
    }

    function test_tipForwardsFullValueAndEmits() public {
        vm.expectEmit(address(tips));
        emit Tipped(APP, alice, creator, 1 ether, "thanks!", uint64(block.timestamp));
        vm.prank(alice);
        tips.tip{ value: 1 ether }(APP, creator, "thanks!");

        assertEq(creator.balance, 1 ether);
        assertEq(address(tips).balance, 0, "contract must never hold ETH");
        assertEq(alice.balance, 99 ether);
    }

    function test_emptyMemoIsFine() public {
        vm.prank(alice);
        tips.tip{ value: 1 wei }(APP, creator, "");
        assertEq(creator.balance, 1 wei);
    }

    function test_zeroValueReverts() public {
        vm.expectRevert(CodebaseTips.ZeroValue.selector);
        vm.prank(alice);
        tips.tip(APP, creator, "free?");
    }

    function test_zeroAddressReverts() public {
        vm.expectRevert(CodebaseTips.ZeroAddress.selector);
        vm.prank(alice);
        tips.tip{ value: 1 ether }(APP, payable(address(0)), "burn");
    }

    function test_selfTargetReverts() public {
        vm.expectRevert(CodebaseTips.SelfTarget.selector);
        vm.prank(alice);
        tips.tip{ value: 1 ether }(APP, payable(address(tips)), "keep it");
        assertEq(address(tips).balance, 0);
    }

    function test_memoOver280BytesReverts() public {
        bytes memory memo = new bytes(281);
        vm.expectRevert(abi.encodeWithSelector(CodebaseTips.MemoTooLong.selector, 281));
        vm.prank(alice);
        tips.tip{ value: 1 ether }(APP, creator, string(memo));
    }

    function test_memoOfExactly280BytesIsAccepted() public {
        bytes memory memo = new bytes(280);
        vm.prank(alice);
        tips.tip{ value: 1 ether }(APP, creator, string(memo));
        assertEq(creator.balance, 1 ether);
    }

    function test_rejectingRecipientReverts() public {
        RejectingRecipient rejecting = new RejectingRecipient();
        vm.expectRevert(abi.encodeWithSelector(CodebaseTips.TransferFailed.selector, address(rejecting)));
        vm.prank(alice);
        tips.tip{ value: 1 ether }(APP, payable(address(rejecting)), "x");
        assertEq(alice.balance, 100 ether, "value must be refunded by the revert");
    }

    function test_forwardsEnoughGasForContractRecipients() public {
        GasHungryRecipient hungry = new GasHungryRecipient();
        vm.prank(alice);
        tips.tip{ value: 1 ether }(APP, payable(address(hungry)), "safe-ish");
        assertEq(address(hungry).balance, 1 ether);
        assertEq(hungry.writes(), 1);
    }

    function test_contractHasNoReceiveOrFallback() public {
        vm.prank(alice);
        (bool ok,) = address(tips).call{ value: 1 ether }("");
        assertFalse(ok, "plain transfers must be rejected");
        (ok,) = address(tips).call{ value: 1 ether }(hex"deadbeef");
        assertFalse(ok, "unknown selectors must be rejected");
        assertEq(address(tips).balance, 0);
    }

    function test_reentrantTipIsBlocked() public {
        ReenteringRecipient attacker = new ReenteringRecipient(tips);

        vm.expectEmit(address(tips));
        emit Tipped(APP, alice, address(attacker), 1 ether, "hi", uint64(block.timestamp));
        vm.prank(alice);
        tips.tip{ value: 1 ether }(APP, payable(address(attacker)), "hi");

        assertFalse(attacker.reentrySucceeded(), "re-entry must fail");
        assertEq(
            attacker.reentryRevert(),
            abi.encodeWithSelector(ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector)
        );
        // Exactly one tip's worth of value moved; nothing is stuck in the forwarder.
        assertEq(address(attacker).balance, 1 ether);
        assertEq(address(tips).balance, 0);
    }

    function testFuzz_forwardsExactValue(bytes32 appId, address payable to, uint96 amount, bytes calldata rawMemo)
        public
    {
        amount = uint96(bound(amount, 1, 100 ether));
        vm.assume(rawMemo.length <= 280);
        vm.assume(to != address(0) && to != address(tips) && to != alice);
        // Precompiles and the cheatcode address do not behave like plain accounts.
        vm.assume(uint160(address(to)) > 0xff && to != address(vm));
        vm.assume(to.code.length == 0);

        uint256 toBefore = to.balance;
        vm.prank(alice);
        tips.tip{ value: amount }(appId, to, string(rawMemo));

        assertEq(to.balance, toBefore + amount);
        assertEq(alice.balance, 100 ether - amount);
        assertEq(address(tips).balance, 0);
    }

    function testFuzz_zeroValueAlwaysReverts(bytes32 appId, address payable to) public {
        vm.expectRevert(CodebaseTips.ZeroValue.selector);
        vm.prank(alice);
        tips.tip(appId, to, "");
    }
}
