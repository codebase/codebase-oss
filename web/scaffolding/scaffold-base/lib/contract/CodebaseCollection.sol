// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/**
 * @title CodebaseCollection
 * @notice Minimal, immutable ERC-721 mint contract for Base apps built with
 *         Codebase. Inherits OpenZeppelin's audited ERC721/Ownable so the
 *         security-critical token logic is not hand-written.
 *
 * Safe-by-construction:
 *  - Immutable: no proxy, no upgrade path — it cannot be changed after deploy.
 *  - Owner is the deployer (the connected wallet). Only the owner can withdraw
 *    proceeds or set the metadata base URI.
 *  - Hard supply cap and per-wallet cap fixed at deploy.
 *  - No delegatecall, no arbitrary external calls; mint is nonReentrant.
 *  - Funds (paid mints) accrue to THIS contract and are withdrawable only by
 *    the owner — the platform never custodies anything.
 */
contract CodebaseCollection is ERC721, Ownable, ReentrancyGuard {
    using Strings for uint256;

    uint256 public immutable maxSupply;
    uint256 public immutable mintPrice;
    uint256 public immutable maxPerWallet;

    uint256 public totalMinted;
    mapping(address => uint256) public mintedBy;
    string private _baseTokenURI;

    error SoldOut();
    error WalletLimit();
    error WrongPrice();
    error ZeroQuantity();

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 maxSupply_,
        uint256 mintPrice_,
        uint256 maxPerWallet_,
        string memory baseTokenURI_,
        address initialOwner_
    ) ERC721(name_, symbol_) Ownable(initialOwner_) {
        maxSupply = maxSupply_;
        mintPrice = mintPrice_;
        maxPerWallet = maxPerWallet_;
        _baseTokenURI = baseTokenURI_;
    }

    /// @notice Mint `quantity` tokens to the caller. Payable when mintPrice > 0.
    function mint(uint256 quantity) external payable nonReentrant {
        if (quantity == 0) revert ZeroQuantity();
        if (totalMinted + quantity > maxSupply) revert SoldOut();
        if (maxPerWallet != 0 && mintedBy[msg.sender] + quantity > maxPerWallet) {
            revert WalletLimit();
        }
        if (msg.value != mintPrice * quantity) revert WrongPrice();

        mintedBy[msg.sender] += quantity;
        uint256 startId = totalMinted;
        totalMinted += quantity;
        for (uint256 i = 0; i < quantity; i++) {
            _safeMint(msg.sender, startId + i);
        }
    }

    /// @notice Owner-only: withdraw accumulated mint proceeds.
    function withdraw() external onlyOwner nonReentrant {
        (bool ok, ) = payable(owner()).call{value: address(this).balance}("");
        require(ok, "withdraw failed");
    }

    /// @notice Owner-only: point metadata at a hosted folder or data URI.
    function setBaseURI(string calldata baseTokenURI_) external onlyOwner {
        _baseTokenURI = baseTokenURI_;
    }

    function _baseURI() internal view override returns (string memory) {
        return _baseTokenURI;
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        string memory base = _baseURI();
        return bytes(base).length == 0 ? "" : string.concat(base, tokenId.toString());
    }
}
