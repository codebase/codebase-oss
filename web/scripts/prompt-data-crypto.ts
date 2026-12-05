/**
 * Crypto + Base + NFT template data for Group 1 of the
 * `feature-prompts-library-expansion.md` plan.
 *
 * Each entry below is consumed by one of the new generators in
 * `generate-prompts.ts` (`cryptoAppPrompts`, `baseNetworkPrompts`,
 * `nftPrompts`). One entry → one finalized Prompt with a unique title.
 *
 * Census targets (Phase A):
 *   crypto       ≥ 800
 *   base-network ≥ 600
 *   nft          ≥ 800
 *
 * Source kept compact via combinatorial `.flatMap` over short token /
 * chain / archetype lists. Add more entries by extending those lists or
 * by appending new archetype blocks — never duplicate finished titles.
 *
 * Scaffold defaults follow the plan's §"Scaffold Selection":
 *   - protocols, dashboards, marketplaces, governance portals → 'next'
 *   - single-page mints, wallet-connect demos, allocation
 *     calculators, token gates, rarity reveals → 'vanilla'
 */

import type { ScaffoldId } from "../lib/promptTagCatalog";

export interface CryptoLikeEntry {
  /** Goes verbatim into the generated Prompt title. Must be unique within
   *  its array; cross-array collisions are deduped at output time. */
  name: string;
  /** Steers prose shape inside the matching generator. Must match one of
   *  the archetype keys handled by that generator. */
  archetype: string;
  /** Extra leaf tags beyond the family tag added by the generator. */
  tags: string[];
  scaffold: ScaffoldId;
}

// ─── Shared subject lists ────────────────────────────────────────

/** 80 well-known tokens — reused across trading / staking / lending /
 *  perp-dex / portfolio archetypes so each combination yields a unique
 *  title. */
const TOKENS_80: string[] = [
  "Bitcoin", "Ethereum", "Solana", "BNB", "XRP", "Cardano", "Dogecoin", "Avalanche",
  "Chainlink", "Polkadot", "Polygon", "Cosmos", "Litecoin", "NEAR", "Uniswap", "Aave",
  "Maker", "Injective", "Optimism", "Arbitrum", "Lido", "Rocket Pool", "Filecoin", "Immutable",
  "The Graph", "Sandbox", "Decentraland", "Curve", "Sui", "Aptos", "Celestia", "Sei",
  "Jupiter", "Jito", "Pyth", "Render", "Fetch.ai", "Bittensor", "SingularityNET", "Ocean",
  "Worldcoin", "Blur", "Pepe", "Shiba Inu", "Bonk", "dogwifhat", "Floki", "Stellar",
  "Tron", "Toncoin", "Hedera", "VeChain", "Algorand", "Tezos", "EOS", "Flow",
  "Monero", "Zcash", "Dash", "Bitcoin Cash", "Ethereum Classic", "ApeCoin", "Axie", "Gala",
  "GMX", "dYdX", "Synthetix", "Yearn", "Frax", "Pendle", "EigenLayer", "Ethena",
  "Kaspa", "Sonic", "Berachain", "Hyperliquid", "Monad", "Mantle", "Linea", "zkSync",
];

/** Stablecoin lineup for stable-specific prompts. */
const STABLES: string[] = [
  "USDC", "USDT", "DAI", "FRAX", "sDAI", "GHO", "LUSD", "PYUSD", "USDe", "FDUSD",
  "TUSD", "crvUSD", "USDD", "RAI", "USDP",
];

/** L2 / alt-L1 networks used in bridge-ui and chain-aware prompts. */
const L2_CHAINS: string[] = [
  "Base", "Arbitrum", "Optimism", "Polygon zkEVM", "zkSync Era", "Linea", "Scroll",
  "Blast", "Mantle", "Manta Pacific", "Mode", "Starknet", "Taiko", "Fraxtal",
];

/** Cross-chain destination set for bridge prompts. */
const BRIDGE_DESTS: string[] = [
  "Ethereum", "Solana", "Base", "Arbitrum", "Optimism", "Polygon", "Avalanche", "BNB Chain",
  "zkSync", "Linea", "Scroll", "Blast", "Mantle", "Sui", "Aptos", "Cosmos", "NEAR",
  "TON", "Tron", "Sei",
  "Hedera", "Algorand", "Stellar", "Tezos", "Internet Computer", "Cardano", "Ripple",
  "Bitcoin", "Litecoin", "Dogecoin", "Kava", "Celo", "Gnosis", "Moonbeam", "Moonriver",
  "Filecoin", "Ronin", "Fantom", "Cronos", "Klaytn", "Harmony", "Telos", "Metis",
  "Boba", "Mode", "Manta Pacific", "Fraxtal", "Taiko", "Polygon zkEVM", "ZetaChain", "Berachain",
];

// ─── Phase B expansion dimensions (Group 1 → 15k) ────────────────
// Multiplier dimensions used by archetype `.flatMap` blocks below.
// Sized to produce target counts: crypto ≈ 5500, base ≈ 4000, nft ≈ 5500.

/** 40 additional tokens layered on top of TOKENS_80 → 120 total. */
const TOKENS_EXTRA_40: string[] = [
  "Mantra", "Ondo", "Pendle", "Ethena Reward", "Lido Restaked", "Renzo", "Kelp", "Ether.fi",
  "Swell", "Puffer", "Eigenpie", "Karak", "Babylon", "Mellow", "Symbiotic", "Sound",
  "Friend.tech", "Drift", "Phantom", "Backpack", "MagicEden", "Tensor", "Zeta", "Marinade",
  "Helium", "Akash", "Arweave", "Theta", "Audius", "BitTorrent", "Holo", "ICP",
  "Kaia", "Aergo", "Conflux", "Constellation", "Energy Web", "Enjin", "Numeraire", "Oasis",
];
const TOKENS_120: string[] = [...TOKENS_80, ...TOKENS_EXTRA_40];

/** Trading-mode dimension for token-derived dashboards. 5-element. */
const TRADING_MODES_5: string[] = [
  "Spot", "Margin", "Pro", "Mobile", "Institutional",
];

/** Chains the cross-product family uses for protocol/dex/governance prompts. */
const CHAINS_7: string[] = [
  "Ethereum", "Solana", "Base", "Arbitrum", "Optimism", "Polygon", "BNB Chain",
];

/** Persona dimension used for wallet-ui cross-product. 9-element. */
const WALLET_PERSONAS_9: string[] = [
  "for Pro Traders", "for Beginners", "for Families", "for Power Users",
  "for Mobile-First Users", "for Institutions", "for Treasurers",
  "for Anonymous Users", "for Builders",
];

/** Token-launch type dimension. 7-element. */
const LAUNCH_TYPES_7: string[] = [
  "Memecoin", "Utility Token", "Governance Token", "Stablecoin", "RWA Token",
  "AI Token", "DePIN Token",
];

/** Governance ecosystem prefix. 7-element. */
const GOV_ECOSYSTEMS_7: string[] = [
  "Ethereum", "Cosmos", "Solana", "Polkadot", "Cardano", "Base", "Polygon",
];

/** Staking-mode dimension. 6-element. */
const STAKING_MODES_6: string[] = [
  "Solo", "Liquid", "Restaked", "Pooled", "Validator", "Delegator",
];

/** Lending-mode dimension. 6-element. */
const LENDING_MODES_6: string[] = [
  "Variable-Rate", "Fixed-Rate", "Isolated", "Cross-Margin", "Leveraged", "Permissioned",
];

/** Perp-mode dimension. 6-element. */
const PERP_MODES_6: string[] = [
  "Cross-Margin", "Isolated", "Pro Mode", "Mobile", "Beginner", "Power User",
];

/** Base persona prefix used to scale BASE_DAPPS archetypes. 7-element. */
const BASE_PERSONAS_7: string[] = [
  "Personal", "Community", "Brand", "Creator", "DAO", "Family", "Team",
];

/** Mini-app host context dimension. 5-element. */
const BASE_HOSTS_5: string[] = [
  "Web App", "Mobile App", "Farcaster Frame", "Coinbase Wallet Mini App", "Telegram Mini App",
];

/** Game style dimension. 6-element. */
const BASE_GAME_MODES_6: string[] = [
  "Casual", "Competitive", "Tournament", "Daily Streak", "Sponsored", "Subscription",
];

/** Creator-tier dimension. 8-element. */
const CREATOR_TIERS_8: string[] = [
  "Hobbyist", "Indie", "Pro", "Newsletter", "Podcaster", "Streamer", "Studio", "Agency",
];

/** Perp leverage dimension. 12-element. */
const PERP_LEVERAGES_12: string[] = [
  "Spot-Only", "1.5x", "2x", "3x", "5x", "10x", "20x", "25x", "50x", "Adaptive",
  "Cross-Margin", "Isolated",
];

/** Prediction market themes dimension. 10-element. */
const PREDICTION_THEMES_10: string[] = [
  "Sports", "Politics", "Crypto", "Tech", "Pop Culture", "Weather",
  "Science", "Esports", "Awards Shows", "Macro Markets",
];

/** Base DeFi expansion dimension. 8-element. */
const BASE_DEFI_DIMENSIONS_8: string[] = [
  "Aerodrome", "Moonwell", "Compound III", "Aave v3", "Seamless",
  "Sonne", "Extra", "Overnight",
];

/** NFT theme dimension. 7-element. */
const NFT_THEMES_7: string[] = [
  "Limited Edition", "Open Edition", "1-of-1", "Generative",
  "Curated", "Holographic", "Animated",
];

/** NFT drop-stage dimension. 5-element. */
const NFT_DROP_STAGES_5: string[] = [
  "Pre-Reveal", "Allowlist", "Public Mint", "Reveal", "Post-Mint",
];

/** NFT viewing-mode dimension. 5-element. */
const NFT_VIEW_MODES_5: string[] = [
  "Grid View", "Wall Mounted", "AR Showcase", "Slideshow", "Gallery Stream",
];

/** Rarity dimension. 7-element. */
const NFT_RARITIES_7: string[] = [
  "Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythic", "1-of-1",
];

/** Stake-mode dimension. 7-element. */
const NFT_STAKE_MODES_7: string[] = [
  "Lock", "Liquid", "Vault", "Yield-Boost", "Cooldown", "Boosted", "Auto-Compound",
];

/** Airdrop strategy dimension. 7-element. */
const NFT_AIRDROP_MODES_7: string[] = [
  "Snapshot", "Allowlist", "Quest-Reward", "Loyalty", "Retro", "Holders-Only", "Lottery",
];

/** Generative-art style dimension. 5-element. */
const GEN_ART_STYLES_5: string[] = [
  "Abstract", "Pixel", "Voxel", "Glitch", "Algorithmic",
];

