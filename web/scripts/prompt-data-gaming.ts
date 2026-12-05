/**
 * Gaming-family templates (esports, web3-gaming, MMO/tabletop/card/retro,
 * streaming, mobile, news). Adds 12 variants per entry × 50 entries × 10
 * sub-leaves = ~6,000 prompts. Floor target is 500 per sub-leaf.
 *
 * `web3-gaming` lives here, not in prompt-data-crypto.ts, because it
 * shares the gaming variant shape (Hub / Tournament / Inventory / etc.)
 * rather than the crypto variant shape (Dashboard / Marketplace / etc.).
 * Cross-tag with `crypto` and `nft` is applied per-entry where relevant.
 */

import type { ScaffoldId } from '../lib/promptTagCatalog';

export interface GamingEntry {
  title: string;       // base name, e.g. "League of Legends"
  archetype: string;   // sub-leaf tag
  tags: string[];      // extra tags
  scaffold: ScaffoldId;
}

export interface GamingVariant {
  suffix: string;
  scaffold?: ScaffoldId;
  describe: (e: GamingEntry) => string;
  build: (e: GamingEntry, stack: string) => string;
  extraTags?: string[];
}

const make = (
  archetype: string,
  tags: string[],
  scaffold: ScaffoldId,
  titles: string[],
): GamingEntry[] => titles.map((title) => ({ title, archetype, tags, scaffold }));

// ─── Sub-leaf entries (50 each) ──────────────────────────────────

const ESPORTS = make('esports', ['gaming'], 'next', [
  'League of Legends Worlds', 'Dota 2 The International', 'CS2 Major', 'Valorant Champions Tour',
  'Apex Legends Global Series', 'Overwatch League', 'Fortnite Champion Series', 'Rocket League Championship',
  'Rainbow Six Invitational', 'Call of Duty League', 'PUBG Global Championship', 'Mobile Legends MPL',
  'Honor of Kings KPL', 'Free Fire World Series', 'Wild Rift Icons', 'Halo Championship Series',
  'StarCraft II GSL', 'Smash Ultimate Summit', 'Tekken World Tour', 'Street Fighter Capcom Cup',
  'Hearthstone Masters', 'TFT Set Championship', 'Pokémon Worlds', 'Magic the Gathering Pro Tour',
  'iRacing World Championship', 'Sim Racing F1 Esports', 'NBA 2K League', 'FIFA eWorld Cup',
  'Madden Championship', 'Brawl Stars Championship', 'Clash Royale League', 'Auto Chess Championship',
  'Gran Turismo World Series', 'Beat Saber Championship', 'Trackmania Cup', 'Chess World Rapid',
  'Lichess Titled Arena', 'Bot Battle Bombcrypto Cup', 'Splitgate Pro Series', 'Naraka Bladepoint Championship',
  'Marvel Snap Twisting Cup', 'Among Us North American Championship', 'Fall Guys Knockout', 'Zenless Zone Zero Showdown',
  'Genshin Impact Theatre Tournament', 'Honkai Star Rail Tournament', 'Diablo IV Gauntlet Cup', 'World of Warcraft AWC',
  'Black Desert Mobile Cup', 'Lost Ark Showdown',
]);

