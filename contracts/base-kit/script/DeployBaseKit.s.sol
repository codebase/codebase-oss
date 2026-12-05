// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Script, console2 } from "forge-std/Script.sol";
import { CodebaseScores } from "../src/CodebaseScores.sol";
import { CodebasePosts } from "../src/CodebasePosts.sol";
import { CodebaseTips } from "../src/CodebaseTips.sol";

/**
 * @title DeployBaseKit
 * @notice Deploys the three base-kit contracts through the canonical CREATE2
 *         deployer proxy (0x4e59b44847b379578588920cA78FbF26c0B4956C) with a
 *         fixed salt, so the addresses are identical on Base Sepolia (84532) and
 *         Base mainnet (8453) and independent of the deployer wallet.
 *
 * The address of each contract depends only on the salt and its init code, and
 * the init code depends only on the sources and the compiler settings pinned in
 * `foundry.toml` (`bytecode_hash = "none"` keeps metadata out of it). Change
 * either and the addresses move; bump `SALT` deliberately if that is intended.
 *
 * Dry run (no transaction is sent; prints the deterministic addresses):
 *   forge script script/DeployBaseKit.s.sol:DeployBaseKit
 *
 * Idempotent: a contract whose address already has code is skipped, so the same
 * command can be re-run after a partial broadcast.
 */
contract DeployBaseKit is Script {
    /// @dev Fixed salt; the "v1" is the only knob that should ever move it.
    bytes32 public constant SALT = keccak256("codebase.base-kit.v1");

    // `CREATE2_FACTORY` (Arachnid's deterministic deployer, the proxy Foundry
    // routes `new X{salt: …}` through under a broadcast) comes from forge-std.

    struct Addresses {
        address scores;
        address posts;
        address tips;
    }

    function run() external returns (Addresses memory deployed) {
        _requireBaseOrLocal();

        Addresses memory predicted = predict();
        console2.log("chain id         ", block.chainid);
        console2.log("salt             ", vm.toString(SALT));
        console2.log("CodebaseScores   ", predicted.scores);
        console2.log("CodebasePosts    ", predicted.posts);
        console2.log("CodebaseTips     ", predicted.tips);

        vm.startBroadcast();
        deployed.scores = predicted.scores.code.length == 0
            ? address(new CodebaseScores{ salt: SALT }())
            : _skip("CodebaseScores", predicted.scores);
        deployed.posts = predicted.posts.code.length == 0
            ? address(new CodebasePosts{ salt: SALT }())
            : _skip("CodebasePosts", predicted.posts);
        deployed.tips = predicted.tips.code.length == 0
            ? address(new CodebaseTips{ salt: SALT }())
            : _skip("CodebaseTips", predicted.tips);
        vm.stopBroadcast();

        require(deployed.scores == predicted.scores, "CodebaseScores address mismatch");
        require(deployed.posts == predicted.posts, "CodebasePosts address mismatch");
        require(deployed.tips == predicted.tips, "CodebaseTips address mismatch");
    }

    /// @notice The CREATE2 addresses for the current build, without deploying.
    function predict() public pure returns (Addresses memory a) {
        a.scores = vm.computeCreate2Address(SALT, keccak256(type(CodebaseScores).creationCode), CREATE2_FACTORY);
        a.posts = vm.computeCreate2Address(SALT, keccak256(type(CodebasePosts).creationCode), CREATE2_FACTORY);
        a.tips = vm.computeCreate2Address(SALT, keccak256(type(CodebaseTips).creationCode), CREATE2_FACTORY);
    }

    function _skip(string memory name, address at) private pure returns (address) {
        console2.log(string.concat(name, " already deployed at"), at);
        return at;
    }

    function _requireBaseOrLocal() private view {
        uint256 id = block.chainid;
        require(id == 8453 || id == 84532 || id == 31337, "DeployBaseKit: not Base, Base Sepolia or a local chain");
    }
}