/** PFP audience dimension. 5-element. */
const PFP_AUDIENCES_5: string[] = [
  "Founder", "DAO Member", "Brand Fan", "Streamer", "Player",
];

/** Music NFT format dimension. 8-element. */
const NFT_MUSIC_FORMATS_8: string[] = [
  "Single", "EP", "Album", "Sample Pack", "Stem Pack",
  "Live Recording", "Remix Pack", "DJ Set",
];

/** NFT domain TLD dimension. 10-element. */
const NFT_DOMAIN_TLDS_10: string[] = [
  ".eth", ".sol", ".bnb", ".base", ".btc", ".x", ".lens", ".cb", ".linea", ".degen",
];

/** Membership tier dimension. 8-element. */
const MEMBERSHIP_TIERS_8: string[] = [
  "Founder", "Genesis", "Insider", "VIP", "All-Access", "Black Tier", "Diamond", "Inner Circle",
];

/** Ticketing context dimension. 8-element. */
const TICKETING_CONTEXTS_8: string[] = [
  "Concert", "Conference", "Sports Game", "Festival", "Workshop",
  "Theater", "Esports", "Comedy Show",
];

/** RWA asset class dimension. 10-element. */
const RWA_ASSET_CLASSES_10: string[] = [
  "Real Estate", "Fine Art", "Watches", "Wine", "Whisky",
  "Sneakers", "Cars", "Yachts", "Carbon Credits", "Royalties",
];

/** Game-item slot dimension. 8-element. */
const GAME_ITEM_SLOTS_8: string[] = [
  "Weapon", "Armor", "Mount", "Pet", "Skin", "Emote", "Map", "Consumable",
];

// ─── CRYPTO_APPS ─────────────────────────────────────────────────
// Target ≥ 800. 10 archetype blocks of ~80 each.

/** DeFi protocol archetypes — yield, vault, restaking, etc. */
const DEFI_PROTOCOLS: string[] = [
  "Yield Aggregator", "Auto-Compounding Vault", "Liquid Staking Hub", "Restaking Layer",
  "Liquidity Routing Engine", "Stablecoin Issuer", "Synthetic Asset Mint",
  "Real-World Asset Tokenizer", "Treasury Bills On-chain", "Money Market",
  "Concentrated Liquidity Manager", "veToken Locker", "Bribe Marketplace",
  "Vote-Escrow Dashboard", "Options Vault", "Volatility Vault", "Delta-Neutral Vault",
  "Pendle-style Yield Splitter", "Principal Token Trader", "Yield Token Trader",
  "Dual Investment Product", "Structured Note Builder", "Range Order Vault",
  "Perp LP Vault", "Risk-Adjusted Vault", "Insurance Pool", "Cover Marketplace",
  "Slashing Insurance", "Validator Insurance", "Smart Contract Cover",
  "Cross-Margin Engine", "Collateral Manager", "Auto-Repay Vault",
  "Loop Leverage Vault", "Looping Calculator", "Health-Factor Monitor",
  "Liquidation Bot Dashboard", "MEV Rebate Portal", "Order-Flow Auction",
  "Intent-Based Solver", "RFQ Marketplace", "Batch Auction DEX",
  "Order Book Settlement", "Oracle Aggregator", "Price Feed Explorer",
  "Funding Rate Tracker", "Borrow Rate Tracker", "Stablecoin Peg Monitor",
  "Bridge TVL Dashboard", "Protocol Revenue Dashboard", "Treasury Diversifier",
  "DAO Treasury Manager", "Token Vesting Suite", "Cliff & Vest Schedule",
  "Streaming Payments", "Payroll Streaming", "Sablier-style Stream",
  "Subscription Streaming", "Recurring Allowance", "Auto-DCA Plan",
  "Dollar-Cost Averaging Bot", "Grid Trading Bot", "Rebalancing Bot",
  "Index Token Builder", "Crypto Index Fund", "Sector Index Tracker",
  "L1 Index", "L2 Index", "Memecoin Index", "AI Token Index",
  "DeFi Blue Chip Index", "Stablecoin Index", "Yield Index", "Volatility Index",
  "Funding Rate Index", "Lending Rate Index", "Stable Yield Aggregator",
  "Perp Funding Arbitrage", "Basis Trade Vault", "Cash-and-Carry Vault",
];

/** Wallet UI variants. */
const WALLET_VARIANTS: string[] = [
  "Multichain Hot Wallet", "Hardware Wallet Companion", "Mobile Mini Wallet",
  "Smart Account Wallet", "MPC Recovery Wallet", "Social Recovery Wallet",
  "Browser Extension Wallet", "Embedded App Wallet", "Passkey Wallet",
  "Burner Wallet", "Multisig Console", "Safe-style Multisig",
  "Threshold Signature Wallet", "Account Abstraction Wallet", "Session Keys Wallet",
  "Spend-Limited Wallet", "Daily-Limit Wallet", "Family Custody Wallet",
  "Kid Allowance Wallet", "Inheritance Wallet", "Time-Locked Vault Wallet",
  "Travel-Mode Wallet", "Privacy Wallet", "Stealth Address Wallet",
  "Watch-Only Wallet", "Cold-Storage Companion", "Air-Gapped Signer",
  "QR Signer Wallet", "Hardware Bridge Wallet", "Ledger Companion App",
  "Trezor Companion App", "Mobile Defi Wallet", "Mobile NFT Wallet",
  "Inscriptions Wallet", "Bitcoin Runes Wallet", "Lightning Wallet",
  "Lightning + Onchain Wallet", "Solana Mobile Wallet", "Cosmos IBC Wallet",
  "Sui Wallet", "Aptos Wallet", "Starknet Wallet", "zkSync Wallet",
  "Base Smart Wallet", "Coinbase Smart Wallet Companion", "Farcaster Wallet",
  "Lens Wallet", "Push Wallet", "Notif-Enabled Wallet", "Token-Approval Manager Wallet",
  "Revoke-Cash Style Wallet", "Onchain Activity Wallet", "Portfolio-Heavy Wallet",
  "Trader Wallet", "Whale Wallet Dashboard", "Family Office Wallet",
  "Treasury Multisig Wallet", "Shared-Spend Wallet", "Gasless Wallet",
  "Sponsored-Tx Wallet", "Paymaster Wallet", "Subscription Wallet",
];

/** Token launch / launchpad archetypes. */
const TOKEN_LAUNCHES: string[] = [
  "ICO Launchpad", "IDO Platform", "Fair Launch Page", "Liquidity Bootstrap Pool",
  "Bonding Curve Launcher", "Memecoin Factory", "Token Locker UI", "Vesting Cliff Builder",
  "Airdrop Claim Portal", "Quadratic Funding Round", "Retro Funding Portal",
  "Public Goods Funding", "Optimism RetroPGF Round", "Gitcoin Round Page",
  "Allocation Round UI", "Whitelist Manager", "KYC Whitelist Portal",
  "Soulbound Allocation Tracker", "Discount Tier Mint", "Tiered Sale Page",
  "Dutch Auction Sale", "English Auction Sale", "Sealed-Bid Auction",
  "First-Price Auction Sale", "Second-Price Auction Sale", "Batch Auction Sale",
  "Time-Weighted Sale", "Streaming Token Sale", "Continuous Bonding Issuance",
  "Curated Launchpad", "Memecoin Sniper Dashboard", "Pre-Sale Tracker",
  "Vesting Calendar", "Cliff & Linear Vesting Builder", "Token Distribution Tracker",
  "Multi-Round Sale Page", "Public + Private Round Page", "Strategic Round Portal",
  "Community Round Portal", "Seed Round Page", "Angel Round Page",
  "Pre-Seed Round Page", "Allocation Negotiation Tool", "OTC Token Desk",
  "P2P Token Swap", "Block Trade Desk", "Iceberg Order Book",
  "Token Generation Event Page", "Cliff Unlock Calendar", "Unlocks Today Tracker",
  "Token Holder Snapshot Tool", "Holder Distribution Chart", "Whale Tracker Page",
  "Top-Holder Leaderboard", "Token Concentration Index", "Token Velocity Tracker",
  "Lockup Schedule Visualizer", "Burn Tracker", "Buyback Tracker",
  "Treasury Buyback Page", "Inflation Tracker", "Emissions Schedule UI",
  "Reward Curve Editor", "veTokenomics Designer", "Curve-style Tokenomics Lab",
  "Tokenomics Simulator", "Mechanism Sandbox", "Cap Table Onchain",
  "Founder Vesting Page", "Team Vesting Tracker", "Investor Cap Table Viewer",
  "Reserve Disclosure Page", "Treasury Transparency Page", "On-chain Audit Page",
  "Exploit Bounty Portal", "Bug Bounty Page", "Audit Report Hub",
  "Security Disclosure Page", "Pause Guardian Console", "Multisig-Approval UI",
];

/** Governance / DAO archetypes. */
const GOV_ARCHETYPES: string[] = [
  "Treasury DAO Portal", "Protocol DAO Portal", "Service DAO Portal", "Investment DAO",
  "Grant DAO Portal", "Subnet DAO", "Sub-DAO Portal", "Working Group Portal",
  "Optimistic DAO Portal", "Token Voting Portal", "veToken Voting Portal",
  "Conviction Voting UI", "Quadratic Voting UI", "Holographic Consensus UI",
  "Delegate Marketplace", "Delegate Profile Page", "Delegation Leaderboard",
  "Voting Power Calculator", "Snapshot-style Voting", "On-chain Governor Portal",
  "Governor Bravo UI", "OpenZeppelin Governor UI", "Compound Governor UI",
  "Aave Governance Portal", "Uniswap Governance Portal", "Lido DAO Portal",
  "MakerDAO Portal", "ENS DAO Portal", "Arbitrum DAO Portal", "Optimism Collective Portal",
  "Pol DAO Portal", "Frax DAO Portal", "Curve DAO Portal", "Balancer DAO Portal",
  "Bribe Distribution Portal", "Vote Incentive Page", "Vote Markets Page",
  "Treasury Allocation Vote", "Budget Proposal Page", "Grant Proposal Page",
  "Improvement Proposal Page", "EIP Tracker UI", "ARB-Improvement Tracker",
  "Discussion Forum Plugin", "Discourse-style Forum", "Off-chain Signaling Page",
  "Multisig Signer Console", "Safe Wallet Sim", "Optimistic Approval Console",
  "Reality.eth Oracle Adapter", "DAO Treasury Health Page", "Runway Calculator",
  "Treasury Diversification Tool", "Stablecoin Allocation Page", "Yield Strategy Voting",
  "Strategy Approval Portal", "Risk Parameter Voting", "Oracle Choice Voting",
  "Frontend Choice Voting", "Pause / Resume Console", "Emergency Action Console",
  "Time-Lock Action Queue", "Time-Lock Cancel Page", "Veto Council Page",
  "Constitutional DAO", "Charter DAO Portal", "On-chain Bylaws Page",
  "Member Reputation Page", "Soulbound Membership Card", "Contributor Onboarding Page",
  "Contribution Tracker", "Bounty Board", "Coordinape-style Reward Page",
  "Working Group Allocation", "Compensation Voting Portal", "Payment Streaming DAO",
  "Hatchery DAO", "Incubator DAO", "Studio DAO", "Collective Portal",
  "Cooperative DAO", "Co-op Membership Page",
];

