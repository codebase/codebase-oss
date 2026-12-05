/**
 * The Base.dev listing block is a paste job for the owner: every field is
 * pre-filled from project metadata within the limits Base.dev and Farcaster
 * share, and the images are the ones the publish actually serves.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore — plain JS module
import { BASE_DEV_URL, LISTING_LIMITS, buildBaseListing } from '../services/baseListing.js';

const HOST = 'p1.codebase.guru';

describe('buildBaseListing', () => {
  it('clamps name, tagline and description to the Base.dev limits and keeps simple strings', () => {
    const listing = buildBaseListing({
      hostname: HOST,
      name: 'Tip Jar for my music — pay what you want and even more words here',
      description: 'A tip page 🎵 for my music with a thank-you message #gm & more. '.repeat(6),
      recipe: 'payments',
      iconUrl: `https://${HOST}/farcaster-icon.png`,
      ogImageUrl: 'https://cdn.example/og.png',
    });
    expect(listing.name.length).toBeLessThanOrEqual(LISTING_LIMITS.name);
    expect(listing.name.startsWith('Tip Jar for my music')).toBe(true);
    expect(listing.tagline).toBe('Pay on Base');
    expect(listing.tagline.length).toBeLessThanOrEqual(LISTING_LIMITS.tagline);
    expect(listing.description.length).toBeLessThanOrEqual(LISTING_LIMITS.description);
    expect(listing.description).not.toMatch(/[#🎵&]/);
    expect(listing.description.startsWith('A tip page for my music')).toBe(true);
    expect(listing).toMatchObject({
      category: 'finance',
      primaryUrl: `https://${HOST}`,
      iconUrl: `https://${HOST}/farcaster-icon.png`,
      ogImageUrl: 'https://cdn.example/og.png',
      baseDevUrl: BASE_DEV_URL,
      limits: { name: 32, tagline: 30, description: 170 },
    });
    expect(BASE_DEV_URL).toBe('https://base.dev');
  });

  it('maps each recipe to its tagline and category, and falls back without a recipe', () => {
    const byRecipe = Object.fromEntries(['payments', 'social', 'game', 'mint', null].map((recipe) => {
      const listing = buildBaseListing({ hostname: HOST, name: 'App', recipe });
      return [String(recipe), [listing.tagline, listing.category]];
    }));
    expect(byRecipe).toEqual({
      payments: ['Pay on Base', 'finance'],
      social: ['Onchain social on Base', 'social'],
      game: ['Play and score on Base', 'games'],
      mint: ['Mint on Base', 'art-creativity'],
      null: ['Built on Base', 'utility'],
    });
  });

  it('writes a truthful fallback description and leaves missing images null', () => {
    const listing = buildBaseListing({ hostname: HOST, name: '', recipe: 'game' });
    expect(listing.name).toBe('Base App');
    expect(listing.description).toBe('Base App: a game app on Base. Connect a wallet and act onchain.');
    expect(listing.iconUrl).toBeNull();
    expect(listing.ogImageUrl).toBeNull();
    const plain = buildBaseListing({ hostname: HOST, name: 'Guestbook' });
    expect(plain.description).toBe('Guestbook: an app on Base. Connect a wallet and act onchain.');
  });
});
