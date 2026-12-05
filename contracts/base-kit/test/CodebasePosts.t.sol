// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { CodebasePosts } from "../src/CodebasePosts.sol";

contract CodebasePostsTest is Test {
    CodebasePosts internal posts;

    bytes32 internal constant APP = keccak256("app-1");
    bytes32 internal constant OTHER_APP = keccak256("app-2");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    event Posted(
        bytes32 indexed appId, address indexed author, bytes32 indexed postId, string content, uint64 blockTimestamp
    );
    event Reacted(
        bytes32 indexed appId, bytes32 indexed postId, address indexed reactor, uint8 kind, uint64 blockTimestamp
    );

    function setUp() public {
        posts = new CodebasePosts();
        vm.warp(1_700_000_000);
        vm.roll(1000);
    }

    function test_postEmitsAndIncrementsCounter() public {
        bytes32 expectedId = keccak256(abi.encode(APP, alice, block.number, uint256(0)));
        vm.expectEmit(address(posts));
        emit Posted(APP, alice, expectedId, "gm", uint64(block.timestamp));
        vm.prank(alice);
        bytes32 postId = posts.post(APP, "gm");
        assertEq(postId, expectedId);
        assertEq(posts.postCount(APP), 1);
        assertEq(posts.postCount(OTHER_APP), 0);
    }

    function test_postIdsAreUniqueWithinABlock() public {
        vm.startPrank(alice);
        bytes32 first = posts.post(APP, "gm");
        bytes32 second = posts.post(APP, "gm");
        vm.stopPrank();
        assertTrue(first != second);
        assertEq(posts.postCount(APP), 2);
    }

    function test_postIdMatchesComputePostId() public {
        vm.prank(bob);
        bytes32 postId = posts.post(APP, "hello");
        assertEq(postId, posts.computePostId(APP, bob, block.number, 0));
    }

    function test_countersAreIsolatedPerApp() public {
        vm.startPrank(alice);
        posts.post(APP, "a");
        posts.post(OTHER_APP, "b");
        posts.post(APP, "c");
        vm.stopPrank();
        assertEq(posts.postCount(APP), 2);
        assertEq(posts.postCount(OTHER_APP), 1);
    }

    function test_emptyContentReverts() public {
        vm.expectRevert(CodebasePosts.EmptyContent.selector);
        vm.prank(alice);
        posts.post(APP, "");
    }

    function test_exactlyMaxLengthIsAccepted() public {
        string memory content = _repeat("a", 280);
        vm.prank(alice);
        posts.post(APP, content);
        assertEq(posts.postCount(APP), 1);
    }

    function test_oneOverMaxLengthReverts() public {
        string memory content = _repeat("a", 281);
        vm.expectRevert(abi.encodeWithSelector(CodebasePosts.ContentTooLong.selector, 281));
        vm.prank(alice);
        posts.post(APP, content);
    }

    function test_limitIsBytesNotCharacters() public {
        // U+1F600 is 4 bytes in UTF-8; 71 of them are 284 bytes.
        string memory content = _repeat(unicode"😀", 71);
        vm.expectRevert(abi.encodeWithSelector(CodebasePosts.ContentTooLong.selector, 284));
        vm.prank(alice);
        posts.post(APP, content);
    }

    function test_reactEmits() public {
        vm.prank(alice);
        bytes32 postId = posts.post(APP, "gm");

        vm.expectEmit(address(posts));
        emit Reacted(APP, postId, bob, 1, uint64(block.timestamp));
        vm.prank(bob);
        posts.react(APP, postId, 1);
    }

    function test_reactDoesNotTouchStorage() public {
        vm.record();
        vm.prank(bob);
        posts.react(APP, bytes32(uint256(1)), 0);
        (bytes32[] memory reads, bytes32[] memory writes) = vm.accesses(address(posts));
        assertEq(reads.length, 0);
        assertEq(writes.length, 0);
    }

    function testFuzz_postAcceptsAnyContentUpTo280Bytes(bytes32 appId, address author, bytes calldata raw) public {
        vm.assume(raw.length > 0 && raw.length <= 280);
        uint256 seqBefore = posts.postCount(appId);
        vm.prank(author);
        bytes32 postId = posts.post(appId, string(raw));
        assertEq(posts.postCount(appId), seqBefore + 1);
        assertEq(postId, posts.computePostId(appId, author, block.number, seqBefore));
    }

    function testFuzz_postRejectsOver280Bytes(uint16 length) public {
        length = uint16(bound(length, 281, 2000));
        string memory content = _repeat("x", length);
        vm.expectRevert(abi.encodeWithSelector(CodebasePosts.ContentTooLong.selector, uint256(length)));
        vm.prank(alice);
        posts.post(APP, content);
    }

    function _repeat(string memory unit, uint256 times) internal pure returns (string memory out) {
        bytes memory u = bytes(unit);
        bytes memory buf = new bytes(u.length * times);
        for (uint256 i = 0; i < times; i++) {
            for (uint256 j = 0; j < u.length; j++) {
                buf[i * u.length + j] = u[j];
            }
        }
        out = string(buf);
    }
}