/** Bridge UI archetypes — chain pair × style. */
const BRIDGE_STYLES: string[] = [
  "Lock-and-Mint Bridge", "Burn-and-Mint Bridge", "Liquidity Network Bridge",
  "Optimistic Bridge", "ZK-Proof Bridge", "Native Rollup Bridge", "Canonical Bridge",
  "Third-Party Bridge", "Aggregator Bridge", "Intent-Based Bridge",
];

/** DEX frontend archetypes. */
const DEX_FRONTENDS: string[] = [
  "AMM Swap", "Concentrated Liquidity Swap", "Stable Pool Swap", "Cross-Chain Swap",
  "Aggregator Swap", "RFQ Swap", "Batch Auction Swap", "Limit Order Book",
  "Stop-Loss Swap", "TWAP Swap", "DCA Swap", "Iceberg Order DEX",
  "Time-Slice Swap", "Smart Order Routing", "MEV-Protected Swap", "Private Pool Swap",
  "Permissioned Pool Swap", "Bonded Liquidity Pool", "Auto-Compounding LP",
  "veNFT-Boosted LP", "Gauge Voting LP", "veCRV-style LP", "Solidly-style LP",
  "Volatile Pair LP", "Stable Pair LP", "Tri-Pool LP", "Multi-Asset Pool",
  "Composable Pool", "Boosted Pool", "Linear Pool", "Weighted Pool",
  "Managed Pool", "Custom Curve Pool", "Hook-Enabled Pool", "Dynamic Fee Pool",
  "Range Order Pool", "Just-in-Time LP", "JIT Liquidity Page", "Solver Marketplace",
  "Order-Flow Auction Page", "Front-Running Protected Swap", "Anti-Sandwich Swap",
  "Limit-Order Book DEX", "Hybrid AMM Order Book", "Orderbook DEX Frontend",
  "Solana CLOB DEX", "Cosmos Orderbook DEX", "L2 Orderbook DEX",
  "Spot DEX Pro Mode", "Pro Trader Terminal", "Power-User DEX",
  "Mobile-First DEX", "One-Click Swap UI", "Beginner Swap UI",
  "Stablecoin Swap UI", "Memecoin Swap UI", "NFT-Token Swap UI",
  "Cross-Margin Spot+Perp", "Hybrid Spot+Perp DEX", "Auto-Hedging Swap",
  "Limit-Triggered Swap", "Conditional Swap", "Recurring Swap",
  "Subscription Swap", "Streaming Swap", "Continuous Rebalance Swap",
  "Index Token Swap", "Basket Swap UI", "Multi-Hop Swap Visualizer",
  "Path-Finder Swap", "Slippage Calculator Swap", "Price Impact Visualizer",
  "Liquidity Depth Chart", "Spot vs Pool Comparison", "DEX Health Page",
  "Pool Analytics Page", "LP Position Tracker", "LP P&L Calculator",
  "Impermanent Loss Calculator", "Fee Earnings Tracker", "Pool Reward Estimator",
];

const STAKING_VARIANTS: string[] = [
  "Native Staking", "Liquid Staking", "Restaking", "Liquid Restaking",
  "Validator Dashboard", "Operator Dashboard", "Delegation Portal",
  "Slashing Insurance", "Yield Comparison", "MEV-Boost Staking", "Solo Staking",
  "Pooled Staking", "Distributed Validator Staking", "DVT Cluster Page",
];

const LENDING_VARIANTS: string[] = [
  "Money Market", "Isolated Lending Market", "Permissioned Lending Market",
  "Real-World Asset Lending", "Treasury Bill Lending", "Stablecoin Lending",
  "BTC-Collateralized Loan", "ETH-Collateralized Loan", "LST-Collateralized Loan",
  "LRT-Collateralized Loan", "NFT-Collateralized Loan", "Undercollateralized Loan",
  "Credit Score Lending", "P2P Loan Marketplace", "Flash Loan Builder",
];

const PERP_VARIANTS: string[] = [
  "Perp DEX", "Cross-Margin Perp", "Isolated Margin Perp", "Funding Rate Tracker",
  "Auto-Hedge Perp", "Basis Trade Console", "Perp + Spot Hybrid",
  "Options + Perp Hybrid", "Decentralized Options DEX", "Predicted Funding Page",
];

/** CRYPTO_APPS final array — combinatorial expansion (Phase B → ~5,500). */
export const CRYPTO_APPS: CryptoLikeEntry[] = [
  // ── trading-dashboard: 120 tokens × 5 modes = 600 ──
  ...TOKENS_120.flatMap((t) =>
    TRADING_MODES_5.map((m) => ({
      name: `${t} ${m} Trading Dashboard`,
      archetype: "trading-dashboard",
      tags: ["crypto", "trading-dashboard", "defi", "dashboard"],
      scaffold: "next" as const,
    })),
  ),
  // ── defi-protocol: 80 protocols × 7 chains = 560 ──
  ...DEFI_PROTOCOLS.flatMap((p) =>
    CHAINS_7.map((chain) => ({
      name: `${chain} ${p}`,
      archetype: "defi-protocol",
      tags: ["crypto", "defi", "defi-protocol"],
      scaffold: "next" as const,
    })),
  ),
  // ── wallet-ui: 60 wallets × 9 personas = 540 ──
  ...WALLET_VARIANTS.flatMap((w) =>
    WALLET_PERSONAS_9.map((persona) => ({
      name: `${w} ${persona}`,
      archetype: "wallet-ui",
      tags: ["crypto", "wallet-ui"],
      // Wallet-connect demos / burners stay single-page even with persona overlay.
      scaffold: /Burner|Watch-Only|QR Signer|Air-Gapped/.test(w)
        ? ("vanilla" as const)
        : ("next" as const),
    })),
  ),
  // ── token-launch: 80 launches × 7 token types = 560 ──
  ...TOKEN_LAUNCHES.flatMap((tl) =>
    LAUNCH_TYPES_7.map((type) => ({
      name: `${type} ${tl}`,
      archetype: "token-launch",
      tags: ["crypto", "token-launch", "defi"],
      scaffold: /Calculator|Claim Portal|Snapshot Tool|Visualizer|Tracker$/.test(tl)
        ? ("vanilla" as const)
        : ("next" as const),
    })),
  ),
  // ── governance-portal: 80 archetypes × 7 ecosystems = 560 ──
  ...GOV_ARCHETYPES.flatMap((g) =>
    GOV_ECOSYSTEMS_7.map((eco) => ({
      name: `${eco} ${g}`,
      archetype: "governance-portal",
      tags: ["crypto", "governance-portal", "dashboard"],
      scaffold: "next" as const,
    })),
  ),
  // ── bridge-ui: 10 styles × 50 destinations = 500 ──
  ...BRIDGE_STYLES.flatMap((style) =>
    BRIDGE_DESTS.slice(0, 50).map((dest) => ({
      name: `${dest} ${style}`,
      archetype: "bridge-ui",
      tags: ["crypto", "bridge-ui", "defi"],
      scaffold: "next" as const,
    })),
  ),
  // ── dex-frontend: 80 dex × 7 chains = 560 ──
  ...DEX_FRONTENDS.flatMap((d) =>
    CHAINS_7.map((chain) => ({
      name: `${chain} ${d}`,
      archetype: "dex-frontend",
      tags: ["crypto", "dex-frontend", "defi"],
      scaffold: "next" as const,
    })),
  ),
  // ── staking: 90 tokens × 6 modes = 540 ──
  ...TOKENS_120.slice(0, 90).flatMap((t) =>
    STAKING_MODES_6.map((mode) => ({
      name: `${mode} ${t} Staking`,
      archetype: "staking",
      tags: ["crypto", "staking", "defi"],
      scaffold: "next" as const,
    })),
  ),
  // ── lending: 90 tokens × 6 modes = 540 ──
  ...TOKENS_120.slice(0, 90).flatMap((t) =>
    LENDING_MODES_6.map((mode) => ({
      name: `${mode} ${t} Lending Market`,
      archetype: "lending",
      tags: ["crypto", "lending", "defi"],
      scaffold: "next" as const,
    })),
  ),
  // ── perp-dex: 90 tokens × 6 modes = 540 ──
  ...TOKENS_120.slice(0, 90).flatMap((t) =>
    PERP_MODES_6.map((mode) => ({
      name: `${t} ${mode} Perp Terminal`,
      archetype: "perp-dex",
      tags: ["crypto", "perp-dex", "defi"],
      scaffold: "next" as const,
    })),
  ),
  // ── single-page utility tools (vanilla scaffold) — kept compact ──
  ...[
    "Wallet-Connect Demo Page", "Allocation Calculator", "Token Gate Checker",
    "Gas Fee Estimator", "Address Vanity Generator", "ENS Lookup Page",
    "Mnemonic Generator", "Ethereum Unit Converter", "Wei to ETH Converter",
    "Hex to UTF-8 Converter", "ABI Decoder", "Transaction Decoder",
    "Calldata Encoder", "EIP-712 Signer Tool", "Address Checksum Tool",
    "BIP-39 Seed Tool", "Keccak-256 Hasher", "Base58 Encoder",
    "Bech32 Encoder", "Bitcoin Address Generator",
  ].map((name) => ({
    name,
    archetype: "wallet-ui",
    tags: ["crypto", "wallet-ui", "tool"],
    scaffold: "vanilla" as const,
  })),
];

// ─── BASE_DAPPS ──────────────────────────────────────────────────
// Target ≥ 600. Base-specific variants of the archetypes above.