const WEB3GAMING = make('web3-gaming', ['gaming', 'web3', 'crypto'], 'next', [
  'Axie Infinity Origin', 'Pixels Farm', 'Big Time Auction', 'Illuvium Overworld',
  'Star Atlas Galactic Marketplace', 'Gods Unchained', 'Splinterlands', 'Decentraland Plaza',
  'The Sandbox Land Hub', 'Otherside Otherdeed Map', 'Yuga Labs HV-MTL Hangar', 'Wreck League',
  'Parallel TCG', 'Champions Tactics Lobby', 'Ronin Saga', 'Aavegotchi Realm',
  'Nyan Heroes Garage', 'Shrapnel Marketplace', 'Mocaverse Profile', 'Avalanche Subnet Hub',
  'Beam Game Hub', 'Treasure DAO Hub', 'Bridgeworld Legions', 'Smolverse Profile',
  'Wilder World Wheels', 'CryptoUnicorns Stable', 'Cradles Companion App', 'Off the Grid HQ',
  'Sipher Atlas', 'My Pet Hooligan Garage', 'Nine Chronicles Outpost', 'Crabada Mine',
  'BitCity Builder', 'Crypto Royale Lobby', 'Boomland Heroes', 'Cyberkongz Marketplace',
  'Pirate Nation Tavern', 'Heroes of Mavia Base', 'War of Crowns Lobby', 'World of Solana Profile',
  'StarHeroes Garage', 'Vulcanverse Map', 'NFT Worlds Studio', 'Earn Alliance Hub',
  'Edenbrawl Lobby', 'Galaxy Fight Club', 'Gaimin Gladiators Profile', 'Realm Hopper Map',
  'Realms of Ruin Map', 'Ember Sword Land Hub', 'Phantom Galaxies Cockpit',
]);

const MMO = make('mmo-tools', ['gaming'], 'next', [
  'World of Warcraft Guild Hub', 'Final Fantasy XIV Free Company', 'Guild Wars 2 Crew', 'Lost Ark Roster',
  'Albion Online Guild', 'Black Desert Online Guild', 'New World Faction Hub', 'Elder Scrolls Online Guild',
  'Old School RuneScape Clan', 'RuneScape 3 Clan', 'EVE Online Corp', 'Star Wars: The Old Republic Guild',
  'TERA Eternal Hub', 'Aion Legion', 'Lineage II Clan', 'Tibia Guild',
  'Ragnarok Online Guild', 'Phantasy Star Online Team', 'Mortal Online II Guild', 'Wurm Online Settlement',
  'Path of Exile League Hub', 'Diablo IV Clan', 'Throne and Liberty Guild', 'Blue Protocol Guild',
  'Crimson Desert Guild', 'Pantheon Rise of the Fallen Guild', 'Ashes of Creation Guild', 'Camelot Unchained Guild',
  'Pax Dei Settlement', 'Riders of Icarus Guild', 'Bless Unleashed Guild', 'TalesRunner Crew',
  'Maplestory Guild', 'Maplestory 2 Guild', 'Vindictus Guild', 'Mabinogi Family',
  'EVE Echoes Corp', 'Albion Online Faction', 'Conan Exiles Clan', 'ARK Survival Tribe',
  'Valheim Crew Hall', 'Once Human Camp', 'V Rising Castle', 'Smalland Tribe',
  'Lord of the Rings Online Kinship', 'Dungeons and Dragons Online Guild', 'Star Citizen Org', 'Foxhole Regiment',
  'EVE Online Alliance', 'Ashes of Creation Caravan',
]);

const SPEEDRUN = make('speedrun', ['gaming', 'utility'], 'vanilla', [
  'Super Mario 64 Splits', 'Ocarina of Time Splits', 'Majoras Mask Splits', 'Wind Waker Splits',
  'Twilight Princess Splits', 'Skyward Sword Splits', 'Breath of the Wild Splits', 'Tears of the Kingdom Splits',
  'Mega Man X Splits', 'Sonic the Hedgehog Splits', 'Hollow Knight Splits', 'Celeste Splits',
  'Cuphead Splits', 'Hades Splits', 'Dark Souls Splits', 'Dark Souls II Splits',
  'Dark Souls III Splits', 'Bloodborne Splits', 'Elden Ring Splits', 'Sekiro Splits',
  'Resident Evil 4 Splits', 'Resident Evil Village Splits', 'Doom Eternal Splits', 'Quake Splits',
  'Half-Life 2 Splits', 'Portal Splits', 'Portal 2 Splits', 'Half-Life Splits',
  'GoldenEye 007 Splits', 'Metroid Prime Splits', 'Metroid Dread Splits', 'Super Metroid Splits',
  'Castlevania Symphony of the Night Splits', 'Crash Bandicoot Splits', 'Spyro Splits', 'Banjo Kazooie Splits',
  'Banjo Tooie Splits', 'Conkers Bad Fur Day Splits', 'Mario Kart Splits', 'Mario Galaxy Splits',
  'Mario Galaxy 2 Splits', 'Mario Odyssey Splits', 'Pokémon Red Splits', 'Pokémon Crystal Splits',
  'Pokémon Emerald Splits', 'Pokémon Platinum Splits', 'Final Fantasy VI Splits', 'Final Fantasy VII Splits',
  'Chrono Trigger Splits', 'EarthBound Splits',
]);

