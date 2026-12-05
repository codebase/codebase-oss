/**
 * Shared Base-app catalog — the four recipes the Base builder offers on the
 * one Base scaffold. Single source of truth for both the base-builder entry
 * page and the workspace's "base mode" theming (suggestion chips, placeholder,
 * accent), so the two surfaces can never drift on which recipes exist or what
 * they do.
 *
 * A recipe is a prompt preset, not a scaffold: every card pins `scaffold-base`
 * and sends its `recipe` id with `set-scaffold`. The backend turns the id into
 * a `## Recipe` prompt section (backend/services/baseRecipes.js); the ids and
 * labels here mirror that module and lib/baseApps.test.ts keeps them in sync.
 */
export type BaseRecipeId = 'payments' | 'social' | 'game' | 'mint';

/** The one Base scaffold. Mirrors BASE_SCAFFOLD in backend/services/scaffoldResolver.js. */
export const BASE_SCAFFOLD = 'scaffold-base';

export interface BaseApp {
  recipe: BaseRecipeId;
  scaffold: typeof BASE_SCAFFOLD;
  label: string;
  accent: string;
  hint: string;
  examples: string[];
}

export const BASE_APPS: BaseApp[] = [
  {
    recipe: 'payments',
    scaffold: BASE_SCAFFOLD,
    label: 'Payments',
    accent: '#3b82f6',
    hint: 'Tips, checkout, donations — accept ETH',
    examples: [
      'a tip page for my music with a thank-you message',
      'a pay-what-you-want checkout for my ebook',
      'a donation page for my cause',
    ],
  },
  {
    recipe: 'social',
    scaffold: BASE_SCAFFOLD,
    label: 'Social',
    accent: '#22c55e',
    hint: 'GM, polls, guestbooks — onchain social',
    examples: [
      'an onchain GM with a daily streak',
      'a guestbook where people sign onchain',
      'a yes/no poll that records votes onchain',
    ],
  },
  {
    recipe: 'game',
    scaffold: BASE_SCAFFOLD,
    label: 'Game',
    accent: '#8b5cf6',
    hint: 'Mini-games with onchain scores',
    examples: [
      'a reaction-speed game that saves high scores onchain',
      'a coin-flip game with a streak counter',
      'a daily tap challenge',
    ],
  },
  {
    recipe: 'mint',
    scaffold: BASE_SCAFFOLD,
    label: 'Mint',
    accent: '#f59e0b',
    hint: 'Deploy an NFT collection and mint',
    examples: [
      'a free mint page for my pixel art collection',
      'a 1000-supply paid mint at 0.001 ETH',
      'an allowlist-style mint capped at 3 per wallet',
    ],
  },
];

export function isBaseScaffold(scaffold: string | null | undefined): boolean {
  return scaffold === BASE_SCAFFOLD;
}

export function isBaseRecipe(recipe: string | null | undefined): recipe is BaseRecipeId {
  return !!recipe && BASE_APPS.some((a) => a.recipe === recipe);
}

export function baseAppFor(recipe: string | null | undefined): BaseApp | undefined {
  return BASE_APPS.find((a) => a.recipe === recipe);
}