const BASE_GENERAL: string[] = [
  "Onchain Profile Hub", "Onchain Tipping Page", "Onchain Polls", "Onchain Reactions",
  "Onchain Comments", "Onchain Reviews", "Onchain Reputation", "Onchain Endorsements",
  "Onchain Quests", "Onchain Achievements", "Onchain Streaks", "Onchain Diary",
  "Onchain Memo", "Onchain Bookmark Hub", "Onchain Wishlist", "Onchain Reading List",
  "Onchain Music Likes", "Onchain Photo Likes", "Onchain Video Likes",
  "Onchain Petition", "Onchain Pledge", "Onchain Donation Page", "Onchain Crowdfund",
  "Onchain Subscription", "Onchain Membership", "Onchain RSVP", "Onchain Guestbook",
  "Onchain Visit Counter", "Onchain Check-in", "Onchain Geocache",
  "Onchain Treasure Hunt", "Onchain Scavenger Hunt", "Onchain Photo Contest",
  "Onchain Caption Contest", "Onchain Trivia", "Onchain Daily Question",
  "Onchain Word of the Day", "Onchain Habit Tracker", "Onchain Goal Tracker",
  "Onchain Mood Log", "Onchain Workout Log", "Onchain Run Log",
  "Onchain Cook Log", "Onchain Reading Log", "Onchain Sleep Log",
  "Onchain Spend Tracker", "Onchain Save Tracker", "Onchain Fitness Streak",
  "Onchain Meditation Streak", "Onchain Language Streak", "Onchain Practice Streak",
  "Onchain Anniversary Page", "Onchain Birthday Wishlist", "Onchain Gift Registry",
  "Onchain Wedding Page", "Onchain RSVP Page", "Onchain Event Page",
  "Onchain Conference Page", "Onchain Meetup Page", "Onchain Workshop Page",
];

const BASE_GAMES: string[] = [
  "Onchain Tic-Tac-Toe", "Onchain Connect Four", "Onchain Rock Paper Scissors",
  "Onchain Coin Flip", "Onchain Dice Roll", "Onchain Roulette", "Onchain Plinko",
  "Onchain Crash Game", "Onchain Slots", "Onchain Wheel Spin", "Onchain Mines",
  "Onchain Towers", "Onchain Limbo", "Onchain HiLo", "Onchain Blackjack",
  "Onchain Poker Heads-Up", "Onchain Texas Holdem", "Onchain Solitaire",
  "Onchain Word Hunt", "Onchain Word Chain", "Onchain Crosswords",
  "Onchain Sudoku", "Onchain 2048", "Onchain Snake", "Onchain Pong",
  "Onchain Asteroids", "Onchain Tetris", "Onchain Match-3", "Onchain Bubble Pop",
  "Onchain Memory Match", "Onchain Reaction Test", "Onchain Aim Trainer",
  "Onchain Typing Race", "Onchain Math Sprint", "Onchain Trivia Battle",
  "Onchain Drawing Battle", "Onchain Charades", "Onchain Pictionary",
  "Onchain Werewolf", "Onchain Mafia", "Onchain Among Us Lite",
  "Onchain Battleship", "Onchain Stratego", "Onchain Risk Lite",
  "Onchain Catan Lite", "Onchain Monopoly Lite", "Onchain Scrabble Lite",
  "Onchain Codenames Lite", "Onchain Gartic Lite", "Onchain Bingo",
  "Onchain Lottery", "Onchain Raffle", "Onchain Prediction Game",
  "Onchain Trading Cards", "Onchain Card Battler", "Onchain Auto-Chess",
  "Onchain Idle Clicker", "Onchain Tycoon", "Onchain Farm Sim",
  "Onchain City Sim", "Onchain Pet Sim",
];

const BASE_TIPPING: string[] = [
  "Creator Tip Jar", "Stream Tipping Overlay", "Profile Tip Button", "Coffee Tip Page",
  "Pay-What-You-Want Tip Page", "Tip Stream Live", "Tip Goal Tracker",
  "Top Tipper Leaderboard", "Tip Receipt Card", "Tip Memo Page",
  "Channel Tip Receiver", "Article Tip Button", "Comment Tip Button",
  "Reply Tip Button", "Reaction Tip Page", "Vote-Tip Combo",
  "Subscription Tip Tier", "One-Time Tip Page", "Recurring Tip Page",
  "Streamed Tip Page", "Onchain Honor System", "Onchain Honesty Box",
  "Tip Wall of Fame", "Top Project Tipper", "Tip-on-Mint Page",
  "Mint-and-Tip Combo", "Tip-Locked Content Page", "Tip-Gated Article",
  "Tip-Gated Video", "Tip-Gated Audio", "Tip-Gated Download",
  "Tip-First Article Page", "Tip-First Music Page", "Tip-First Photo Page",
  "Tip-Reward Quest", "Tip-to-Vote Page", "Tip-to-Comment Page",
  "Tip-to-Boost Page", "Tip-to-Feature Page", "Tip-to-Pin Page",
  "Tip-to-Highlight Page", "Top Earners This Week", "Top Tippers This Week",
  "Tipper Streak Tracker", "Tipper Reputation Page", "Tipper Onboarding Page",
  "Tip Receipt NFT Page", "Tip-Backed Membership Page", "Patreon-style Tip Tier",
  "Ko-fi-style Tip Page",
];

const BASE_BUILDER_QUESTS: string[] = [
  "Builder Quest Hub", "Builder Onboarding Path", "First-Tx Quest", "First-Mint Quest",
  "First-Swap Quest", "First-Bridge Quest", "First-Lend Quest", "First-Stake Quest",
  "First-Vote Quest", "Builder Achievement Wall", "Builder Streak Tracker",
  "Builder Leaderboard", "Builder Profile Page", "Builder Stat Page",
  "Builder Hall of Fame", "Builder Mentor Match", "Builder Skill Tree",
  "Hackathon Quest Page", "Hackathon Submission Page", "Hackathon Voting Page",
  "Hackathon Leaderboard", "Hackathon Project Wall", "Hackathon Sponsor Page",
  "Bounty Hunt Page", "Bounty Submission Page", "Bounty Leaderboard",
  "Onboarding Bounty Page", "Quest Reward Claim Page", "Quest Streak Page",
  "Quest Combo Tracker", "Quest Daily Login Page", "Quest Weekly Goal Page",
  "Quest Seasonal Page", "Quest Marathon Page", "Quest Fellowship Page",
  "Build-in-Public Diary", "Build-Log Wall", "Build-Log Streak",
  "Daily Build Counter", "Weekly Build Counter", "Monthly Build Counter",
  "Yearly Build Counter", "Repo-Linked Quest", "Commit-Linked Quest",
  "PR-Linked Quest", "Issue-Linked Quest", "Star-Linked Quest",
  "Onchain Resume Page", "Builder Onchain CV", "Builder Endorsement Page",
  "Builder Reference Page",
];

const BASE_LEADERBOARDS: string[] = [
  "Top Builders Leaderboard", "Top Tippers Leaderboard", "Top Voters Leaderboard",
  "Top Stakers Leaderboard", "Top Lenders Leaderboard", "Top Borrowers Leaderboard",
  "Top Traders Leaderboard", "Top Mints Leaderboard", "Top Collectors Leaderboard",
  "Top Quest Solvers Leaderboard", "Top Streak Holders Leaderboard",
  "Top Token Holders Leaderboard", "Top NFT Holders Leaderboard",
  "Top Frame Builders Leaderboard", "Top Mini-App Authors Leaderboard",
  "Top Open-Source Contributors Leaderboard", "Top Bug Hunters Leaderboard",
  "Top Reviewers Leaderboard", "Top Curators Leaderboard", "Top Influencers Leaderboard",
  "Top Channels Leaderboard", "Top Casts Leaderboard", "Top Replies Leaderboard",
  "Top Reactions Leaderboard", "Top Mentions Leaderboard", "Top Verified Profiles Leaderboard",
  "Top Volume Tokens Leaderboard", "Top Volume Pools Leaderboard",
  "Top APY Pools Leaderboard", "Top TVL Pools Leaderboard",
  "Top Trending Tokens Leaderboard", "Top Trending Mini-Apps Leaderboard",
  "Top Trending Frames Leaderboard", "Top Most-Active Wallets Leaderboard",
  "Top Whale Wallets Leaderboard", "Top Smart-Money Wallets Leaderboard",
  "Top Airdrop Hunters Leaderboard", "Top Yield Farmers Leaderboard",
  "Top Liquidity Providers Leaderboard", "Top Validators Leaderboard",
  "Top Operators Leaderboard", "Top Delegators Leaderboard",
  "Top Multisig Signers Leaderboard", "Top Governance Participants Leaderboard",
  "Top Voting Power Leaderboard", "Top Delegate Recipients Leaderboard",
  "Top Bridge Volume Leaderboard", "Top Cross-Chain Volume Leaderboard",
  "Top Onchain Streamers Leaderboard", "Top Onchain Subscribers Leaderboard",
];

const BASE_MINI_APPS: string[] = [
  "Polls Mini-App", "Tip Mini-App", "Mint Mini-App", "Trivia Mini-App",
  "Coin Flip Mini-App", "Dice Mini-App", "Plinko Mini-App", "Wheel Spin Mini-App",
  "Predict Mini-App", "Vote Mini-App", "Quest Mini-App", "Streak Mini-App",
  "Memo Mini-App", "Reaction Mini-App", "Comment Mini-App", "Endorse Mini-App",
  "Pledge Mini-App", "RSVP Mini-App", "Guestbook Mini-App", "Wishlist Mini-App",
  "Bookmark Mini-App", "Reading List Mini-App", "Music Pick Mini-App",
  "Photo Pick Mini-App", "Video Pick Mini-App", "Daily Word Mini-App",
  "Daily Trivia Mini-App", "Daily Doodle Mini-App", "Daily Poll Mini-App",
  "Daily Joke Mini-App", "Daily Tip Mini-App", "Daily Wisdom Mini-App",
  "Daily Quote Mini-App", "Daily Affirmation Mini-App", "Daily Question Mini-App",
  "Daily Habit Mini-App", "Daily Goal Mini-App", "Daily Streak Mini-App",
  "Word-of-the-Day Mini-App", "Number-of-the-Day Mini-App", "Card-of-the-Day Mini-App",
  "Track-of-the-Day Mini-App", "Photo-of-the-Day Mini-App", "Quote-of-the-Day Mini-App",
  "Mood-of-the-Day Mini-App", "Pick-Your-Side Mini-App", "Hot-or-Not Mini-App",
  "Battle Mini-App", "Versus Mini-App", "Match-Up Mini-App",
  "Survey Mini-App", "Quiz Mini-App", "Personality Test Mini-App",
  "Compatibility Test Mini-App", "Wordle-Lite Mini-App", "Connections-Lite Mini-App",
  "Spelling Bee Mini-App", "Crossword-Lite Mini-App", "Sudoku-Lite Mini-App",
  "2048-Lite Mini-App", "Snake-Lite Mini-App", "Tetris-Lite Mini-App",
  "Pong-Lite Mini-App", "Match-3 Mini-App", "Bubble Pop Mini-App",
  "Memory Mini-App", "Aim Trainer Mini-App", "Reaction Test Mini-App",
  "Typing Race Mini-App", "Math Sprint Mini-App", "Number Sequence Mini-App",
  "Pattern Recall Mini-App", "Color Match Mini-App", "Shape Match Mini-App",
  "Find Difference Mini-App", "Hidden Object Mini-App", "Word Search Mini-App",
  "Word Hunt Mini-App", "Word Chain Mini-App", "Word Ladder Mini-App",
];

