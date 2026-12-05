/**
 * Base.dev listing metadata for a published Base app.
 *
 * Base.dev registration is a human step (sign in with the builder's wallet,
 * fill the form); the platform cannot submit it. What it can do is hand the
 * owner every field already filled in within the limits the Base App and
 * Farcaster clients share (name ≤ 32, tagline ≤ 30, description ≤ 170, a
 * spec category) plus the exact images the publish produced, so the listing
 * is a paste job rather than a writing job. Same clamps and recipe tables as
 * the Farcaster manifest, so the two surfaces never describe the app
 * differently.
 */
import { primaryCategoryForRecipe, simpleString, taglineForRecipe } from './farcasterManifest.js';

export const BASE_DEV_URL = 'https://base.dev';

export const LISTING_LIMITS = Object.freeze({ name: 32, tagline: 30, description: 170 });

/**
 * @param {object} input
 * @param {string} input.hostname        the published FQDN
 * @param {string} input.name            project name (clamped to 32)
 * @param {string} [input.description]   free text, usually the first prompt
 * @param {string|null} [input.recipe]   payments | social | game | mint
 * @param {string|null} [input.iconUrl]  the 1024² PNG the publish serves
 * @param {string|null} [input.ogImageUrl] the 1200×630 social card the publish produced
 */
export function buildBaseListing({ hostname, name, description = '', recipe = null, iconUrl = null, ogImageUrl = null }) {
  const appName = simpleString(name, LISTING_LIMITS.name) || 'Base App';
  const fallback = `${appName}: ${recipe ? `a ${recipe} app` : 'an app'} on Base. Connect a wallet and act onchain.`;
  const summary = simpleString(description || fallback, LISTING_LIMITS.description) || simpleString(fallback, LISTING_LIMITS.description);
  return {
    name: appName,
    tagline: simpleString(taglineForRecipe(recipe), LISTING_LIMITS.tagline),
    description: summary,
    category: primaryCategoryForRecipe(recipe),
    primaryUrl: `https://${hostname}`,
    iconUrl: iconUrl || null,
    ogImageUrl: ogImageUrl || null,
    baseDevUrl: BASE_DEV_URL,
    limits: LISTING_LIMITS,
  };
}
