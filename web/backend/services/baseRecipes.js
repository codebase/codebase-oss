/**
 * Base recipes — what a build on the one Base scaffold (`scaffold-base`) is
 * for. The Base builder's four cards used to be four scaffold directories that
 * differed only in their demo page and docs; they are now prompt presets. The
 * card's recipe id travels with `set-scaffold`, is stored on the session, and
 * becomes a `## Recipe` section appended to the shared Base orientation.
 *
 * The prompt text lives here, in the backend, because the client is never
 * trusted to supply system-prompt content: the WS message carries only the id.
 * The frontend catalog (web/lib/baseApps.ts) mirrors the ids and labels for the
 * cards; lib/baseApps.test.ts keeps the two in sync.
 *
 * Zero imports on purpose so the frontend test can load it directly.
 */

/** @typedef {{ id: string, label: string, guidance: string }} BaseRecipe */

/** @type {readonly BaseRecipe[]} */
export const BASE_RECIPES = Object.freeze([
  {
    id: 'payments',
    label: 'Payments',
    guidance: [
      'A payments app: tips, pay-what-you-want checkout, donations, crowdfunds. Value moves wallet to wallet with no custody; the shared CodebaseTips contract forwards it and makes supporters public.',
      '- The recipient comes from `NEXT_PUBLIC_TIP_RECIPIENT`, validated with `isAddress`. When it is unset, render a visible warning instead of a dead button.',
      '- Pay with `useTip(APP_ID)` from `@/lib/onchain`: `tip({ to: RECIPIENT, value: parseEther(amount), memo })` forwards the full value in one transaction (no fee, no custody) and emits a `Tipped` event. Read `useSupporters(APP_ID, { to: RECIPIENT })` for a real "recent supporters" list and `totalRaised`.',
      '- While `useTip` reports `available: false` (the kit is not deployed on the active network yet) send with `useSendTransaction({ to: RECIPIENT, value })` instead and show its `reason` where the supporters list would be. The money still moves; only the public feed waits. Never fake supporters.',
      '- Offer amount presets plus a custom amount; validate the number before enabling the action.',
      '- Show every state (idle → confirm in wallet → sending → confirmed/failed) and link the receipt to BaseScan with `explorerTxUrl()`. Confirmed payments get a real thank-you, not a toast.',
      '- Design like fintech you would hand money to: calm, high contrast, mobile-first, one accent.',
    ].join('\n'),
  },
  {
    id: 'social',
    label: 'Social',
    guidance: [
      'An onchain social app: GM, guestbooks, polls, pledges, kudos walls, streaks. A gesture is a post in the shared CodebasePosts contract, namespaced to this app, and the feed is read from its events, shared by everyone who opens the app.',
      '- Write with `usePost(APP_ID)` from `@/lib/onchain`: `post(content)` (1..280 bytes, check with `fitsOnchain`); encode the gesture in the text (`gm`, `vote:yes`, `pledge:...`) so it is legible onchain. Read with `useFeed(APP_ID)` (newest first, with author, time and tx hash linked to BaseScan). Call `refetch()` after a confirmed post.',
      '- While `usePost` reports `available: false` (the kit is not deployed on the active network yet) show its `reason` in the composer and keep posts in local state only. Never fall back to a self-transaction and never ship a fake sample timeline: an empty feed gets a specific, honest empty state.',
      '- Identity is the wallet: derive a handle and a deterministic identicon from the address. No auth, no backend. Anyone can post under any app id, so add the moderation the app needs (hide-lists, one post per wallet per day, and so on) in the client.',
      '- Content-first design: the post is the hero (avatar, name, time, readable body). Mobile-first single column.',
    ].join('\n'),
  },
  {
    id: 'game',
    label: 'Game',
    guidance: [
      'A mini-game that is a real game: a canvas loop with physics, feedback and difficulty, a start screen, a result screen and a leaderboard, whose best scores save to the shared CodebaseScores contract from the player\'s own wallet.',
      '- Start from `app/game/`: a complete, playable endless runner (Base Dash) on the guarded runtime. `runner.ts` is the whole simulation and renderer, `GameApp.tsx` the screens and the onchain save, `Leaderboard.tsx` + `localScores.ts` the tables. Reshape it into the requested game (change the generator, physics and `drawScene`, or replace the runner with another `GameDefinition`) instead of writing a loop from scratch, then make it the home page: `app/page.tsx` renders `<GameApp />` from `./game/GameApp`.',
      '- Runtime rules: the game is a `GameDefinition` rendered by `GameCanvas` (`components/game/GameCanvas.tsx`, guarded); the engine\'s clamped `dt` is the only clock, one-shot actions read `input.jumpPressed()` (edge-detected), SFX come from `lib/game/sfx.ts` (no audio files). Never add a second `requestAnimationFrame` or a `setInterval` clock; `codebase:check` fails on an unclamped loop. Set React state only when a value changes, never per frame.',
      '- Playable without a wallet: `recordLocalScore` keeps this device\'s top ten. Connecting unlocks `useSubmitScore(APP_ID)` from `@/lib/onchain`, which saves a new personal best (the contract reverts otherwise, so offer it only when the local best beats `useBestScore`), and `useLeaderboard(APP_ID)` reads the shared table from `ScoreSubmitted` events. While the hooks report `available: false` (the kit is not deployed on the active network yet) show their `reason` and keep scores local. No self-transactions.',
      '- Render pending → confirming → confirmed/failed for the onchain save and link the tx to BaseScan; pay-to-play or prizes move ETH wallet to wallet with `parseEther`.',
      '- The game surface is the hero, not a hero image: `100dvh`, safe-area padding, big primary action, instant feedback, large tap targets, no layout jank between screens.',
    ].join('\n'),
  },
  {
    id: 'mint',
    label: 'Mint',
    guidance: [
      'An NFT mint app: the connected wallet deploys its own immutable ERC-721 from the fixed artifact in `lib/contract/collection.ts`, then the page is that collection\'s public mint surface.',
      '- Deploy with `useDeployContract({ abi: COLLECTION_ABI, bytecode: COLLECTION_BYTECODE, args: [name, symbol, maxSupply, mintPrice (wei), maxPerWallet (0 = unlimited), baseURI, owner] })`. Read the address from the receipt and remember it in `localStorage` per chain (or honour `NEXT_PUBLIC_NFT_CONTRACT`).',
      '- Mint with `useWriteContract` calling `mint(quantity)` and `value = mintPrice * quantity`; read `name`, `maxSupply`, `totalMinted`, `mintPrice`, `maxPerWallet`, `mintedBy(address)` with `useReadContract`.',
      '- Never write, edit, or regenerate Solidity; `lib/contract/*` is guarded. Different onchain logic is a separate project.',
      '- Gallery-grade design: the collectible art is the hero (use `app/ArtTile.tsx` or real images in `public/`), with a supply meter, price, quantity stepper and one clear CTA. Honest tx states with BaseScan links.',
    ].join('\n'),
  },
]);

const BY_ID = new Map(BASE_RECIPES.map((recipe) => [recipe.id, recipe]));

/** True for a recipe id the Base builder may send. */
export function isBaseRecipe(id) {
  return typeof id === 'string' && BY_ID.has(id);
}

/** @returns {BaseRecipe | null} */
export function baseRecipeFor(id) {
  return (typeof id === 'string' && BY_ID.get(id)) || null;
}

/**
 * The prompt section for a recipe, or null when the id is unknown. Appended
 * after the shared Base orientation so the model reads the stack first and
 * the intent second.
 */
export function baseRecipePromptSection(id) {
  const recipe = baseRecipeFor(id);
  if (!recipe) return null;
  return `## Recipe: ${recipe.label}\n${recipe.guidance}`;
}
