// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { CodebaseScores } from "../src/CodebaseScores.sol";
import { CodebasePosts } from "../src/CodebasePosts.sol";
import { CodebaseTips } from "../src/CodebaseTips.sol";

/// ERC-8021 builder attribution appends a suffix to transaction calldata:
/// `<codes…><schemaId:1><suffixLength:2>"8021"`. wagmi's `dataSuffix` does this
/// for every write, so each entry point must decode its arguments correctly with
/// arbitrary trailing bytes present. Solidity's ABI decoder ignores bytes after
/// the encoded arguments; these tests pin that behaviour for our selectors.
contract AttributionSuffixTest is Test {
    CodebaseScores internal scores;
    CodebasePosts internal posts;
    CodebaseTips internal tips;

    bytes32 internal constant APP = keccak256("app-1");
    address internal alice = makeAddr("alice");
    address payable internal creator = payable(makeAddr("creator"));

    // Schema 0, codes "cb-demo" + "proj42": matches the shape ox's
    // `Attribution.toDataSuffix` produces (ERC-8021 marker `0x38303231` = "8021").
    bytes internal constant SUFFIX = hex"63622d64656d6f0070726f6a343200000f38303231";

    event ScoreSubmitted(
        bytes32 indexed appId, address indexed player, uint64 score, bytes32 meta, uint64 blockTimestamp
    );
    event Posted(
        bytes32 indexed appId, address indexed author, bytes32 indexed postId, string content, uint64 blockTimestamp
    );
    event Reacted(
        bytes32 indexed appId, bytes32 indexed postId, address indexed reactor, uint8 kind, uint64 blockTimestamp
    );
    event Tipped(
        bytes32 indexed appId,
        address indexed from,
        address indexed to,
        uint256 amount,
        string memo,
        uint64 blockTimestamp
    );

    function setUp() public {
        scores = new CodebaseScores();
        posts = new CodebasePosts();
        tips = new CodebaseTips();
        vm.warp(1_700_000_000);
        vm.deal(alice, 10 ether);
    }

    function test_submitWithSuffix() public {
        bytes memory data = bytes.concat(abi.encodeCall(CodebaseScores.submit, (APP, 77, keccak256("m"))), SUFFIX);
        vm.expectEmit(address(scores));
        emit ScoreSubmitted(APP, alice, 77, keccak256("m"), uint64(block.timestamp));
        vm.prank(alice);
        (bool ok,) = address(scores).call(data);
        assertTrue(ok);
        assertEq(scores.best(APP, alice), 77);
    }

    function test_postWithSuffix() public {
        bytes memory data = bytes.concat(abi.encodeCall(CodebasePosts.post, (APP, "gm with suffix")), SUFFIX);
        bytes32 expectedId = posts.computePostId(APP, alice, block.number, 0);
        vm.expectEmit(address(posts));
        emit Posted(APP, alice, expectedId, "gm with suffix", uint64(block.timestamp));
        vm.prank(alice);
        (bool ok, bytes memory ret) = address(posts).call(data);
        assertTrue(ok);
        assertEq(abi.decode(ret, (bytes32)), expectedId);
        assertEq(posts.postCount(APP), 1);
    }

    function test_reactWithSuffix() public {
        bytes32 postId = bytes32(uint256(123));
        bytes memory data = bytes.concat(abi.encodeCall(CodebasePosts.react, (APP, postId, 2)), SUFFIX);
        vm.expectEmit(address(posts));
        emit Reacted(APP, postId, alice, 2, uint64(block.timestamp));
        vm.prank(alice);
        (bool ok,) = address(posts).call(data);
        assertTrue(ok);
    }

    function test_tipWithSuffix() public {
        bytes memory data = bytes.concat(abi.encodeCall(CodebaseTips.tip, (APP, creator, "memo")), SUFFIX);
        vm.expectEmit(address(tips));
        emit Tipped(APP, alice, creator, 1 ether, "memo", uint64(block.timestamp));
        vm.prank(alice);
        (bool ok,) = address(tips).call{ value: 1 ether }(data);
        assertTrue(ok);
        assertEq(creator.balance, 1 ether);
    }

    /// Any trailing bytes, not only a well-formed ERC-8021 suffix.
    function testFuzz_arbitraryTrailingBytes(bytes calldata suffix) public {
        vm.assume(suffix.length <= 512);

        vm.startPrank(alice);
        (bool ok,) = address(scores).call(bytes.concat(abi.encodeCall(CodebaseScores.submit, (APP, 5, 0)), suffix));
        assertTrue(ok, "submit");
        (ok,) = address(posts).call(bytes.concat(abi.encodeCall(CodebasePosts.post, (APP, "x")), suffix));
        assertTrue(ok, "post");
        (ok,) = address(posts).call(bytes.concat(abi.encodeCall(CodebasePosts.react, (APP, bytes32(0), 0)), suffix));
        assertTrue(ok, "react");
        (ok,) = address(tips).call{ value: 1 wei }(
            bytes.concat(abi.encodeCall(CodebaseTips.tip, (APP, creator, "m")), suffix)
        );
        assertTrue(ok, "tip");
        vm.stopPrank();
    }
}