const BASE_SMART_WALLET: string[] = [
  "Smart Wallet Onboarding", "Passkey Wallet Setup", "Sub-Account Manager",
  "Session Key Configurator", "Spending Limit Editor", "Daily Limit Editor",
  "Allowance Manager", "Approve-and-Use Console", "Magic Spend Demo",
  "Sponsored Tx Demo", "Paymaster Console", "Gas-Free Onboarding",
  "Recovery Setup Page", "Social Recovery Console", "Backup Codes Page",
  "Hardware Add-On Page", "Multi-Device Sync Page", "Device Approval Page",
  "Trusted Apps Page", "Connected dApps Manager", "Permission Audit Page",
  "Auto-Sign Rules Page", "Spend-Cap Rules Page", "Smart Wallet Recovery Wizard",
  "Identity Verification Page", "KYC-Lite Step Page", "Onchain Identity Setup",
  "ENS Setup for Smart Wallet", "Basenames Setup", "Avatar Picker for Smart Wallet",
  "Onchain Profile Setup", "Receive Page (Smart Wallet)", "Send Page (Smart Wallet)",
  "Swap Page (Smart Wallet)", "Stake Page (Smart Wallet)", "Bridge Page (Smart Wallet)",
  "Activity Feed (Smart Wallet)", "Notification Center (Smart Wallet)",
  "Family Wallet Console", "Kid Wallet Console", "Allowance Streamer Page",
  "Subscription Manager (Smart Wallet)", "Auto-Pay Page (Smart Wallet)",
  "Charity Auto-Donate Page", "Charity Receipt Page", "Tip-from-Wallet Page",
  "QR-Pay Page (Smart Wallet)", "Tap-to-Pay Page (Smart Wallet)",
  "POS Mode Page", "Merchant Page (Smart Wallet)", "Onchain Receipt Page",
];

const BASE_NFT_FLOWS: string[] = [
  "Open Edition Mint", "Limited Edition Mint", "1-of-1 Mint", "Generative Mint",
  "Reveal Mint", "Phased Mint", "Allowlist Mint", "Soulbound Mint",
  "Free Mint Page", "Gas-Sponsored Mint", "Frame Mint", "Mini-App Mint",
  "Coinbase Wallet Mint", "Smart-Wallet Mint", "Onchain Summer Mint",
  "Profile Pic Mint", "Album Cover Mint", "Album Drop Mint",
  "Concert Ticket Mint", "Event Ticket Mint", "Workshop Ticket Mint",
  "Membership Pass Mint", "Founder Pass Mint", "Creator Pass Mint",
  "Subscriber Pass Mint", "Holder-Only Mint", "Whitelist Mint",
  "Phygital Mint", "Photo Print Mint", "Limited Print Mint",
  "Sticker Pack Mint", "Trading Card Mint", "Skin Mint", "Skin Drop Page",
  "Digital Art Mint", "Music NFT Mint", "Audio Drop Mint",
  "Video NFT Mint", "Short Film Drop", "Documentary Drop",
  "Comic Issue Drop", "Manga Issue Drop", "Book Chapter Drop",
  "Article NFT Drop", "Tweet NFT Drop", "Cast NFT Drop",
  "Letter NFT Drop", "Diary Page Drop", "Photo Diary Drop",
  "Mood Board Drop", "Recipe Card Drop",
];

const BASE_CREATOR: string[] = [
  "Creator Profile Page", "Creator Subscription Page", "Creator Tipping Page",
  "Creator Mint Page", "Creator Drop Page", "Creator Album Page",
  "Creator Singles Page", "Creator EP Page", "Creator Episode Page",
  "Creator Episode Hub", "Creator Newsletter Page", "Creator Inbox",
  "Creator Live Page", "Creator Stream Page", "Creator Replay Page",
  "Creator Q&A Page", "Creator Office-Hours Page", "Creator Workshop Page",
  "Creator Cohort Page", "Creator Community Page", "Creator Members Page",
  "Creator Allowlist Page", "Creator Pre-Save Page", "Creator Pre-Drop Page",
  "Creator Discount Page", "Creator Coupon Page", "Creator Reward Page",
  "Creator Streak Page", "Creator Habit Page", "Creator Challenge Page",
  "Creator Bracket Page", "Creator Voting Page", "Creator Endorsement Page",
  "Creator Testimonial Page", "Creator Story Page", "Creator About Page",
  "Creator Press Page", "Creator Media Kit Page", "Creator Booking Page",
  "Creator Inquiry Page",
];

const BASE_PERPS: string[] = [
  "Base Perp Terminal", "Base Perp Pro Mode", "Base Perp Beginner Mode",
  "Base Perp Cross-Margin", "Base Perp Isolated Margin",
  "Base Perp Funding Rate Tracker", "Base Perp Liquidation Map",
  "Base Perp Open Interest Page", "Base Perp Heatmap", "Base Perp Volume Page",
  "Base Perp Top Positions", "Base Perp Whale Tracker",
  "Base Perp Auto-Hedge Page", "Base Perp Basis Trade Page",
  "Base Perp Strategy Builder", "Base Perp Backtester",
  "Base Perp Stop-Loss Builder", "Base Perp Take-Profit Builder",
  "Base Perp Bracket Order Page", "Base Perp Trailing Stop Page",
  "Base Perp Conditional Order Page", "Base Perp OCO Order Page",
  "Base Perp Iceberg Order Page", "Base Perp TWAP Order Page",
  "Base Perp Algo Order Console", "Base Perp Performance Page",
  "Base Perp P&L Calculator", "Base Perp Margin Calculator",
  "Base Perp Liquidation Calculator", "Base Perp Funding Calculator",
];

const BASE_PREDICTION: string[] = [
  "Prediction Market Frontend", "Sports Prediction Market", "Election Prediction Market",
  "Crypto Price Prediction", "Weather Prediction Market", "Box Office Prediction",
  "Award Show Prediction", "Tech Earnings Prediction", "IPO Date Prediction",
  "Hard Fork Date Prediction", "Halving Date Prediction", "Token Launch Date Prediction",
  "Bridge Launch Date Prediction", "Mainnet Launch Date Prediction",
  "Roadmap Milestone Prediction", "DAO Vote Outcome Prediction",
  "Chain TVL Prediction", "Stablecoin Market Cap Prediction",
  "Gas Price Prediction", "Active User Count Prediction", "Subnet Launch Prediction",
  "Game Outcome Prediction", "Tournament Bracket Prediction",
  "Conference Speaker Prediction", "Hackathon Winner Prediction",
  "Best-Of Award Prediction", "Yearly Recap Prediction",
  "Monthly Theme Prediction", "Daily Hot-Take Prediction",
  "Weekly Power-Ranking Prediction",
];

export const BASE_DAPPS: CryptoLikeEntry[] = [
  // ── base-app general: 60 × 7 personas = 420 ──
  ...BASE_GENERAL.flatMap((n) =>
    BASE_PERSONAS_7.map((p) => ({
      name: `${p} ${n}`,
      archetype: "base-app",
      tags: ["base-network", "crypto", "social"],
      scaffold: "next" as const,
    })),
  ),
  // ── base-onchain-game: 61 × 6 game-modes = 366 ──
  ...BASE_GAMES.flatMap((n) =>
    BASE_GAME_MODES_6.map((mode) => ({
      name: `${mode} ${n}`,
      archetype: "base-onchain-game",
      tags: ["base-network", "crypto", "game"],
      scaffold: "next" as const,
    })),
  ),
  // ── base-tipping: 50 × 7 personas = 350 ──
  ...BASE_TIPPING.flatMap((n) =>
    BASE_PERSONAS_7.map((p) => ({
      name: `${p} ${n}`,
      archetype: "base-tipping",
      tags: ["base-network", "crypto", "creator-economy"],
      scaffold: /Tip Jar|Coffee Tip|Stream Tipping|Tip Button|Memo Page/.test(n)
        ? ("vanilla" as const)
        : ("next" as const),
    })),
  ),
  // ── base-builder-quest: 51 × 7 personas = 357 ──
  ...BASE_BUILDER_QUESTS.flatMap((n) =>
    BASE_PERSONAS_7.map((p) => ({
      name: `${p} ${n}`,
      archetype: "base-builder-quest",
      tags: ["base-network", "crypto", "community"],
      scaffold: "next" as const,
    })),
  ),
  // ── base-leaderboard: 50 × 7 personas = 350 ──
  ...BASE_LEADERBOARDS.flatMap((n) =>
    BASE_PERSONAS_7.map((p) => ({
      name: `${p} ${n}`,
      archetype: "base-leaderboard",
      tags: ["base-network", "crypto", "dashboard"],
      scaffold: "next" as const,
    })),
  ),
  // ── base-mini-app: 80 × 5 hosts = 400 ──
  ...BASE_MINI_APPS.flatMap((n) =>
    BASE_HOSTS_5.map((host) => ({
      name: `${n} (${host})`,
      archetype: "base-mini-app",
      tags: ["base-network", "crypto", "social"],
      // Mini-apps render as a single page inside the frame host → vanilla.
      scaffold: "vanilla" as const,
    })),
  ),
  // ── smart-wallet: 51 × 7 personas = 357 ──
  ...BASE_SMART_WALLET.flatMap((n) =>
    BASE_PERSONAS_7.map((p) => ({
      name: `${p} ${n}`,
      archetype: "smart-wallet",
      tags: ["base-network", "crypto", "wallet-ui"],
      scaffold: "next" as const,
    })),
  ),
  // ── base-nft: 51 × 7 personas = 357 ──
  ...BASE_NFT_FLOWS.flatMap((n) =>
    BASE_PERSONAS_7.map((p) => ({
      name: `${p} ${n}`,
      archetype: "base-nft",
      tags: ["base-network", "crypto", "nft"],
      // Single-page mint pages → vanilla.
      scaffold: /Mint$|Drop$|Drop Page$|Mint Page$/.test(n)
        ? ("vanilla" as const)
        : ("next" as const),
    })),
  ),
  // ── base-creator-economy: 40 × 8 creator-tiers = 320 ──
  ...BASE_CREATOR.flatMap((n) =>
    CREATOR_TIERS_8.map((tier) => ({
      name: `${tier} ${n}`,
      archetype: "base-creator-economy",
      tags: ["base-network", "crypto", "creator-economy"],
      scaffold: "next" as const,
    })),
  ),
  // ── base-perpetuals: 30 × 12 leverage settings = 360 ──
  ...BASE_PERPS.flatMap((n) =>
    PERP_LEVERAGES_12.map((lev) => ({
      name: `${lev} ${n}`,
      archetype: "base-perpetuals",
      tags: ["base-network", "crypto", "perp-dex"],
      scaffold: "next" as const,
    })),
  ),
  // ── base-prediction-market: 30 × 10 themes = 300 ──
  ...BASE_PREDICTION.flatMap((n) =>
    PREDICTION_THEMES_10.map((theme) => ({
      name: `${theme} ${n}`,
      archetype: "base-prediction-market",
      tags: ["base-network", "crypto", "prediction-market"],
      scaffold: "next" as const,
    })),
  ),
  // ── base-defi (50) — Base-specific DeFi extensions ──
  ...[
    "Aerodrome-style ve(3,3) Dashboard", "Velodrome Mirror on Base",
    "Moonwell Lending UI", "Moonwell Borrow Console", "Compound III on Base",
    "Aave v3 on Base", "Sonne Finance UI", "Seamless Protocol UI",
    "Extra Finance UI", "Overnight Finance UI", "Stargate on Base",
    "Brett Memecoin Launchpad", "Base Memecoin Sniper", "Base Token Heatmap",
    "Base TVL Dashboard", "Base DEX Aggregator", "Base Cross-DEX Router",
    "Base Limit Order Book", "Base Stop-Loss Console", "Base DCA Plan",
    "Base Dollar-Cost-Average Bot", "Base Yield Farm Index", "Base Boosted Pool Dashboard",
    "Base Concentrated Liquidity Manager", "Base Range-Order Vault",
    "Base Leveraged ETH Vault", "Base Looping Calculator", "Base Health-Factor Monitor",
    "Base Liquidation Map", "Base Restaking Console",
    "Base LST Comparison Tool", "Base LRT Comparison Tool",
    "Base Stablecoin Yield Page", "Base Stable-Pool LP Page",
    "Base Stable-Coin Swap UI", "Base Bridge-Aggregator UI",
    "Base Onramp Comparison", "Base Off-Ramp Comparison",
    "Base Fiat-Onramp Hub", "Base Card Onramp Page",
    "Base Bank Onramp Page", "Base Apple-Pay Onramp Page",
    "Base Recurring Onramp Plan", "Base Subscription Onramp",
    "Base Treasury Diversifier", "Base Treasury Bond UI",
    "Base RWA Yield Page", "Base T-Bill Yield Page",
    "Base Real-Estate Yield Page", "Base Carbon-Credit Marketplace",
  ].flatMap((n) =>
    BASE_DEFI_DIMENSIONS_8.map((venue) => ({
      name: `${n} (${venue} edition)`,
      archetype: "base-defi",
      tags: ["base-network", "crypto", "defi"],
      scaffold: "next" as const,
    })),
  ),
];