const STREAMING = make('game-streaming', ['gaming', 'media'], 'next', [
  'Twitch Live Hub', 'YouTube Gaming Live', 'Kick Studio', 'Trovo Live',
  'Facebook Gaming Live', 'Rumble Gaming Channel', 'Caffeine Live Hub', 'Streamlabs Console',
  'OBS Cloud Companion', 'Restream Multistream Console', 'Loola Live Studio', 'StreamElements Studio',
  'Crowdcontrol Console', 'StreamYard Companion', 'Twitch Highlight Editor', 'YouTube Shorts Cutter',
  'Clip Champ Companion', 'Discord Activities Lobby', 'Twitch Predictions Hub', 'Twitch Polls Hub',
  'Hype Train Tracker', 'Subscriber Heatmap', 'Donation Goal Tracker', 'Live Chat Moderation Console',
  'Subathon Timer', 'Charity Stream Console', 'Watch Party Lounge', 'Co-Stream Console',
  'Replay Theater', 'Match Highlights Editor', 'Vod Trimmer Studio', 'Stream Analytics Studio',
  'Streamer Schedule Studio', 'Chatbot Configurator', 'Auto-Clipper Studio', 'AI Moderator Console',
  'Stream Title Generator', 'Thumbnail Forge', 'Overlay Designer', 'Alerts Composer',
  'Bits & Channel Points Hub', 'Stream Goals Dashboard', 'Mod Squad Console', 'Streamer Kit Companion',
  'Tournament Organizer Stream Hub', 'Multi-View Tournament Theater', 'Scoreboard Overlay Builder', 'Stream Replay Search',
  'Live Score Bar Designer', 'Watchparty Vote Console',
]);

const TABLETOP = make('tabletop', ['gaming'], 'next', [
  'D&D 5e Character Sheet', 'Pathfinder 2e Character Sheet', 'Call of Cthulhu Investigator', 'Vampire the Masquerade Character',
  'Cyberpunk RED Edgerunner', 'Star Wars Edge of the Empire Sheet', 'Fate Core Sheet', 'GURPS Sheet',
  'Shadowrun Runner Sheet', 'Warhammer Fantasy Sheet', 'Mörk Borg Hireling', 'Ironsworn Sheet',
  'Blades in the Dark Crew', 'Mausritter Mouse', 'Mothership Crew Sheet', 'Lancer Pilot Sheet',
  'Heart Sheet', 'Forbidden Lands Adventurer', 'Numenera Glaive Sheet', 'OSE Adventurer Sheet',
  'Knave Adventurer', 'Mausritter Mouse Roll Tray', 'Dice Roller Tray', 'Initiative Tracker',
  'Encounter Builder', 'Loot Tracker', 'Spellbook Browser', 'Monster Manual Browser',
  'Random Dungeon Generator', 'NPC Generator', 'Town Generator', 'Map Generator',
  'Hex-Crawl Map', 'Battle Map Editor', 'Token Maker', 'Theater of the Mind Tracker',
  'Roll20 Companion', 'Foundry VTT Companion', 'Owlbear Rodeo Lobby', 'Roll for Combat Console',
  'Critical Role Tracker', 'World Anvil Browser', 'Kanka Hub', 'LegendKeeper Hub',
  'Notebook for the DM', 'Session Zero Workshop', 'Campaign Tracker', 'Story Beats Whiteboard',
  'Random Encounter Wheel', 'House Rules Wiki',
]);

