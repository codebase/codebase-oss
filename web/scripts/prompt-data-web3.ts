/**
 * Broad web3 surfaces beyond Crypto/Base/NFT (which Group 1 already
 * owns). Sub-leaves: dao, decentralized-storage, decentralized-identity,
 * decentralized-social, oracle, cross-chain, l2-tools, prediction-market,
 * on-chain-analytics, smart-contract-dev.
 *
 * Generation shape: each entry is a (protocol, archetype) pair; the
 * `web3Prompts` generator in generate-prompts.ts cross-products entries
 * with WEB3_VARIANTS to produce ~12 prompts per entry. Floor target is
 * 500 per sub-leaf.
 */

import type { ScaffoldId } from '../lib/promptTagCatalog';

export interface Web3Entry {
  protocol: string;
  archetype: string; // sub-leaf tag, e.g. 'dao', 'decentralized-storage'
  tags: string[];    // extra tags beyond [web3, archetype]
  scaffold: ScaffoldId;
}

export interface Web3Variant {
  suffix: string;       // appended to entry.protocol → unique title
  scaffold?: ScaffoldId; // override entry default
  describe: (e: Web3Entry) => string;
  build: (e: Web3Entry, stack: string) => string;
  extraTags?: string[];
}

// ─── Sub-leaf entries ────────────────────────────────────────────

const DAO: Web3Entry[] = [
  'Compound Governor', 'Aave Governance', 'Uniswap DAO', 'MakerDAO Council',
  'ENS DAO', 'Optimism Collective', 'Arbitrum DAO', 'Gitcoin DAO',
  'Lido DAO', 'Curve DAO', 'BanklessDAO', 'Friends With Benefits',
  'Krause House', 'Constitution DAO', 'PleasrDAO', 'NounsDAO',
  'MolochDAO', 'MetaCartel', 'Shapeshift DAO', 'Index Coop',
  'Balancer DAO', 'Yearn DAO', 'Tally Governance', 'Snapshot Space',
  'Aragon Court', 'DAOhaus', 'Colony Network', 'Charm Finance DAO',
  'PartyDAO', 'JuiceboxDAO', 'Llama Treasury', 'Coordinape Circle',
  'Sismo Group', 'Mirror Subscriber', 'Otherside DAO', 'Aavegotchi DAO',
  'PoolTogether DAO', 'GnosisDAO', 'SafeDAO', 'Synthetix Council',
  'Velodrome DAO', 'Aerodrome Council', 'Convex DAO', 'StakeDAO',
  'Frax DAO', 'Pendle DAO', 'Origin DAO', 'BarnBridge DAO',
  'KlimaDAO', 'OlympusDAO',
].map((p) => ({ protocol: p, archetype: 'dao', tags: ['governance'], scaffold: 'next' as ScaffoldId }));

const STORAGE: Web3Entry[] = [
  'IPFS Pinning Service', 'Filecoin Deal Maker', 'Arweave Permanent Storage',
  'Storj Distributed Bucket', 'Sia File Cloud', 'Crust Network Pin',
  'Pinata Studio', 'Web3.Storage Console', 'NFT.Storage Manager',
  'Lighthouse Encryption Vault', 'Bundlr Upload Hub', 'Akord Encrypted Drive',
  'Codex Censorship-Resistant Files', 'Skynet Portal', 'Swarm Bee Node',
  'Greenfield Object Store', 'Ceramic Stream', 'OrbitDB Browser',
  'Textile Buckets', 'Powergate Hot/Cold', 'Estuary Pinning',
  'Anyone Storage Gateway', 'KuboBox Node Manager', 'Helia Web Node',
  'GlitterFinance Mirror', 'Ardrive Permanent Folder', 'Fleek Hosting',
  '4everland Storage', 'Tableland SQLite Layer', 'Chainsafe Files',
  'Spheron Storage', 'Magic Square Files', 'Cloudless Notes',
  'Lit Encrypted Vault', 'Cere Network Drive', 'Genaro Eden Wallet',
  'BTFS Box', 'Tron Storage Hub', 'Tanssi Storage Lane', 'Iagon Drive',
  'Kosen Cold Storage', 'Carbonchain Files', 'NEAR Filecoin Bridge',
  'Solana Shadow Drive', 'Aleph.im Storage', 'Holepunch Hyperdrive',
  'Vana Personal Data Vault', 'Spice Storage Hub', 'Dataverse Linkspace',
  'Codestone Backup',
].map((p) => ({ protocol: p, archetype: 'decentralized-storage', tags: ['storage'], scaffold: 'next' as ScaffoldId }));