// ─── NFT_PROJECTS ────────────────────────────────────────────────
// Target ≥ 800.

const NFT_MARKETPLACES: string[] = [
  "Generic NFT Marketplace", "Curated Art Marketplace", "Photography Marketplace",
  "Generative Art Marketplace", "1-of-1 Art Marketplace", "Music NFT Marketplace",
  "Audio Drop Marketplace", "Sample Pack Marketplace", "Video NFT Marketplace",
  "Short Film Marketplace", "Documentary Marketplace", "Streaming Drop Marketplace",
  "Sports Card Marketplace", "Trading Card Marketplace", "Collectibles Marketplace",
  "Comic Issue Marketplace", "Manga Issue Marketplace", "Book Chapter Marketplace",
  "Article NFT Marketplace", "Substack-style NFT Marketplace",
  "Domain Name Marketplace", "ENS Marketplace", "Basename Marketplace",
  "Tickets Marketplace", "Event Ticket Marketplace", "Concert Ticket Marketplace",
  "Conference Ticket Marketplace", "Workshop Ticket Marketplace",
  "Membership Pass Marketplace", "Creator Pass Marketplace", "Subscriber Pass Marketplace",
  "Game Item Marketplace", "Skin Marketplace", "Equipment Marketplace",
  "Real-Estate NFT Marketplace", "Auto-Title NFT Marketplace", "RWA NFT Marketplace",
  "Wine Cellar NFT Marketplace", "Watch NFT Marketplace", "Sneaker NFT Marketplace",
  "Luxury Goods NFT Marketplace", "Designer Item NFT Marketplace",
  "Auction House Marketplace", "Sealed-Bid NFT Marketplace", "English Auction NFT Marketplace",
  "Dutch Auction NFT Marketplace", "Reserve Price NFT Marketplace",
  "Fixed-Price NFT Marketplace", "Bid-Only NFT Marketplace", "Offer-Only NFT Marketplace",
  "Counter-Offer NFT Marketplace", "Negotiation NFT Marketplace",
  "Royalty-First NFT Marketplace", "Royalty-Optional NFT Marketplace",
  "Creator-First NFT Marketplace", "Curator-First NFT Marketplace",
  "Community-Curated NFT Marketplace", "DAO-Curated NFT Marketplace",
  "Editorial NFT Marketplace", "Magazine NFT Marketplace", "Catalog NFT Marketplace",
];

const NFT_GENRES: string[] = [
  "Anime", "Manga", "Comic Book", "Cyberpunk", "Steampunk", "Fantasy", "Sci-Fi",
  "Pixel Art", "Voxel Art", "Vector Art", "Photography", "Street Photography",
  "Wildlife Photography", "Portrait Photography", "Landscape Photography",
  "Abstract Art", "Surreal Art", "Pop Art", "Minimalist", "Brutalist",
  "Y2K", "Vaporwave", "Synthwave", "Lo-fi", "Glitch Art",
  "AI Generative", "Algorithmic Art", "Math Art", "Fractal Art", "Generative Plotter",
  "Hand-Drawn", "Watercolor", "Oil Paint Style", "Ink", "Charcoal",
  "Collage", "Mixed Media", "3D Sculpture", "Voxel Sculpture", "Voxel Architecture",
  "Architectural Render", "Interior Render", "Product Render", "Concept Art",
  "Character Design", "Mecha", "Monster Design", "Creature Design", "Vehicle Design",
  "World-Building", "Map Art", "Cartography", "Iconography", "Heraldry",
  "Calligraphy", "Type Art", "Logo Drop", "Sticker Pack", "Emote Pack",
  "Reaction Pack", "Avatar Pack", "Frame Pack", "Cover Pack", "Wallpaper Pack",
  "Lock Screen Pack", "Theme Pack", "UI Skin Pack", "App Icon Pack",
  "Cursor Pack", "Mouse Trail Pack", "Sound Pack", "Loop Pack", "Stem Pack",
  "Drum Kit Pack", "Synth Pack", "Vocal Pack", "FX Pack", "Field Recording Pack",
  "Ambient Pack", "Chiptune Pack", "Lofi Pack",
];

const NFT_MINTS: string[] = NFT_GENRES.map((g) => `${g} Mint Page`);

const NFT_GALLERIES: string[] = [
  ...NFT_GENRES.slice(0, 60).map((g) => `${g} Gallery`),
  "Multi-Collection Gallery", "Auction-Live Gallery", "New-Drop Gallery",
  "Trending-Now Gallery", "Recently-Sold Gallery", "Top-Volume Gallery",
  "Top-Floor Gallery", "Highest-Bid Gallery", "Curated Editor's Pick Gallery",
  "Community Pick Gallery", "DAO Pick Gallery", "Creator Spotlight Gallery",
  "Artist Profile Gallery", "Collector Profile Gallery", "Holder Profile Gallery",
  "Wall Display Gallery", "Frame TV Display Gallery", "Mobile Lock Screen Gallery",
  "Slideshow Gallery", "Spatial Gallery", "AR Gallery", "VR Gallery",
];

const NFT_RARITY_TOOLS: string[] = [
  "Rarity Calculator", "Rarity Score Explorer", "Trait Frequency Page",
  "Rarity Tier Page", "Top-Rare Holders Page", "Rarest-of-Collection Page",
  "Trait Combination Explorer", "Trait Value Page", "Trait Conflict Checker",
  "Trait Floor Page", "Trait Floor Comparison", "Rarity Sniper Page",
  "Rarity Watchlist", "Rarity Alert Page", "Rarity Rank Diff Page",
  "Rarity vs Floor Page", "Rarity Heatmap", "Rarity Distribution Chart",
  "Rarity Rebalance Page", "Trait-Distribution Page", "Trait-Set Reveal Page",
  "Reveal Countdown Page", "Reveal Animation Page", "Reveal Replay Page",
  "Holder Rarity Stats", "Most-Rare Holder Page", "Rarity Leaderboard",
  "Collection Diff Page", "Rarity-Based Pricing Page", "Floor-Aware Rarity Page",
  "Real-Time Rarity Page", "Rarity Sub-Set Page", "Rarity Cluster Page",
  "Trait Cluster Map", "Outfit Rarity Page", "Background Rarity Page",
  "Accessory Rarity Page", "Pose Rarity Page", "Eye Rarity Page",
  "Mouth Rarity Page", "Hair Rarity Page", "Skin Rarity Page",
  "Type Rarity Page", "Edition Rarity Page", "Series Rarity Page",
  "Cohort Rarity Page", "Drop Rarity Page", "Phase Rarity Page",
  "Allowlist Rarity Page", "Rarity Score Embed",
  "Custom Rarity Formula Builder", "Rarity Methodology Page",
  "Rarity Voting Page", "Community Rarity Score", "DAO Rarity Score",
  "Off-chain Rarity Cache", "Cached Rarity API Console", "Rarity Diff Notifier",
  "Rarity Snapshot Page", "Rarity Snapshot Schedule", "Rarity Snapshot Export",
];