const CARDGAME = make('card-game', ['gaming'], 'next', [
  'Magic the Gathering Deckbuilder', 'Hearthstone Deckbuilder', 'Yu-Gi-Oh! Deckbuilder', 'Pokémon TCG Deckbuilder',
  'Marvel Snap Deckbuilder', 'Lorcana Deckbuilder', 'Flesh and Blood Deckbuilder', 'Star Wars Unlimited Deckbuilder',
  'Legends of Runeterra Deckbuilder', 'Eternal Card Game Deckbuilder', 'Shadowverse Deckbuilder', 'Slay the Spire Deck Lab',
  'Inscryption Deck Lab', 'Monster Train Deck Lab', 'Roguebook Deck Lab', 'Dominion Deck Lab',
  'Sleep Deprivation Deck Lab', 'MTG Cube Drafter', 'Hearthstone Arena Drafter', 'Marvel Snap Pack Opener',
  'Lorcana Pack Opener', 'Pokémon TCG Pack Opener', 'Yu-Gi-Oh! Pack Opener', 'MTG Sealed Pool Builder',
  'MTG Commander Hub', 'Hearthstone Battlegrounds Build Tracker', 'TFT Build Tracker', 'Auto Chess Build Tracker',
  'MTG Standard Meta Hub', 'Hearthstone Meta Hub', 'Yu-Gi-Oh! Meta Hub', 'Pokémon TCG Meta Hub',
  'Magic Online Companion', 'Magic Arena Companion', 'Hearthstone Mobile Companion', 'Marvel Snap Mobile Companion',
  'Lorcana Mobile Companion', 'Pokémon TCG Live Companion', 'Yu-Gi-Oh! Master Duel Companion', 'Disney Lorcana Mobile Companion',
  'Card Trader Marketplace', 'Singles Marketplace', 'Sealed Marketplace', 'Bulk Buyer Manager',
  'Collection Tracker', 'Set Completion Tracker', 'Wishlist Companion', 'Trade Binder Manager',
  'Card Identifier Camera Tool', 'Tournament Organizer Suite',
]);

const MOBILEGAMING = make('mobile-gaming', ['gaming', 'mobile-app'], 'react', [
  'Genshin Impact Companion', 'Honkai Star Rail Companion', 'Honkai Impact 3rd Companion', 'Zenless Zone Zero Companion',
  'Wuthering Waves Companion', 'PUBG Mobile Companion', 'Free Fire Companion', 'Call of Duty Mobile Companion',
  'Mobile Legends Companion', 'Honor of Kings Companion', 'Brawl Stars Companion', 'Clash Royale Companion',
  'Clash of Clans Companion', 'Hay Day Companion', 'Coin Master Companion', 'Royal Match Companion',
  'Candy Crush Saga Companion', 'Wordle Tracker', 'Spelling Bee Tracker', 'Connections Tracker',
  'Strands Tracker', 'NYT Crossword Companion', 'Sudoku Companion', 'Chess Mobile Companion',
  'Lichess Mobile Companion', 'Pokémon GO Companion', 'Pikmin Bloom Companion', 'Monster Hunter Now Companion',
  'Fate/Grand Order Companion', 'Arknights Companion', 'Azur Lane Companion', 'Blue Archive Companion',
  'Counter:Side Companion', 'Punishing Gray Raven Companion', 'Goddess of Victory Nikke Companion', 'Reverse 1999 Companion',
  'Tower of Fantasy Companion', 'Naraka Bladepoint Mobile Companion', 'Cookie Run Kingdom Companion', 'AFK Arena Companion',
  'Raid Shadow Legends Companion', 'Lords Mobile Companion', 'Last War Companion', 'Whiteout Survival Companion',
  'Top War Companion', 'Stumble Guys Companion', 'Subway Surfers Companion', 'Geometry Dash Companion',
  'Granny Companion', 'Roblox Mobile Companion',
]);

