// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { DeployBaseKit } from "../script/DeployBaseKit.s.sol";
import { CodebaseScores } from "../src/CodebaseScores.sol";
import { CodebasePosts } from "../src/CodebasePosts.sol";
import { CodebaseTips } from "../src/CodebaseTips.sol";

contract DeployBaseKitTest is Test {
    DeployBaseKit internal deployer;

    function setUp() public {
        deployer = new DeployBaseKit();
    }

    function test_deploysToPredictedAddressesAndIsIdempotent() public {
        DeployBaseKit.Addresses memory predicted = deployer.predict();
        assertEq(predicted.scores.code.length, 0);

        DeployBaseKit.Addresses memory first = deployer.run();
        assertEq(first.scores, predicted.scores);
        assertEq(first.posts, predicted.posts);
        assertEq(first.tips, predicted.tips);
        assertGt(first.scores.code.length, 0);
        assertGt(first.posts.code.length, 0);
        assertGt(first.tips.code.length, 0);

        // Second run skips every already-deployed contract and returns the same addresses.
        DeployBaseKit.Addresses memory second = deployer.run();
        assertEq(second.scores, first.scores);
        assertEq(second.posts, first.posts);
        assertEq(second.tips, first.tips);
    }

    function test_deployedContractsWork() public {
        DeployBaseKit.Addresses memory a = deployer.run();
        bytes32 app = keccak256("smoke");

        CodebaseScores(a.scores).submit(app, 1, 0);
        assertEq(CodebaseScores(a.scores).best(app, address(this)), 1);

        CodebasePosts(a.posts).post(app, "gm");
        assertEq(CodebasePosts(a.posts).postCount(app), 1);

        address payable to = payable(makeAddr("to"));
        vm.deal(address(this), 1 ether);
        CodebaseTips(a.tips).tip{ value: 1 ether }(app, to, "hi");
        assertEq(to.balance, 1 ether);
    }

    function test_addressesDoNotDependOnChainId() public {
        DeployBaseKit.Addresses memory local = deployer.predict();
        vm.chainId(84532);
        DeployBaseKit.Addresses memory sepolia = deployer.predict();
        vm.chainId(8453);
        DeployBaseKit.Addresses memory mainnet = deployer.predict();
        assertEq(local.scores, sepolia.scores);
        assertEq(sepolia.scores, mainnet.scores);
        assertEq(local.posts, mainnet.posts);
        assertEq(local.tips, mainnet.tips);
    }

    function test_refusesForeignChains() public {
        vm.chainId(1);
        vm.expectRevert(bytes("DeployBaseKit: not Base, Base Sepolia or a local chain"));
        deployer.run();
    }
}
