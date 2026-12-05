// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { CodebaseScores } from "../src/CodebaseScores.sol";

contract CodebaseScoresTest is Test {
    CodebaseScores internal scores;

    bytes32 internal constant APP = keccak256("app-1");
    bytes32 internal constant OTHER_APP = keccak256("app-2");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    event ScoreSubmitted(
        bytes32 indexed appId, address indexed player, uint64 score, bytes32 meta, uint64 blockTimestamp
    );

    function setUp() public {
        scores = new CodebaseScores();
        vm.warp(1_700_000_000);
    }

    function test_submitStoresBestAndEmits() public {
        vm.expectEmit(address(scores));
        emit ScoreSubmitted(APP, alice, 100, keccak256("lvl1"), uint64(block.timestamp));
        vm.prank(alice);
        scores.submit(APP, 100, keccak256("lvl1"));
        assertEq(scores.best(APP, alice), 100);
    }

    function test_higherScoreOverwrites() public {
        vm.startPrank(alice);
        scores.submit(APP, 100, 0);
        scores.submit(APP, 250, 0);
        vm.stopPrank();
        assertEq(scores.best(APP, alice), 250);
    }

    function test_lowerScoreReverts() public {
        vm.startPrank(alice);
        scores.submit(APP, 100, 0);
        vm.expectRevert(abi.encodeWithSelector(CodebaseScores.ScoreNotHigher.selector, 100, 99));
        scores.submit(APP, 99, 0);
        vm.stopPrank();
        assertEq(scores.best(APP, alice), 100);
    }

    function test_equalScoreReverts() public {
        vm.startPrank(alice);
        scores.submit(APP, 100, 0);
        vm.expectRevert(abi.encodeWithSelector(CodebaseScores.ScoreNotHigher.selector, 100, 100));
        scores.submit(APP, 100, 0);
        vm.stopPrank();
    }

    function test_zeroScoreOnFreshPlayerReverts() public {
        vm.expectRevert(abi.encodeWithSelector(CodebaseScores.ScoreNotHigher.selector, 0, 0));
        vm.prank(alice);
        scores.submit(APP, 0, 0);
    }

    function test_appsAndPlayersAreIsolated() public {
        vm.prank(alice);
        scores.submit(APP, 100, 0);
        vm.prank(bob);
        scores.submit(APP, 7, 0);
        vm.prank(alice);
        scores.submit(OTHER_APP, 3, 0);

        assertEq(scores.best(APP, alice), 100);
        assertEq(scores.best(APP, bob), 7);
        assertEq(scores.best(OTHER_APP, alice), 3);
        assertEq(scores.best(OTHER_APP, bob), 0);
    }

    function test_bestIsZeroByDefault() public view {
        assertEq(scores.best(APP, alice), 0);
    }

    /// Monotonicity: after any sequence of attempts, the stored best is the
    /// maximum of the successful submissions and never decreases.
    function testFuzz_bestIsMonotonic(uint64[] calldata attempts) public {
        vm.assume(attempts.length <= 32);
        uint64 expected = 0;
        vm.startPrank(alice);
        for (uint256 i = 0; i < attempts.length; i++) {
            uint64 before = scores.best(APP, alice);
            if (attempts[i] > expected) {
                scores.submit(APP, attempts[i], bytes32(i));
                expected = attempts[i];
            } else {
                vm.expectRevert(abi.encodeWithSelector(CodebaseScores.ScoreNotHigher.selector, expected, attempts[i]));
                scores.submit(APP, attempts[i], bytes32(i));
            }
            assertGe(scores.best(APP, alice), before, "best decreased");
        }
        vm.stopPrank();
        assertEq(scores.best(APP, alice), expected);
    }

    function testFuzz_firstPositiveSubmitAlwaysStores(bytes32 appId, address player, uint64 score, bytes32 meta)
        public
    {
        vm.assume(score > 0);
        vm.prank(player);
        scores.submit(appId, score, meta);
        assertEq(scores.best(appId, player), score);
    }

    function test_submitUsesOneStorageSlotPerPlayer() public {
        vm.prank(alice);
        vm.record();
        scores.submit(APP, 42, 0);
        (, bytes32[] memory writes) = vm.accesses(address(scores));
        assertEq(writes.length, 1, "expected exactly one SSTORE");
    }
}