const RETRO = make('retro-gaming', ['gaming'], 'vanilla', [
  'NES ROM Browser', 'SNES ROM Browser', 'Game Boy ROM Browser', 'Game Boy Advance ROM Browser',
  'Sega Genesis ROM Browser', 'PlayStation ROM Browser', 'PlayStation 2 ROM Browser', 'Nintendo 64 ROM Browser',
  'GameCube ROM Browser', 'Wii ISO Browser', 'Atari 2600 ROM Browser', 'Commodore 64 Tape Browser',
  'Amiga Disk Browser', 'MSX Cartridge Browser', 'NeoGeo MVS Browser', 'Sega Saturn ROM Browser',
  'Sega Dreamcast ROM Browser', 'TurboGrafx-16 ROM Browser', 'Master System ROM Browser', 'Game Gear ROM Browser',
  'Save State Manager', 'Cheat Code Vault', 'CRT Filter Showcase', 'Shader Pack Gallery',
  'EmulationStation Theme Picker', 'RetroArch Config Studio', 'RetroAchievements Tracker', 'RetroPie Setup Helper',
  'EmuDeck Companion', 'AnberPort Companion', 'GameStash Manager', 'BIOS Index',
  'Save File Cloud Sync', 'Replay Theater', 'Game Manuals Library', 'Box Art Gallery',
  'OST Player', 'Speedrun Records Wall', 'Walkthrough Wiki', 'Cheat Sheet Wiki',
  'Mod Library', 'Translation Patch Center', 'Demo Disc Browser', 'Beta Build Archive',
  'Prototype ROM Archive', 'Magazine Scan Archive', 'Lost Media Hunt Board', 'Hidden Levels Wiki',
  'Glitch Encyclopedia', 'Speedrun Tutorial Hub',
]);

const GAMINGNEWS = make('gaming-news', ['gaming', 'content', 'blog'], 'next', [
  'IGN-Style News Hub', 'Kotaku-Style Blog', 'PC Gamer Style Magazine', 'Polygon-Style Mag',
  'GamesRadar News Hub', 'Eurogamer Reviews', 'Gamespot Reviews', 'Rock Paper Shotgun Mag',
  'PCWorld Gaming Hub', 'Destructoid Blog', 'Niche Gamer Mag', 'Wccftech-Style Hub',
  'Push Square PS Hub', 'Pure Xbox Hub', 'Nintendo Life Hub', 'Game Informer Mag',
  'Game Developer Editor', 'Edge Magazine Style', 'Famitsu-Style Hub', '4Gamer-Style Hub',
  'Famicom Magazine Style', 'Famibo Anime Mag', 'Anime News Network Style', 'AnimeFeminist Style Hub',
  'Crunchyroll News Hub', 'GamesIndustry Biz Hub', 'VG247 Hub', 'Hardcore Gamer Mag',
  'Otaku USA Style', 'Cinemablend Gaming', 'Engadget Gaming', 'The Verge Gaming Vertical',
  'Wired Gaming Hub', 'Ars Gaming Hub', 'Vice Gaming Hub', 'Variety Gaming Hub',
  'Hollywood Reporter Gaming', 'New York Times Gaming Hub', 'Washington Post Gaming Hub', 'Wall Street Journal Gaming',
  'Bloomberg Gaming Hub', 'Reuters Gaming Hub', 'CNBC Gaming Hub', 'Forbes Gaming Hub',
  'TechCrunch Gaming Hub', 'GameZone News Hub', 'Indie Game Daily', 'Roguelike Daily Digest',
  'Speedrun News Daily', 'Esports Daily Digest',
]);