const NFT_STAKE: string[] = [
  "NFT Staking Vault", "NFT Yield Farm", "NFT-to-Token Reward Page",
  "NFT-to-Points Reward Page", "Staking Tier Page", "Staking Multiplier Page",
  "Locked Stake Page", "Long-Term Stake Page", "Cooldown-Stake Page",
  "Boosted Stake Page", "Staking Rewards Calculator", "Staking APR Page",
  "Staking Leaderboard", "Staking Streak Page", "Staking Streak Bonus",
  "Stake-to-Earn Page", "Stake-to-Vote Page", "Stake-to-Mint Page",
  "Stake-to-Whitelist Page", "Stake-to-Boost Page", "Stake-to-Highlight Page",
  "Vault Strategy Page", "Vault Compare Page", "Vault Performance Page",
  "Vault Risk Page", "Vault Diversification Page", "Vault Multi-Collection Page",
  "Vault Multi-Reward Page", "Vault Auto-Compound Page",
  "Vault Withdraw Page", "Vault Deposit Page", "Vault Activity Page",
  "Vault Fee Page", "Vault Treasury Page", "Vault Snapshot Page",
  "Vault Token Page", "Vault Receipt Page", "Vault Stats Page",
  "Vault Insurance Page", "Vault Safety Module Page", "Vault Health Page",
  "Stake Migration Page", "Stake Re-Allocation Page", "Stake Auto-Re-Stake Page",
  "Stake Withdrawal Queue Page", "Stake Cooldown Status Page",
  "Stake Slashing Page", "Stake Penalty Page", "Stake Reward History Page",
  "Stake Reward Claim Page", "Stake Tax Receipt Page",
  "Stake Activity Feed", "Stake Dashboard", "Stake Mobile Page",
  "Stake Onboarding Page", "Stake Tutorial Page",
  "Stake FAQ Page", "Stake Help Center", "Stake Support Page",
  "Stake Onboarding Wizard",
];

const NFT_AIRDROPS: string[] = [
  "Airdrop Claim Portal", "Snapshot-Based Airdrop", "Activity-Based Airdrop",
  "Holder-Based Airdrop", "Multi-Wallet Airdrop", "Soulbound Airdrop",
  "Quest-Based Airdrop", "Streak-Based Airdrop", "Time-Locked Airdrop",
  "Vested Airdrop", "Cliff Airdrop", "Linear Airdrop",
  "Tiered Airdrop", "Allowlist Airdrop", "Whitelist Airdrop",
  "OG Airdrop", "Founder Airdrop", "Loyalty Airdrop",
  "Activity Score Airdrop", "Trade Volume Airdrop", "Stake Volume Airdrop",
  "Liquidity Provider Airdrop", "Voter Airdrop", "Delegate Airdrop",
  "Governance Participation Airdrop", "Frame Activity Airdrop",
  "Mini-App Activity Airdrop", "Quest-Solver Airdrop", "Hackathon Airdrop",
  "Bug Bounty Airdrop", "Open-Source Contributor Airdrop",
  "Discord Member Airdrop", "Telegram Member Airdrop", "Twitter Follower Airdrop",
  "Farcaster Follower Airdrop", "Subscriber Airdrop", "Newsletter Airdrop",
  "Podcast Listener Airdrop", "Stream Watcher Airdrop", "Reader Airdrop",
  "Caster Airdrop", "Replier Airdrop", "Reactor Airdrop",
  "Tipper Airdrop", "Tippee Airdrop", "Reviewer Airdrop",
  "Curator Airdrop", "Endorser Airdrop", "Pledger Airdrop",
  "Refer-a-Friend Airdrop", "Multi-Referral Airdrop",
  "Daily-Login Airdrop", "Weekly-Login Airdrop", "Quest-Streak Airdrop",
  "Habit-Streak Airdrop", "Goal-Streak Airdrop",
  "Random-Drop Airdrop", "Lottery Airdrop", "Raffle Airdrop",
  "Surprise Airdrop", "Stealth Airdrop",
];

const GENERATIVE_ART: string[] = [
  "Algorithmic Mosaic", "Voronoi Diagram", "Truchet Tiles", "Flow Field Art",
  "Reaction-Diffusion", "Cellular Automata", "Strange Attractor", "Lorenz Attractor",
  "Moiré Pattern", "Op-Art Pattern", "Plotter Drawing", "Penrose Tiling",
  "L-System Tree", "Fractal Tree", "Mandelbrot Set", "Julia Set",
  "Koch Snowflake", "Sierpinski Triangle", "Sierpinski Carpet", "Hilbert Curve",
  "Peano Curve", "Dragon Curve", "Cantor Set", "Spirograph Pattern",
  "Lissajous Pattern", "Polygon Tessellation", "Hex Tessellation", "Spiral Pattern",
  "Wave Interference", "Sand Pendulum", "Chladni Pattern", "Standing Wave Pattern",
  "Particle Flow", "Boid Flock Art", "Slime Mold Network", "Diffusion Pattern",
  "Lichtenberg Figure", "Crystal Growth", "Snowflake Generator", "Cloud Generator",
  "Marble Texture", "Wood Grain Generator", "Granite Texture", "Sky Generator",
  "Sea Foam Generator", "Galaxy Generator", "Star Field", "Constellation Map",
  "Planet Surface Map", "Map Continent Generator", "Cave System Generator",
  "Island Generator", "City Map Generator", "Maze Generator",
  "Pixel Landscape", "Pixel Cityscape", "Pixel Forest", "Pixel Mountain",
  "Voxel Castle", "Voxel Tree", "Voxel Mountain", "Voxel Cityscape",
  "Generative Portrait", "Generative Mask", "Generative Helmet", "Generative Armor",
  "Generative Outfit", "Generative Patch", "Generative Sticker", "Generative Emoji",
  "Generative Pattern", "Generative Wallpaper", "Generative Cover",
  "Generative Logo", "Generative Glyph", "Generative Rune",
  "Generative Symbol", "Generative Sigil", "Generative Crest", "Generative Banner",
  "Generative Frame", "Generative Border",
];

const PFP_THEMES: string[] = [
  "Cyberpunk Avatars", "Mecha Pilots", "Anime Heroes", "Manga Villains",
  "Steampunk Inventors", "Fantasy Knights", "Wizards Collection",
  "Dragon Riders", "Vampire Court", "Werewolf Pack", "Goblin Crew",
  "Space Marines", "Astronaut Crew", "Alien Diplomats", "Pirate Crew",
  "Ninja Clan", "Samurai Lords", "Viking Raiders", "Celtic Druids",
  "Egyptian Gods", "Greek Heroes", "Roman Legion", "Norse Gods",
  "Cowboy Cohort", "Outlaw Posse", "Spy Network", "Detective Agency",
  "Diner Crew", "Coffee Crew", "Surf Crew", "Skater Crew",
  "Punk Rockers", "Hip-Hop Crew", "Rock Stars", "Pop Idols",
  "Indie Band", "DJ Crew", "Producer Crew", "Streamer Crew",
  "Hacker Collective", "Crypto Punks Tribute", "Pixel Royals", "Glitch Spirits",
  "Vapor Spirits", "Lo-fi Listeners", "Coffee Bean Folk", "Cat Lovers",
  "Dog Lovers", "Bird Watchers", "Frog Choir", "Mushroom Folk",
  "Forest Spirits", "Ocean Spirits", "Desert Nomads", "Mountain Climbers",
  "City Dwellers", "Office Workers", "Library Mice", "Bookworm Brigade",
  "Tea Society", "Wine Enthusiasts", "Whiskey Club", "Cocktail Crew",
  "Foodie Crew", "Chef Brigade", "Baker Brigade", "Farmer Coalition",
  "Garden Society", "Flower Children", "Plant Parents", "Mushroom Hunters",
  "Bee Keepers", "Butterfly Catchers", "Star Gazers", "Astronomers Guild",
  "Math Wizards", "Code Wizards", "Robot Builders", "AI Researchers",
];

const NFT_MUSIC: string[] = [
  "Album NFT Drop", "Single NFT Drop", "EP NFT Drop", "Demo NFT Drop",
  "Remix NFT Drop", "Cover NFT Drop", "Live Set NFT Drop",
  "Concert Recording NFT", "Studio Session NFT", "Acoustic Set NFT",
  "Beat NFT Drop", "Loop NFT Drop", "Stem NFT Drop", "Sample NFT Drop",
  "Vocal NFT Drop", "Drum NFT Drop", "Synth NFT Drop", "FX NFT Drop",
  "Field Recording NFT", "Ambient NFT Drop",
  "Lo-fi NFT Pack", "Chiptune NFT Pack", "Synthwave NFT Pack",
  "Hip-Hop NFT Pack", "House NFT Pack", "Techno NFT Pack",
  "Trance NFT Pack", "Drum & Bass NFT Pack", "Garage NFT Pack",
  "Dubstep NFT Pack", "Trap NFT Pack", "R&B NFT Pack",
  "Soul NFT Pack", "Jazz NFT Pack", "Funk NFT Pack", "Disco NFT Pack",
  "Reggae NFT Pack", "Ska NFT Pack", "Punk NFT Pack",
  "Indie NFT Pack", "Folk NFT Pack", "Country NFT Pack",
  "Bluegrass NFT Pack", "Classical NFT Pack", "Opera NFT Pack",
  "Choral NFT Pack", "Orchestral NFT Pack", "Soundtrack NFT Pack",
  "Score NFT Pack", "Game OST NFT Pack",
];

const NFT_DOMAINS: string[] = [
  ".eth Domain Registry", ".base Domain Registry", ".sol Domain Registry",
  ".lens Domain Registry", ".bnb Domain Registry", ".btc Domain Registry",
  ".op Domain Registry", ".arb Domain Registry", ".degen Domain Registry",
  ".punk Domain Registry", ".farcaster Domain Registry", ".mfer Domain Registry",
  ".dao Domain Registry", ".x Domain Registry", ".id Domain Registry",
  "ENS Profile Page", "Basenames Profile Page", "SNS Profile Page",
  "Lens Handle Page", "Farcaster Handle Page", ".eth Manager Console",
  "Bulk Domain Manager", "Domain Renewal Page", "Domain Auction Page",
  "Sealed-Bid Domain Auction", "Domain Sniper", "Watchlist Domain Page",
  "Domain Trends Page", "Domain Floor Page", "Domain Sales Feed",
  "Domain Holder Stats", "Multi-Domain Resolver", "Domain Verifier",
  "Onchain DNS Tool", "Subdomain Issuer", "Subdomain Marketplace",
  "Subdomain Auction", "Domain-Linked Profile", "Domain-Linked Page",
];

const NFT_MEMBERSHIPS: string[] = [
  "Creator Membership Pass", "Founder Pass NFT", "Subscriber Pass NFT",
  "Patron Pass NFT", "Insider Pass NFT", "Early Access Pass",
  "VIP Lounge Pass", "Backstage Pass NFT", "Workshop Pass NFT",
  "Cohort Pass NFT", "Office-Hours Pass NFT", "Q&A Pass NFT",
  "Discord Access Pass", "Telegram Access Pass", "Group-Chat Access Pass",
  "Private Channel Pass", "Members-Only Stream Pass", "Members-Only Article Pass",
  "Members-Only Video Pass", "Members-Only Podcast Pass",
  "Newsletter Subscriber Pass", "Magazine Subscriber Pass",
  "Library Pass NFT", "Course Pass NFT", "Bootcamp Pass NFT",
  "Cohort Bootcamp Pass", "Mentorship Pass NFT", "Coaching Pass NFT",
  "Therapy Pass NFT", "Wellness Pass NFT", "Gym Pass NFT",
  "Yoga Studio Pass", "Climbing Gym Pass", "Pool Pass NFT",
  "Sauna Pass NFT", "Spa Pass NFT", "Lounge Pass NFT",
  "Beach Club Pass NFT", "Ski Pass NFT", "Resort Pass NFT",
  "Hotel Pass NFT", "Airport Lounge Pass NFT", "Coworking Pass NFT",
  "Office-Day Pass NFT", "Library Day Pass NFT", "Studio Day Pass NFT",
  "Lab Day Pass NFT", "Garden Day Pass NFT", "Park Day Pass NFT",
  "Museum Pass NFT",
];

