/**
 * Canonical prompt tag catalog (pure data — no React, no Convex).
 *
 * Group 0 of `feature-prompts-library-expansion.md` puts the canonical
 * tag list here so it can be imported from both React surfaces (via
 * `web/lib/sharedTags.ts`, which re-exports) and from Node-only census
 * scripts (`web/scripts/check-category-floors.ts`).
 *
 * Tags are kebab-case lowercase. Scaffold tags (`scaffold-*`) mirror
 * the `Prompt.scaffold` field set by every generator in
 * `web/scripts/generate-prompts.ts`.
 */

export type ScaffoldId = 'vanilla' | 'svelte' | 'next' | 'react' | 'chatbot';

export const SCAFFOLD_IDS: ScaffoldId[] = ['vanilla', 'svelte', 'next', 'react', 'chatbot'];

export const SCAFFOLD_TAGS: string[] = SCAFFOLD_IDS.map((s) => `scaffold-${s}`);

/**
 * Display labels for each scaffold ID. Single source of truth for the
 * prompt picker filter chips, the per-card scaffold pill, and any future
 * surface that renders a scaffold to a human.
 */
export const SCAFFOLD_LABELS: Record<ScaffoldId, string> = {
  vanilla: 'Vanilla',
  svelte: 'Svelte',
  next: 'Next.js',
  react: 'React',
  chatbot: 'Chatbot',
};

/** Map from `scaffold-*` tag to its human label. */
export const SCAFFOLD_TAG_LABELS: Record<string, string> = Object.fromEntries(
  SCAFFOLD_IDS.map((s) => [`scaffold-${s}`, SCAFFOLD_LABELS[s]]),
);

/**
 * Return the first valid `scaffold-*` mirror tag in `tags`, or `null`
 * if none is present. Unknown `scaffold-*` strings are ignored so a
 * forgotten scaffold tag from a stale prompt doesn't render as an
 * empty pill.
 */
export function findScaffoldTag(tags: readonly string[]): string | null {
  for (const t of tags) {
    if (t.startsWith('scaffold-') && t in SCAFFOLD_TAG_LABELS) return t;
  }
  return null;
}

/** Strip every `scaffold-*` tag — used when rendering tag chips so the
 *  scaffold isn't shown twice (once as the pill, once as a chip). */
export function withoutScaffoldTags(tags: readonly string[]): string[] {
  return tags.filter((t) => !t.startsWith('scaffold-'));
}

/**
 * Top-level family tags emitted by the existing generators in
 * `web/scripts/generate-prompts.ts`. Kept for the census so a regression
 * in an existing family is visible.
 */
export const EXISTING_FAMILY_TAGS: string[] = [
  'dashboard',
  'analytics',
  'landing-page',
  'e-commerce',
  'crud',
  'admin',
  'game',
  'chatbot',
  'ai-chat',
  'tool',
  'utility',
  'portfolio',
  'booking',
  'calendar',
  'marketplace',
  'blog',
  'content',
  'data-visualization',
  'dev-tools',
  'developer-tools',
  'api',
  'forms',
  'components',
  'monitoring',
];

/** Phase A new categories — Crypto + Base + NFT (Group 1). */
export const CRYPTO_FAMILY_TAGS: string[] = ['crypto', 'defi', 'base-network', 'nft'];

/** Phase A new categories — Marketing (Group 2). */
export const MARKETING_FAMILY_TAGS: string[] = ['marketing', 'growth'];

/** Phase A new categories — Social platforms (Group 3). */
export const SOCIAL_FAMILY_TAGS: string[] = [
  'social',
  'tiktok',
  'x-com',
  'linkedin',
  'facebook',
];

/** Phase A new categories — Cross-model targeting (Group 4). */
export const MODEL_FAMILY_TAGS: string[] = [
  'chatgpt',
  'grok',
  'openclaw',
  'hermes',
  'claude',
  'gemini',
  'llama',
];

/** Web3 family — broad web3 surfaces beyond Crypto/Base/NFT. */
export const WEB3_FAMILY_TAGS: string[] = [
  'web3',
  'dao',
  'decentralized-storage',
  'decentralized-identity',
  'decentralized-social',
  'oracle',
  'cross-chain',
  'l2-tools',
  'prediction-market',
  'on-chain-analytics',
  'smart-contract-dev',
];

/** Gaming family — esports, web3-gaming, tabletop, retro, streaming. */
export const GAMING_FAMILY_TAGS: string[] = [
  'gaming',
  'esports',
  'web3-gaming',
  'mmo-tools',
  'speedrun',
  'game-streaming',
  'tabletop',
  'card-game',
  'mobile-gaming',
  'retro-gaming',
  'gaming-news',
];

/**
 * Reserve family — landed via Group 6 wave 3 (`prompt-data-topup-3.ts`).
 * Closes the three "pending" reserve rows from the plan: ai-agents,
 * creator-economy, enterprise-internal-tools.
 */
export const RESERVE_FAMILY_TAGS: string[] = [
  'ai-agents',
  'creator-economy',
  'enterprise-internal-tools',
];

/**
 * Every canonical tag the taxonomy knows about today.
 * Order is stable so UIs can render predictably.
 */
export const CANONICAL_TAGS: string[] = [
  ...EXISTING_FAMILY_TAGS,
  ...CRYPTO_FAMILY_TAGS,
  ...MARKETING_FAMILY_TAGS,
  ...SOCIAL_FAMILY_TAGS,
  ...MODEL_FAMILY_TAGS,
  ...WEB3_FAMILY_TAGS,
  ...GAMING_FAMILY_TAGS,
  ...RESERVE_FAMILY_TAGS,
  ...SCAFFOLD_TAGS,
];

/**
 * Leaf tags whose count is enforced by `check-category-floors.ts`.
 * Existing family tags are tracked but advisory until Group 6 flips
 * the CI gate to enforcing.
 */
export const TRACKED_FLOOR_TAGS: string[] = [
  ...CRYPTO_FAMILY_TAGS,
  ...MARKETING_FAMILY_TAGS,
  ...SOCIAL_FAMILY_TAGS,
  ...MODEL_FAMILY_TAGS,
  ...WEB3_FAMILY_TAGS,
  ...GAMING_FAMILY_TAGS,
  ...RESERVE_FAMILY_TAGS,
];

/**
 * Synonym aliases collapsed at write time. The first entry in each
 * array is the canonical form; remaining entries are accepted aliases
 * that get rewritten before storage.
 *
 * Group 6 will extend this with merge aliases for any thin leaves.
 */
export const TAG_SYNONYMS: Record<string, string[]> = {
  'x-com': ['x.com', 'x', 'twitter'],
  chatgpt: ['gpt', 'openai-chatgpt', 'gpt-4', 'gpt-5'],
  'base-network': ['base', 'base-l2'],
  'developer-tools': ['dev-tools'],
};

/** Resolve any alias to its canonical form. Unknown tags pass through. */
export function canonicalizeTag(tag: string): string {
  const normalized = tag.toLowerCase().trim();
  for (const [canonical, aliases] of Object.entries(TAG_SYNONYMS)) {
    if (canonical === normalized) return canonical;
    if (aliases.includes(normalized)) return canonical;
  }
  return normalized;
}