export const GAMING_ENTRIES: GamingEntry[] = [
  ...ESPORTS, ...WEB3GAMING, ...MMO, ...SPEEDRUN, ...STREAMING,
  ...TABLETOP, ...CARDGAME, ...MOBILEGAMING, ...RETRO, ...GAMINGNEWS,
];

// ─── Variants ────────────────────────────────────────────────────
// 12 variants × 50 entries × 10 sub-leaves = 6,000 prompts.

export const GAMING_VARIANTS: GamingVariant[] = [
  {
    suffix: 'Hub',
    extraTags: ['landing-page'],
    describe: (e) => `${e.title} community hub with news, schedule, and community links.`,
    build: (e, stack) => `Build a ${e.title} community hub. ${stack}

Features:
- Hero with the next big event countdown and a join-Discord CTA
- News column with featured-post hero card and category filters
- Schedule strip with timezone-aware match/event cards
- Community links: Discord, subreddit, X.com, YouTube, Twitch
- "Featured creators" carousel with avatar + recent video thumbnail
- Search across news, posts, and player pages with keyboard shortcut`,
  },
  {
    suffix: 'Stats Dashboard',
    extraTags: ['dashboard', 'analytics'],
    describe: (e) => `${e.title} player & match stats dashboard with deep filtering.`,
    build: (e, stack) => `Build a ${e.title} stats dashboard. ${stack}

Features:
- Player search with live suggestions and recent-search history
- KPI cards for win rate, KDA / score, MVP rate, and rank-distribution percentile
- Trend chart over selectable seasons / patches with comparison overlay
- Match history table with filter by mode, role, hero/character, and result
- Heatmap or position chart where applicable (map control, lane positioning)
- Shareable per-player profile URL with og:image preview`,
  },
  {
    suffix: 'Companion App',
    extraTags: ['mobile-app'],
    scaffold: 'react',
    describe: (e) => `${e.title} mobile companion with live match data and notifications.`,
    build: (e, stack) => `Build a ${e.title} mobile companion. ${stack}

Features:
- Bottom-tab nav: Home / Matches / Profile / Settings
- Home shows live-now feed and "next big event" countdown
- Live-match view with score ticker, momentum bar, and per-team economy
- Push notifications for follow-list events (game start, comeback, MVP)
- Login via account or guest pin
- Pull-to-refresh + offline banner with cached data fallback`,
  },
  {
    suffix: 'Tournament Bracket',
    extraTags: ['tournament', 'utility'],
    describe: (e) => `${e.title} tournament bracket with live results and stage filters.`,
    build: (e, stack) => `Build a ${e.title} tournament bracket. ${stack}

Features:
- Multi-stage bracket: groups, swiss, double-elimination, finals — each as a tab
- Live-update score cards with per-game detail expand
- Filter by region, group, day, format
- Predictor mode where the visitor can set winners and shareable score-card output
- Hover/tap on a player → mini-profile preview without nav
- Mobile: bracket as horizontal swipe with sticky round headers`,
  },
  {
    suffix: 'Leaderboard',
    extraTags: ['analytics', 'community'],
    describe: (e) => `${e.title} live leaderboard with seasons, regions, and friend lists.`,
    build: (e, stack) => `Build a ${e.title} leaderboard. ${stack}

Features:
- Global, regional, and friends-only views toggled at the top
- Search + jump-to-rank with keyboard shortcut
- Seasonal selector with pinned current and recent seasons
- Pinned-row mode showing where the visitor (or favorited player) sits
- Filter by tier, role, hero/character, mode
- Public-share link that opens to the same exact view`,
  },
  {
    suffix: 'Live Stream Viewer',
    extraTags: ['media'],
    describe: (e) => `${e.title} multi-stream viewer with chat aggregation and clip recording.`,
    build: (e, stack) => `Build a ${e.title} multi-stream viewer. ${stack}

Features:
- Grid of up to 4 simultaneous streams with audio focus toggle
- Aggregated chat panel with per-stream filter and emote rendering
- One-click "clip" button that captures the focused stream's last 30 seconds
- Match-aware overlay with score and timer when available
- Layout presets: 1+1, 2+2, 1+3, mosaic
- Stream picker drawer with categories: official broadcast, players, casters`,
  },
  {
    suffix: 'Match Tracker',
    extraTags: ['analytics'],
    describe: (e) => `${e.title} per-match tracker with timeline events and economy graphs.`,
    build: (e, stack) => `Build a ${e.title} match tracker. ${stack}

Features:
- Timeline with major events plotted along a time axis
- Economy / level / objective graphs by team with hover-snap details
- Per-player contribution panel with role-specific metrics
- "Where did the game pivot?" auto-annotated callouts
- Replay scrubber link if a replay file exists
- Compare-this-match-to-history preview at the top`,
  },
  {
    suffix: 'Profile Page',
    extraTags: ['portfolio', 'landing-page'],
    describe: (e) => `${e.title} player or guild profile page with achievements and history.`,
    build: (e, stack) => `Build a ${e.title} profile page. ${stack}

Features:
- Header with avatar, banner, rank/tier badge, and verified-team tag
- Achievement grid with hover descriptions and date-earned tooltips
- Recent activity feed with match/event entries and links to per-match views
- Mains/highlights section: most-played character, top map, signature combo
- Links bar: Twitch, YouTube, X.com, Discord, ENS / Lens (if web3)
- "Endorse" button (where reputational systems exist) with rate-limit feedback`,
  },
  {
    suffix: 'Inventory Vault',
    extraTags: ['inventory', 'crud'],
    describe: (e) => `${e.title} inventory vault for collected items with sort, search, and equip.`,
    build: (e, stack) => `Build a ${e.title} inventory vault. ${stack}

Features:
- Grid of items with rarity-color borders and quick-info on hover
- Filter by rarity, set, source, and equipped/locked state
- Loadout slots that show what's currently equipped vs reserves
- Trade-eligible flag per item where applicable
- Bulk select with disenchant / mark-favorite / list-for-sale actions
- Detail drawer with item history and source chain (web3 variants)`,
  },
  {
    suffix: 'Highlight Reel Editor',
    extraTags: ['media', 'creative'],
    describe: (e) => `${e.title} highlight reel editor — assemble clips into a shareable reel.`,
    build: (e, stack) => `Build a ${e.title} highlight reel editor. ${stack}

Features:
- Clip tray fed from recent matches or a connected stream archive
- Drag-to-reorder timeline with snap-to-beat helpers
- Caption layer with player-name, score, and "what happened" auto-suggestions
- Music picker with copyright-clean library
- Aspect-ratio presets: 9:16 mobile, 16:9 desktop, 1:1 social
- Export as MP4 with optional intro card and outro stinger`,
  },
  {
    suffix: 'Community Feed',
    extraTags: ['social', 'community'],
    describe: (e) => `${e.title} community feed with posts, polls, and tournament threads.`,
    build: (e, stack) => `Build a ${e.title} community feed. ${stack}

Features:
- Mixed feed of posts, polls, match threads, and curated highlights
- Per-post reactions, comments thread with collapse, and report flow
- Tournament-thread view with embedded bracket and real-time updates
- Tag filters: clips, news, trades, LFG, esports, drama
- Profile-aware "for you" toggle and "following" toggle
- Spam / bot filter with mod queue (mods only)`,
  },
  {
    suffix: 'Stat Calculator',
    extraTags: ['utility', 'calculator'],
    scaffold: 'vanilla',
    describe: (e) => `${e.title} stat calculator — input variables, get optimal builds.`,
    build: (e, stack) => `Build a ${e.title} stat calculator. ${stack}

Features:
- Input form with sliders / dropdowns for the relevant build variables
- Live output showing computed totals and percentile-vs-meta
- Preset menu with recommended starter builds
- Save build to localStorage with a name and notes
- Shareable link that encodes the build into the URL hash
- Single-page, no router; loads in under a second`,
  },
];