const IDENTITY: Web3Entry[] = [
  'ENS Name Manager', 'Basenames Studio', 'Lens Profile', 'Farcaster Profile',
  'Sismo Badges', 'Worldcoin Verifier', 'Galxe Quest Profile', 'Rabbithole Hero',
  'Disco Backpack', 'Spruce ID Wallet', 'BrightID Verifier', 'Idena Trust Card',
  'Civic Identity Pass', 'Polygon ID Wallet', 'Verite Credentials',
  'Veramo Issuer', 'KILT Attestation', 'Ontology DID Tool',
  'Sovrin Wallet', 'TrustChain Verifier', 'Selfkey Identity', 'Verida Vault',
  'Gun.eco Profile', '3Box Hub', 'IDX Settings', 'CyberConnect Profile',
  'Mask Network Pass', 'POAP Collector', 'Galxe Passport', 'Layer3 Cube Wallet',
  'Otterspace Badge Issuer', 'Soulbound Tokens Console', 'Ethereum Attestation Index',
  'Optimism Citizen Card', 'Linea Onchain ID', 'Zora Profile', 'NEAR Account',
  'Cosmos KeyChain', 'Tezos Profile Tool', 'Fluence Identity', 'Rotki Privacy Profile',
  'Olas Personhood Console', 'Anytype Identity Vault', 'Klima Personal Footprint Card',
  'Idea Markets Profile', 'Subsquid Index Profile', 'Fileverse Persona',
  'XMTP Inbox Profile', 'Mascara WalletConnect Profile', 'Ceramic IDX Identity',
  'Rai Reputation Wall',
].map((p) => ({ protocol: p, archetype: 'decentralized-identity', tags: ['identity'], scaffold: 'next' as ScaffoldId }));

const DSOCIAL: Web3Entry[] = [
  'Lens Hey Client', 'Farcaster Warpcast Clone', 'Nostr Damus Web', 'Mirror Publisher',
  'Lenster Feed', 'Orb Social App', 'Buttrfly Reader', 'Yup Social Hub',
  'Bluesky Web Client', 'Friend Tech Studio', 'Phaver Cross-Post', 'CyberConnect Hub',
  'Snapchain Stream', 'Anytype Stream', 'Subspace Feed', 'Permaweb Mirror',
  'PicoChat Channel', 'Stealthchat Reader', 'XMTP Messenger', 'Wallchat Threads',
  'Push Channel App', 'Hive Frontend', 'Alpha Social Studio', 'Rektguy Feed',
  'Audius Socialite', 'Towns Chat', 'Zora Comments Surface', 'Coinvise Drops',
  'Rally Creator Hub', 'Fanmarketcap Feed', 'GoodGhosting Circle', 'Lit Encrypted Posts',
  'Status Messenger', 'Session Messenger', 'Nostros Mobile', 'Coracle Relay',
  'Damus Highlights', 'Snort Feed', 'Iris Social', 'Plebbit Forum',
  'Cloutgarden Feed', 'Dripster Tipping', 'Boom Stories', 'Talent Protocol Network',
  'Common Ground Community', 'Disco Social Pages', 'Tribe Chat App', 'Fiat Coffee Lounge',
  'Newcoin Composer', 'Anchor Discussions',
].map((p) => ({ protocol: p, archetype: 'decentralized-social', tags: ['social'], scaffold: 'next' as ScaffoldId }));