const NFT_TICKETING: string[] = [
  "Concert Ticket NFT", "Festival Ticket NFT", "Conference Ticket NFT",
  "Workshop Ticket NFT", "Bootcamp Ticket NFT", "Hackathon Ticket NFT",
  "Meetup Ticket NFT", "Sports Game Ticket NFT", "Theatre Ticket NFT",
  "Comedy Show Ticket NFT", "Open-Mic Ticket NFT", "Karaoke Ticket NFT",
  "Movie Premiere Ticket NFT", "Screening Ticket NFT", "Watch Party Ticket NFT",
  "Esports Match Ticket NFT", "Tournament Ticket NFT", "Bracket Ticket NFT",
  "Convention Ticket NFT", "Comic-Con Ticket NFT", "Anime-Con Ticket NFT",
  "Tech Summit Ticket NFT", "Founder Summit Ticket NFT", "DAO Summit Ticket NFT",
  "Music Festival Ticket NFT", "Wine Tasting Ticket NFT", "Beer Tasting Ticket NFT",
  "Tea Tasting Ticket NFT", "Coffee Tasting Ticket NFT",
  "Cooking Class Ticket NFT", "Painting Class Ticket NFT", "Pottery Class Ticket NFT",
  "Yoga Class Ticket NFT", "Pilates Class Ticket NFT", "Boxing Class Ticket NFT",
  "Climbing Class Ticket NFT", "Surf Class Ticket NFT", "Ski Class Ticket NFT",
  "Sauna Session Ticket NFT", "Spa Session Ticket NFT", "Massage Session Ticket NFT",
  "Therapy Session Ticket NFT", "Coaching Session Ticket NFT",
  "Mentorship Session Ticket NFT", "Workshop Session Ticket NFT",
  "Office-Hour Session Ticket NFT", "Q&A Session Ticket NFT", "Lecture Ticket NFT",
  "Tour Ticket NFT", "Boat Tour Ticket NFT", "Walking Tour Ticket NFT",
];

const NFT_RWA: string[] = [
  "Wine Cellar NFT", "Whiskey Cask NFT", "Watch Title NFT", "Sneaker Title NFT",
  "Designer Bag NFT", "Designer Watch NFT", "Designer Jacket NFT", "Designer Sneaker NFT",
  "Trading Card NFT (RWA)", "Sports Card NFT (RWA)", "Coin Title NFT",
  "Stamp Title NFT", "Vintage Comic NFT", "Vintage Toy NFT",
  "Action Figure NFT", "Vinyl Record NFT", "Cassette NFT", "VHS NFT",
  "Real-Estate Title NFT", "Land Title NFT", "Time-Share NFT",
  "Vehicle Title NFT", "Boat Title NFT", "Aircraft Title NFT",
  "Solar Farm Share NFT", "Wind Farm Share NFT", "Battery Farm Share NFT",
  "Royalty Share NFT", "Music Royalty NFT", "Film Royalty NFT",
  "Book Royalty NFT", "Patent Royalty NFT", "Trademark Royalty NFT",
  "Domain Royalty NFT", "Brand Royalty NFT", "Game Royalty NFT",
  "App Royalty NFT", "Newsletter Royalty NFT", "Podcast Royalty NFT",
  "Channel Royalty NFT",
];

const NFT_GAME_ITEMS: string[] = [
  "Sword NFT", "Shield NFT", "Bow NFT", "Wand NFT", "Staff NFT",
  "Helm NFT", "Armor NFT", "Boots NFT", "Cloak NFT", "Ring NFT",
  "Amulet NFT", "Potion NFT", "Scroll NFT", "Relic NFT", "Rune NFT",
  "Gem NFT", "Mount NFT", "Pet NFT", "Companion NFT", "Familiar NFT",
  "Skin NFT", "Outfit NFT", "Mask NFT", "Hat NFT", "Glasses NFT",
  "Tattoo NFT", "Emblem NFT", "Banner NFT", "Flag NFT", "Crest NFT",
  "Land NFT", "Plot NFT", "Estate NFT", "Castle NFT", "Tower NFT",
  "Mine NFT", "Forge NFT", "Workshop NFT", "Lab NFT", "Library NFT",
  "Vehicle NFT (Game)", "Ship NFT (Game)", "Spaceship NFT", "Mech NFT",
  "Drone NFT", "Robot NFT", "Mecha NFT", "Buggy NFT", "Bike NFT", "Car NFT",
];

export const NFT_PROJECTS: CryptoLikeEntry[] = [
  // ── nft-marketplace: 61 × 7 themes = 427 ──
  ...NFT_MARKETPLACES.flatMap((n) =>
    NFT_THEMES_7.map((theme) => ({
      name: `${theme} ${n}`,
      archetype: "nft-marketplace",
      tags: ["nft", "marketplace", "e-commerce"],
      scaffold: "next" as const,
    })),
  ),
  // ── nft-mint-page: 81 × 5 drop stages = 405 ──
  ...NFT_MINTS.flatMap((n) =>
    NFT_DROP_STAGES_5.map((stage) => ({
      name: `${stage} ${n}`,
      archetype: "nft-mint-page",
      tags: ["nft", "nft-mint-page", "creator-economy"],
      scaffold: "vanilla" as const,
    })),
  ),
  // ── nft-gallery: 82 × 5 viewing modes = 410 ──
  ...NFT_GALLERIES.flatMap((n) =>
    NFT_VIEW_MODES_5.map((mode) => ({
      name: `${mode} ${n}`,
      archetype: "nft-gallery",
      tags: ["nft", "nft-gallery"],
      scaffold: "next" as const,
    })),
  ),
  // ── nft-rarity-explorer: 61 × 7 rarities = 427 ──
  ...NFT_RARITY_TOOLS.flatMap((n) =>
    NFT_RARITIES_7.map((r) => ({
      name: `${r}-Tier ${n}`,
      archetype: "nft-rarity-explorer",
      tags: ["nft", "nft-rarity-explorer", "tool"],
      scaffold: /Reveal|Snapshot|Calculator|Embed|Watchlist|Alert/.test(n)
        ? ("vanilla" as const)
        : ("next" as const),
    })),
  ),
  // ── nft-stake: 60 × 7 modes = 420 ──
  ...NFT_STAKE.flatMap((n) =>
    NFT_STAKE_MODES_7.map((mode) => ({
      name: `${mode} ${n}`,
      archetype: "nft-stake",
      tags: ["nft", "nft-stake", "defi"],
      scaffold: "next" as const,
    })),
  ),
  // ── nft-airdrop: 61 × 7 strategies = 427 ──
  ...NFT_AIRDROPS.flatMap((n) =>
    NFT_AIRDROP_MODES_7.map((mode) => ({
      name: `${mode} ${n}`,
      archetype: "nft-airdrop",
      tags: ["nft", "nft-airdrop", "creator-economy"],
      scaffold: "vanilla" as const,
    })),
  ),
  // ── generative-art: 82 × 5 styles = 410 ──
  ...GENERATIVE_ART.flatMap((n) =>
    GEN_ART_STYLES_5.map((style) => ({
      name: `${style} ${n}`,
      archetype: "generative-art",
      tags: ["nft", "generative-art", "creative"],
      scaffold: "vanilla" as const,
    })),
  ),
  // ── profile-pic-collection: 79 × 5 audiences = 395 ──
  ...PFP_THEMES.flatMap((n) =>
    PFP_AUDIENCES_5.map((aud) => ({
      name: `${aud} ${n}`,
      archetype: "profile-pic-collection",
      tags: ["nft", "profile-pic-collection", "creator-economy"],
      scaffold: "next" as const,
    })),
  ),
  // ── nft-music: 50 × 8 formats = 400 ──
  ...NFT_MUSIC.flatMap((n) =>
    NFT_MUSIC_FORMATS_8.map((fmt) => ({
      name: `${fmt} ${n}`,
      archetype: "nft-music",
      tags: ["nft", "nft-music", "creator-economy"],
      scaffold: "vanilla" as const,
    })),
  ),
  // ── nft-domains: 39 × 10 TLDs = 390 ──
  ...NFT_DOMAINS.flatMap((n) =>
    NFT_DOMAIN_TLDS_10.map((tld) => ({
      name: `${tld} ${n}`,
      archetype: "nft-domains",
      tags: ["nft", "nft-domains", "tool"],
      scaffold: "next" as const,
    })),
  ),
  // ── nft-membership-pass: 50 × 8 tiers = 400 ──
  ...NFT_MEMBERSHIPS.flatMap((n) =>
    MEMBERSHIP_TIERS_8.map((tier) => ({
      name: `${tier} ${n}`,
      archetype: "nft-membership-pass",
      tags: ["nft", "nft-membership-pass", "creator-economy"],
      scaffold: "next" as const,
    })),
  ),
  // ── nft-event-ticketing: 51 × 8 contexts = 408 ──
  ...NFT_TICKETING.flatMap((n) =>
    TICKETING_CONTEXTS_8.map((ctx) => ({
      name: `${ctx} ${n}`,
      archetype: "nft-event-ticketing",
      tags: ["nft", "nft-event-ticketing", "booking"],
      scaffold: "next" as const,
    })),
  ),
  // ── nft-real-world-asset: 40 × 10 asset classes = 400 ──
  ...NFT_RWA.flatMap((n) =>
    RWA_ASSET_CLASSES_10.map((cls) => ({
      name: `${cls} ${n}`,
      archetype: "nft-real-world-asset",
      tags: ["nft", "nft-real-world-asset", "marketplace"],
      scaffold: "next" as const,
    })),
  ),
  // ── nft-game-item: 50 × 8 slots = 400 ──
  ...NFT_GAME_ITEMS.flatMap((n) =>
    GAME_ITEM_SLOTS_8.map((slot) => ({
      name: `${slot} ${n}`,
      archetype: "nft-game-item",
      tags: ["nft", "nft-game-item", "game"],
      scaffold: "next" as const,
    })),
  ),
];