const ORACLE: Web3Entry[] = [
  'Chainlink Price Feed', 'Pyth Oracle Console', 'RedStone Oracle Studio', 'API3 dAPI Manager',
  'Tellor Reporter', 'UMA Optimistic Oracle', 'DIA Asset Feed', 'Band Protocol Studio',
  'Witnet Bridge', 'Supra Oracle', 'Chronicle Oracle', 'eOracle Feed',
  'Switchboard Aggregator', 'Razor Network Validator', 'Flare State Connector', 'Stork Network Console',
  'Reality.eth Question Hub', 'Kleros Oracle Court', 'Hop Bridge Oracle', 'Streamr Oracle Stream',
  'Provable Oracle', 'OracleSwap Book', 'Brightlink Aggregator', 'Solana Pyth Lazer Feed',
  'Coinbase Oracle Feed', 'Nest Oracle Reporter', 'Empiric Cairo Oracle', 'Acurast Compute Oracle',
  'Lit Action Oracle', 'Gelato Oracle Job', 'Compound v3 Price Console', 'Aave Reserve Oracle',
  'Synthetix Off-Chain Aggregator', 'Maker OSM Oracle', 'GMX Pricing Console', 'Perpetual Oracle Console',
  'dYdX Index Console', 'Lyra Vol Oracle', 'Rage Trade Oracle', 'Mango Index Console',
  'Curve Crypto Oracle', 'Balancer Weighted Oracle', 'Ribbon Theta Oracle', 'Pyth Lazer Pull-Based Console',
  'Truflation Inflation Oracle', 'OG Labs Oracle', 'Pragma Oracle Cairo', 'Kaiko Aggregator',
  'OurNet Oracle Hub', 'Hyperion Oracle Bridge',
].map((p) => ({ protocol: p, archetype: 'oracle', tags: ['oracle', 'data-visualization'], scaffold: 'next' as ScaffoldId }));

const XCHAIN: Web3Entry[] = [
  'LayerZero Bridge', 'Wormhole Portal', 'Across Bridge', 'Hop Protocol UI',
  'Stargate Cross-Chain', 'Synapse Bridge', 'Connext Express Bridge', 'cBridge Console',
  'Multichain Router', 'Allbridge Hub', 'Squid Router', 'Socket Router',
  'LiFi Aggregator', 'Bungee Refuel Tool', 'Rango Cross-Chain Swap', 'Symbiosis Cross-Chain',
  'Orbiter Finance Bridge', 'Mayan Swap', 'Debridge Console', 'Synapse Trace Explorer',
  'Polygon Bridge', 'Arbitrum Bridge', 'Optimism Gateway', 'zkSync Bridge',
  'Linea Bridge', 'Scroll Bridge', 'Mantle Bridge', 'Mode Bridge',
  'Blast Bridge', 'Base Bridge', 'opBNB Bridge', 'Avalanche Bridge',
  'Cosmos IBC Console', 'Osmosis IBC Hub', 'Polkadot XCM Studio', 'Kusama XCM Studio',
  'Axelar Cross-Chain Console', 'Router Protocol Console', 'Gravity Bridge', 'Thorchain Swap',
  'Maya Protocol Swap', 'Chainflip Swap', 'Squid Live Tracker', 'XY Finance Hub',
  'OmniBTC Hub', 'Catalyst Cross-Chain Swap', 'StratosOmni Bridge', 'Jumper Bridge Studio',
  'BridgeWalker Console', 'Galaxe Cross-Chain Quest',
].map((p) => ({ protocol: p, archetype: 'cross-chain', tags: ['bridge', 'crypto'], scaffold: 'next' as ScaffoldId }));

const L2: Web3Entry[] = [
  'Optimism Rollup Explorer', 'Arbitrum Sequencer Status', 'Base Block Explorer', 'zkSync Era Explorer',
  'Linea Status Console', 'Scroll zkEVM Explorer', 'Polygon zkEVM Status', 'Mantle Indexer',
  'Mode Sequencer Explorer', 'Blast Status Console', 'Manta Pacific Explorer', 'Taiko Block Explorer',
  'Boba Sequencer Status', 'Metis Layer-2 Console', 'Loopring Block Explorer', 'StarkNet Block Explorer',
  'StarkEx Witness Explorer', 'Polygon Miden Status', 'Aleo Snark Explorer', 'Aztec Sandbox Console',
  'Risc Zero Bonsai Console', 'Succinct Plonky Explorer', 'EigenDA Status', 'Celestia Namespace Console',
  'Avail Light Client', 'Near Rollup-as-a-Service', 'Scroll Bridge Status', 'Polygon Avail Console',
  'Optimism Superchain Explorer', 'Conduit Rollup Studio', 'Caldera Rollup Console', 'Stackr ZK Explorer',
  'AltLayer Console', 'Gelato Rollup Studio', 'Sequence Rollup Console', 'Espresso Sequencer Status',
  'Astria Sequencer Console', 'EigenLayer Restake Console', 'Kelp DAO Restake Studio', 'Renzo Restake Hub',
  'Etherfi Restake Console', 'Puffer Restake Studio', 'Swell L2 Console', 'Eclipse SVM Explorer',
  'Sei Parallel Block Explorer', 'Movement Move-VM Status', 'Initia L1 Console', 'Berachain Status',
  'Monad Block Explorer', 'Mira State Explorer',
].map((p) => ({ protocol: p, archetype: 'l2-tools', tags: ['developer-tools', 'analytics'], scaffold: 'next' as ScaffoldId }));

const PMARKET: Web3Entry[] = [
  'Polymarket Election Tracker', 'Augur Outcome Market', 'Manifold Markets Hub', 'Kalshi Market Hub',
  'Hedgehog Market Console', 'Predict.it Tracker', 'Forebot Market Hub', 'Limitless Markets',
  'PredictionStrike Live', 'Insight Prediction Market', 'Insufi Market', 'BetSwap Market Console',
  'Drift Predictions', 'Stake Predictions', 'Hxro Market Console', 'BSX Predictions',
  'Vela Predictions', 'Mantle Predictions', 'Zeta Predictions', 'Carrot Predictions',
  'Election Live Tracker', 'Crypto Markets Tracker', 'Sports Markets Tracker', 'Pop-Culture Markets',
  'Macro Markets Tracker', 'Tech IPO Markets', 'Fed Decision Markets', 'Earnings Markets',
  'Box-Office Markets', 'Awards-Season Markets', 'Music Charts Markets', 'World Cup Markets',
  'Olympics Markets', 'NFL Predictions', 'NBA Predictions', 'MLB Predictions',
  'NHL Predictions', 'Esports Markets', 'Crypto Token Listing Markets', 'Founders Markets',
  'AI Benchmark Markets', 'Conditional Funding Market', 'Climate Markets Hub', 'Geopolitics Markets',
  'Pandemic Markets', 'Roe v Wade Markets', 'SCOTUS Markets', 'Election College Markets',
  'Polymarket Mobile Tracker', 'Kalshi Trader Pro',
].map((p) => ({ protocol: p, archetype: 'prediction-market', tags: ['markets'], scaffold: 'next' as ScaffoldId }));

const OCANALYTICS: Web3Entry[] = [
  'Etherscan Block Explorer', 'Arbiscan Explorer', 'Basescan Explorer', 'Polygonscan Explorer',
  'Solscan Explorer', 'BscScan Explorer', 'Snowtrace Explorer', 'FTMScan Explorer',
  'Optimistic Etherscan', 'Linea Explorer Console', 'Dune Dashboard Studio', 'Flipside Crypto Studio',
  'Footprint Analytics Studio', 'Token Terminal Console', 'DeFiLlama Dashboard', 'Nansen Wallet Profiler',
  'Zerion Wallet Tracker', 'DeBank Multi-Chain Console', 'Arkham Intelligence Console', 'Chainalysis Explorer',
  'Merkle Science Explorer', 'TRM Labs Console', 'Elliptic Investigator', 'Crystal Blockchain Console',
  'Rotki Personal Console', 'Octav Wallet Console', 'Zapper Wallet Console', 'CoinTracker Tax Console',
  'Koinly Tax Studio', 'TokenTax Studio', 'CryptoTrader.Tax Console', 'Etherspot Profile',
  'Mempool Explorer', 'OKLink Explorer', 'Nicehash Pool Explorer', 'Rated Validator Console',
  'beaconcha.in Validator Console', 'Etherscan Watch List', 'Crystal Wallet Score', 'Polygon Activity Heatmap',
  'NFT Floor Tracker', 'Whale Alerts Console', 'Glassnode Studio', 'IntoTheBlock Console',
  'Skew Crypto Console', 'Coinglass Liquidations', 'Velo Data Console', 'Coinroutes Console',
  'CoinMarketCap Data Studio', 'CoinGecko Studio',
].map((p) => ({ protocol: p, archetype: 'on-chain-analytics', tags: ['analytics', 'data-visualization'], scaffold: 'next' as ScaffoldId }));

const SCDEV: Web3Entry[] = [
  'Foundry Project Studio', 'Hardhat Console', 'Truffle Suite Hub', 'Remix IDE Web',
  'Brownie Console', 'Ape Framework Studio', 'Tenderly Debug Console', 'Slither Static Analyzer',
  'Mythril Audit Studio', 'Halmos Symbolic Console', 'Echidna Fuzzer Console', 'Manticore Console',
  'Certora Prover Studio', 'Scribble Annotator', 'OpenZeppelin Defender', 'Forta Detection Console',
  'Phalcon Tracer Console', 'Code4rena Audit Hub', 'Sherlock Audit Console', 'Cantina Audit Console',
  'Spearbit Workspace', 'Solidity Visualizer', 'EthTx Tracer', 'Hashex Decoder',
  'OnceUponABit Decoder', 'Etherscan Verifier Studio', 'Contract Reader UI', 'Solady Library Browser',
  'OpenZeppelin Wizard', 'thirdweb Studio', 'Crossmint Console', 'Alchemy Explorer Studio',
  'QuickNode Console', 'Infura Studio', 'Moralis Studio', 'NodeReal Console',
  'Blockdaemon Console', 'Pocket Network Console', 'Ankr RPC Console', 'Chainstack Console',
  'Gelato Functions Studio', 'Defender Sentinel Console', 'Tenderly Action Console', 'Phylax Sentinel Hub',
  'Swissborg Sentinel Console', 'Etherspot SDK Studio', 'Lit Action Studio', 'Anvil Forge Console',
  'Dapp Tools Console', 'Vyper IDE Studio',
].map((p) => ({ protocol: p, archetype: 'smart-contract-dev', tags: ['developer-tools'], scaffold: 'next' as ScaffoldId }));

export const WEB3_ENTRIES: Web3Entry[] = [
  ...DAO, ...STORAGE, ...IDENTITY, ...DSOCIAL, ...ORACLE,
  ...XCHAIN, ...L2, ...PMARKET, ...OCANALYTICS, ...SCDEV,
];

// ─── Variants ────────────────────────────────────────────────────
// 12 variants × 50 entries × 10 sub-leaves = 6,000 prompts total,
// which puts every sub-leaf at 600 (well above the 500 floor).

export const WEB3_VARIANTS: Web3Variant[] = [
  {
    suffix: 'Dashboard',
    extraTags: ['dashboard', 'analytics'],
    describe: (e) => `${e.protocol} live dashboard with key metrics, charts, and connected-wallet personalization.`,
    build: (e, stack) => `Build a ${e.protocol} dashboard. ${stack}

Features:
- Connected-wallet header with ENS/Basenames/Lens resolution and chain badge
- KPI cards for the protocol's domain-specific metrics with sparkline trends
- Primary chart with date-range and series toggle, fed from on-chain or oracle data
- Secondary chart correlating two related metrics
- Address watchlist with diff-since-last-visit highlighting
- Dark-mode-first design with monospace addresses and short-hash truncation`,
  },
  {
    suffix: 'Explorer',
    extraTags: ['developer-tools'],
    describe: (e) => `${e.protocol} block / transaction / object explorer with deep-link search.`,
    build: (e, stack) => `Build a ${e.protocol} explorer. ${stack}

Features:
- Search bar that resolves address, tx hash, block, and ENS/Basenames
- Result page with full byte-decoded payloads and transfer-event timeline
- Recent-activity feed paginated and filterable by event type
- Copy-anywhere helpers for hashes, calldata, ABI fragments
- Verified-contract source viewer with tabs per file
- Dark-mode dev-tool aesthetic; mobile collapses table to cards`,
  },
  {
    suffix: 'Manager',
    extraTags: ['admin', 'crud'],
    describe: (e) => `${e.protocol} admin manager for resources owned by the connected account.`,
    build: (e, stack) => `Build a ${e.protocol} manager. ${stack}

Features:
- Resource list scoped to the connected wallet, with create / edit / delete actions
- Action confirmation modal showing tx hash + chain explorer link
- Pending-tx tray with optimistic UI and revert-on-failure
- Bulk-action toolbar with multi-select + signature batching
- History tab listing past actions with filter by event type and date range
- Defensive empty states explaining what a non-owner sees`,
  },
  {
    suffix: 'Monitor',
    extraTags: ['monitoring', 'analytics'],
    describe: (e) => `${e.protocol} status monitor with health gauges and alerting.`,
    build: (e, stack) => `Build a ${e.protocol} monitor. ${stack}

Features:
- Status panel with green/amber/red gauges per subsystem and uptime ribbon
- Alert rules with channel selector (email/webhook/Telegram/Lens DM)
- Incident timeline correlating on-chain events with alert firings
- Latency / failure / throughput charts with configurable windows
- Read-only public link toggle for sharing a snapshot
- Mobile push surface with deep-link back to the alert in app`,
  },
  {
    suffix: 'Mobile App',
    extraTags: ['mobile-app'],
    scaffold: 'react',
    describe: (e) => `${e.protocol} mobile companion app focused on at-a-glance state and notifications.`,
    build: (e, stack) => `Build a ${e.protocol} mobile companion. ${stack}

Features:
- Three-tab nav: Home / Activity / Settings, vertical-thumb-friendly layout
- Home shows user-relevant cards (positions, votes, claims, drops)
- Activity is a scrollable feed of past tx and notifications
- Settings includes wallet connect, notification toggles, and theme
- Pull-to-refresh on Home and Activity
- Bottom action sheet for the most common single action (e.g. claim, sign, vote)`,
  },
  {
    suffix: 'Embed Widget',
    extraTags: ['components', 'utility'],
    scaffold: 'vanilla',
    describe: (e) => `${e.protocol} embeddable widget — drop into any blog, docs, or marketing site.`,
    build: (e, stack) => `Build a ${e.protocol} embed widget. ${stack}

Features:
- Single-file widget with ESM and IIFE builds, ≤30kb gzipped
- Configurable via data-attributes (data-network, data-theme, data-account)
- Default light theme, optional dark via prefers-color-scheme or attribute
- Renders gracefully without web3 — CTA "Connect" appears only when needed
- Iframe and same-origin variants; strict CSP friendly
- Demo page showing markup snippets for blog, docs, and Notion embeds`,
  },
  {
    suffix: 'Admin Console',
    extraTags: ['admin', 'internal-tool'],
    describe: (e) => `${e.protocol} privileged admin console for protocol stewards.`,
    build: (e, stack) => `Build a ${e.protocol} admin console. ${stack}

Features:
- Role-gated home page that bounces non-admins to a public read-only view
- Parameter editor with diff-against-current and proposal-builder integration
- Treasury / multisig overview with pending-execution queue
- User & contract block-list with reason-required append-only log
- Audit history with attestations from each privileged action
- Hard-confirm modal on any irreversible action (with typing-the-name guard)`,
  },
  {
    suffix: 'Analytics',
    extraTags: ['analytics', 'data-visualization'],
    describe: (e) => `${e.protocol} analytics studio with composable queries and saved boards.`,
    build: (e, stack) => `Build a ${e.protocol} analytics studio. ${stack}

Features:
- Query editor with parameterized SQL-over-events and saved snippets
- Board layout with drag-resize widgets per query
- Public-share link with read-only mode and snapshot timestamp
- Forking: any board can be cloned into the user's workspace
- Side-by-side compare view between two saved board versions
- CSV / PNG export per widget; full-board PDF export`,
  },
  {
    suffix: 'CLI Companion',
    extraTags: ['developer-tools', 'utility'],
    scaffold: 'vanilla',
    describe: (e) => `${e.protocol} command-line companion site — copy-pasteable invocations and a flag explorer.`,
    build: (e, stack) => `Build a ${e.protocol} CLI companion site. ${stack}

Features:
- Searchable command index with synopsis, flags, and example output
- Live config builder that writes a TOML / JSON config from a form
- "Ready-to-paste" code block with copy button per command
- Recipe gallery: common multi-step workflows pre-wired
- Side panel with the user's preferred RPC + key alias (kept in localStorage)
- Single-page, no framework boot — opens fast from a developer's terminal-spawned tab`,
  },
  {
    suffix: 'Marketplace',
    extraTags: ['marketplace', 'e-commerce'],
    describe: (e) => `${e.protocol} marketplace surfacing items, listings, or services priced in protocol units.`,
    build: (e, stack) => `Build a ${e.protocol} marketplace. ${stack}

Features:
- Catalog with thumbnail, title, on-chain proof badge, and price in protocol units
- Filter sidebar including chain, currency, attribute facet, and verified-only toggle
- Detail page with provenance trail, on-chain history, and "buy" path
- Seller profile with reputation score, response time, and past listings
- Watchlist with floor-change alert opt-in
- Bidding flow (where applicable) with auto-bid up to a cap`,
  },
  {
    suffix: 'Wallet Integration',
    extraTags: ['developer-tools'],
    describe: (e) => `${e.protocol} wallet-integration playground — try every signing path before shipping.`,
    build: (e, stack) => `Build a ${e.protocol} wallet integration playground. ${stack}

Features:
- Connector picker (injected, WalletConnect v2, Coinbase Smart Wallet, embedded)
- Method explorer for read calls, signed messages, EIP-712 typed data, and tx
- Result panel with raw response, decoded fields, and copy-as-snippet buttons
- Network switcher with auto-add for non-default chains
- Error catalog: every common reason, what to display, what to retry
- Dark dev-tool theme with monospace results pane`,
  },
  {
    suffix: 'Notifications Center',
    extraTags: ['notifications'],
    describe: (e) => `${e.protocol} notifications center grouping alerts by topic and channel.`,
    build: (e, stack) => `Build a ${e.protocol} notifications center. ${stack}

Features:
- Topic graph: subscribe to specific protocols, addresses, or event types
- Channel grid: push, email, Telegram, Lens DM, XMTP, webhook, ENS notifications
- Per-channel rate limits with a quiet-hours range
- Inbox view with collapsible threads per topic and read/unread state
- Snooze controls and digest mode (hourly / daily / weekly summaries)
- Audit trail showing which alert was sent, when, where, and the trigger`,
  },
];
